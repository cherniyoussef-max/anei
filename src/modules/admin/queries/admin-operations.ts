import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/server/db";
import { getRedis } from "@/server/cache/redis";
import { logger } from "@/server/security/logger";

interface OperationsCacheEntry<T> {
  data: T;
  expiresAt: number;
}
const memoryCache = new Map<string, OperationsCacheEntry<unknown>>();
const OPERATIONS_CACHE_TTL_MS = 60_000;

function pruneMemoryCache() {
  const now = Date.now();
  for (const [key, entry] of memoryCache.entries()) {
    if (entry.expiresAt <= now) {
      memoryCache.delete(key);
    }
  }
}

type OperationsRedisClient = Awaited<ReturnType<typeof getRedis>>;
let operationsRedisResolver: () => Promise<OperationsRedisClient> = getRedis;
type OperationsDbExecutor = typeof db.execute;
const defaultOperationsDbExecute: OperationsDbExecutor = db.execute.bind(db);
let operationsDbExecute: OperationsDbExecutor = defaultOperationsDbExecute;

export function clearAdminOperationsMemoryCacheForTests() {
  memoryCache.clear();
}

export function setAdminOperationsRedisResolverForTests(resolver: (() => Promise<OperationsRedisClient>) | null) {
  operationsRedisResolver = resolver ?? getRedis;
  memoryCache.clear();
}

export function setAdminOperationsDbExecutorForTests(executor: OperationsDbExecutor | null) {
  operationsDbExecute = executor ?? defaultOperationsDbExecute;
  memoryCache.clear();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isLearningOperationsMetrics(value: unknown): value is LearningOperationsMetrics {
  return (
    isRecord(value) &&
    isFiniteNumber(value.total) &&
    isFiniteNumber(value.secondary) &&
    isFiniteNumber(value.tertiary) &&
    isFiniteNumber(value.certificates)
  );
}

function isMetricRow(value: unknown): value is MetricRow {
  return (
    isRecord(value) &&
    isFiniteNumber(value.total) &&
    isFiniteNumber(value.secondary) &&
    isFiniteNumber(value.tertiary) &&
    isFiniteNumber(value.amount)
  );
}

function isContentCounts(
  value: unknown,
): value is { courses: number; webinars: number; resources: number; news: number; contacts: number; certificates: number } {
  return (
    isRecord(value) &&
    isFiniteNumber(value.courses) &&
    isFiniteNumber(value.webinars) &&
    isFiniteNumber(value.resources) &&
    isFiniteNumber(value.news) &&
    isFiniteNumber(value.contacts) &&
    isFiniteNumber(value.certificates)
  );
}

async function withOperationsCache<T>(
  cacheKey: string,
  validate: (value: unknown) => value is T,
  compute: () => Promise<T>,
): Promise<T> {
  const now = Date.now();
  if (operationsRedisResolver === getRedis && operationsDbExecute === defaultOperationsDbExecute) {
    const mem = memoryCache.get(cacheKey);
    if (mem && mem.expiresAt > now && validate(mem.data)) {
      return mem.data;
    }
  }

  let redis: OperationsRedisClient = null;
  try {
    redis = await operationsRedisResolver();
  } catch (error) {
    logger.error("admin.operations_cache_unavailable", { cacheKey, error: String(error) });
  }

  if (redis) {
    const cached = await redis.get(cacheKey).catch(() => null);
    if (cached) {
      try {
        const parsed: unknown = JSON.parse(cached);
        if (validate(parsed)) {
          if (memoryCache.size > 100) pruneMemoryCache();
          memoryCache.set(cacheKey, { data: parsed, expiresAt: now + OPERATIONS_CACHE_TTL_MS });
          return parsed;
        }
        logger.error("admin.operations_cache_invalid", { cacheKey });
      } catch (error) {
        logger.error("admin.operations_cache_corrupt", {
          cacheKey,
          error: error instanceof Error ? error.name : "unknown",
        });
      }
    }
  }

  const value = await compute();
  if (memoryCache.size > 100) pruneMemoryCache();
  memoryCache.set(cacheKey, { data: value, expiresAt: now + OPERATIONS_CACHE_TTL_MS });

  if (redis) {
    redis.set(cacheKey, JSON.stringify(value), { EX: 60 }).catch(() => undefined);
  }

  return value;
}

type MetricRow = { total: number; secondary: number; tertiary: number; amount: number };
export type LearningOperationsMetrics = {
  total: number;
  secondary: number;
  tertiary: number;
  certificates: number;
};

export type LearningOperationsSnapshot =
  | { status: "ok"; data: LearningOperationsMetrics }
  | { status: "degraded"; errorName: string };

export async function getLearningOperations(): Promise<LearningOperationsMetrics> {
  return withOperationsCache("admin:ops:v2:learning", isLearningOperationsMetrics, async () => {
    const result = await operationsDbExecute<LearningOperationsMetrics>(sql`select
      count(*)::int as total,
      count(*) filter(where status='completed')::int as secondary,
      coalesce(round(avg(progress_percent)),0)::int as tertiary,
      (select count(*)::int from certificates) as certificates
      from enrollments`);
    return result.rows[0] ?? { total: 0, secondary: 0, tertiary: 0, certificates: 0 };
  });
}

export async function loadLearningOperationsSnapshot(): Promise<LearningOperationsSnapshot> {
  try {
    const data = await getLearningOperations();
    return { status: "ok", data };
  } catch (error) {
    logger.error("admin.learning_operations_failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return {
      status: "degraded",
      errorName: error instanceof Error ? error.name : "UnknownError",
    };
  }
}

export async function getCourseOperations() {
  return withOperationsCache("admin:ops:v2:courses", isMetricRow, async () => {
    const result = await operationsDbExecute<MetricRow>(sql`select
      count(*)::int total, count(*) filter(where published)::int secondary,
      (select count(*)::int from enrollments)::int tertiary,
      (select count(*)::int from certificates)::int amount from courses`);
    return result.rows[0] ?? { total: 0, secondary: 0, tertiary: 0, amount: 0 };
  });
}

export async function getCommerceOperations() {
  return withOperationsCache("admin:ops:v2:commerce", isMetricRow, async () => {
    const result = await operationsDbExecute<MetricRow>(sql`select
      count(*)::int total, count(*) filter(where status='paid')::int secondary,
      count(*) filter(where status='pending')::int tertiary,
      coalesce(sum(amount_millimes) filter(where status='paid'),0)::int amount from orders`);
    return result.rows[0] ?? { total: 0, secondary: 0, tertiary: 0, amount: 0 };
  });
}

export async function getContentCounts() {
  return withOperationsCache("admin:ops:v2:content", isContentCounts, async () => {
    const result = await operationsDbExecute<{ courses:number; webinars:number; resources:number; news:number; contacts:number; certificates:number }>(sql`select
      (select count(*)::int from courses) courses,(select count(*)::int from webinars) webinars,
      (select count(*)::int from resources) resources,(select count(*)::int from news_posts) news,
      (select count(*)::int from contact_messages) contacts,(select count(*)::int from certificates) certificates`);
    return result.rows[0] ?? {courses:0,webinars:0,resources:0,news:0,contacts:0,certificates:0};
  });
}

export type AdminOrderItem = {
  id: string;
  user_id: string;
  user_name: string;
  user_email: string;
  item_type: string;
  item_id: string;
  item_label: string;
  amount_millimes: number;
  currency: string;
  status: string;
  provider: string;
  created_at: Date | string;
};

export async function getAdminOrdersList(params: {
  q?: string;
  status?: string;
  page?: number;
  limit?: number;
} = {}) {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(100, Math.max(1, params.limit ?? 25));
  const offset = (page - 1) * limit;
  const q = params.q?.trim();
  const status = params.status?.trim();

  const searchFilter = q ? sql`and (o.id ilike ${`%${q}%`} or u.name ilike ${`%${q}%`} or u.email ilike ${`%${q}%`} or o.item_label ilike ${`%${q}%`})` : sql``;
  const statusFilter = status && status !== "all" ? sql`and o.status = ${status}` : sql``;

  const [itemsRes, totalRes, statsRes] = await Promise.all([
    db.execute<AdminOrderItem>(sql`
      select 
        o.id, o.user_id, u.name as user_name, u.email as user_email,
        o.item_type, o.item_id, o.item_label, o.amount_millimes, o.currency,
        o.status, o.provider, o.created_at
      from orders o
      join "user" u on u.id = o.user_id
      where 1=1 ${searchFilter} ${statusFilter}
      order by o.created_at desc
      limit ${limit} offset ${offset}
    `),
    db.execute<{ count: number }>(sql`
      select count(*)::int as count
      from orders o
      join "user" u on u.id = o.user_id
      where 1=1 ${searchFilter} ${statusFilter}
    `),
    db.execute<{ total: number; paid: number; pending: number; failed: number; total_revenue: number }>(sql`
      select 
        count(*)::int as total,
        count(*) filter (where status = 'paid')::int as paid,
        count(*) filter (where status = 'pending')::int as pending,
        count(*) filter (where status in ('failed', 'cancelled', 'expired'))::int as failed,
        coalesce(sum(amount_millimes) filter (where status = 'paid'), 0)::int as total_revenue
      from orders
    `),
  ]);

  const total = totalRes.rows[0]?.count ?? 0;
  const stats = statsRes.rows[0] ?? { total: 0, paid: 0, pending: 0, failed: 0, total_revenue: 0 };

  return {
    items: itemsRes.rows,
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    stats,
  };
}

export type AdminPaymentItem = {
  id: string;
  order_id: string;
  provider: string;
  external_payment_id: string | null;
  status: string;
  amount_millimes: number;
  refunded_millimes: number;
  pending_refund_millimes: number;
  refunded_at: Date | string | null;
  checkout_url: string | null;
  created_at: Date | string;
  item_type: string;
  item_label: string;
  user_id: string;
  user_name: string;
  user_email: string;
};

export async function getAdminPaymentsList(params: {
  q?: string;
  status?: string;
  page?: number;
  limit?: number;
} = {}) {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(100, Math.max(1, params.limit ?? 25));
  const offset = (page - 1) * limit;
  const q = params.q?.trim();
  const status = params.status?.trim();

  const searchFilter = q ? sql`and (p.id ilike ${`%${q}%`} or p.order_id ilike ${`%${q}%`} or p.external_payment_id ilike ${`%${q}%`} or u.name ilike ${`%${q}%`} or u.email ilike ${`%${q}%`})` : sql``;
  const statusFilter = status && status !== "all" ? sql`and p.status = ${status}` : sql``;

  const [itemsRes, totalRes, statsRes] = await Promise.all([
    db.execute<AdminPaymentItem>(sql`
      select 
        p.id, p.order_id, p.provider, p.external_payment_id, p.status, p.amount_millimes,
        p.refunded_millimes,
        coalesce((select sum(pr.amount_millimes)::int from payment_refunds pr where pr.payment_id = p.id and pr.status = 'pending'), 0)::int as pending_refund_millimes,
        p.refunded_at, p.checkout_url, p.created_at,
        o.item_type, o.item_label, o.user_id, u.name as user_name, u.email as user_email
      from payments p
      join orders o on o.id = p.order_id
      join "user" u on u.id = o.user_id
      where 1=1 ${searchFilter} ${statusFilter}
      order by p.created_at desc
      limit ${limit} offset ${offset}
    `),
    db.execute<{ count: number }>(sql`
      select count(*)::int as count
      from payments p
      join orders o on o.id = p.order_id
      join "user" u on u.id = o.user_id
      where 1=1 ${searchFilter} ${statusFilter}
    `),
    db.execute<{ total: number; paid: number; pending: number; failed: number; total_amount: number }>(sql`
      select 
        count(*)::int as total,
        count(*) filter (where status in ('paid', 'partially_refunded'))::int as paid,
        count(*) filter (where status = 'pending')::int as pending,
        count(*) filter (where status in ('failed', 'cancelled', 'expired', 'refunded'))::int as failed,
        coalesce(sum(amount_millimes - refunded_millimes) filter (where status in ('paid', 'partially_refunded')), 0)::int as total_amount
      from payments
    `),
  ]);

  const total = totalRes.rows[0]?.count ?? 0;
  const stats = statsRes.rows[0] ?? { total: 0, paid: 0, pending: 0, failed: 0, total_amount: 0 };

  return {
    items: itemsRes.rows,
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    stats,
  };
}

export type AdminPendingRefundItem = {
  id: string;
  payment_id: string | null;
  order_id: string | null;
  booking_id: string | null;
  provider: string;
  amount_millimes: number;
  reason: string;
  status: string;
  created_at: Date | string;
  item_label: string | null;
  item_type: string | null;
  item_id: string | null;
  user_name: string | null;
  user_email: string | null;
};

export async function getPendingRefundsAdmin(limit = 50): Promise<AdminPendingRefundItem[]> {
  const safeLimit = Math.min(200, Math.max(1, limit));
  const res = await db.execute<AdminPendingRefundItem>(sql`
    SELECT * FROM (
      SELECT
        pr.id,
        pr.payment_id::text AS payment_id,
        pr.order_id::text AS order_id,
        CASE WHEN o.item_type = 'booking' THEN o.item_id ELSE NULL END AS booking_id,
        pr.provider,
        pr.amount_millimes,
        pr.reason,
        pr.status,
        pr.created_at,
        o.item_label,
        o.item_type,
        o.item_id,
        u.name AS user_name,
        u.email AS user_email
      FROM payment_refunds pr
      JOIN orders o ON o.id = pr.order_id
      JOIN "user" u ON u.id = o.user_id
      WHERE pr.status IN ('pending', 'failed')

      UNION ALL

      SELECT
        b.id AS id,
        p.id::text AS payment_id,
        o.id::text AS order_id,
        b.id AS booking_id,
        coalesce(p.provider, lower(b.payment_method)) AS provider,
        b.refund_amount_millimes AS amount_millimes,
        'BOOKING_' || coalesce(b.cancellation_reason, 'CANCELLED') AS reason,
        'refund_pending_no_row' AS status,
        coalesce(b.cancelled_at, b.updated_at) AS created_at,
        coalesce(o.item_label, 'Consultation · ' || b.child_name) AS item_label,
        'booking' AS item_type,
        b.id AS item_id,
        coalesce(u.name, b.parent_name) AS user_name,
        coalesce(u.email, b.parent_email) AS user_email
      FROM avs_booking_requests b
      LEFT JOIN orders o
        ON o.item_type = 'booking'
       AND o.item_id = b.id
      LEFT JOIN LATERAL (
        SELECT id, provider
        FROM payments
        WHERE order_id = o.id
          AND status IN ('paid', 'partially_refunded')
        ORDER BY created_at DESC
        LIMIT 1
      ) p ON TRUE
      LEFT JOIN "user" u ON u.id = b.parent_user_id
      WHERE b.payment_status = 'REFUND_PENDING'
        AND b.refund_amount_millimes > 0
        AND NOT EXISTS (
          SELECT 1
          FROM orders o2
          JOIN payment_refunds pr2 ON pr2.order_id = o2.id
          WHERE o2.item_type = 'booking'
            AND o2.item_id = b.id
        )
    ) combined
    ORDER BY created_at DESC
    LIMIT ${safeLimit}
  `);
  return res.rows;
}

