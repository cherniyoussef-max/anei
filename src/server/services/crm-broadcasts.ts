import crypto from "node:crypto";
import { and, asc, eq, ne, or, gt, sql, type SQL } from "drizzle-orm";
import { db } from "@/server/db";
import { env } from "@/server/env";
import {
  auditLogs,
  crmBroadcast,
  crmBroadcastRecipient,
  crmContact,
  crmPipelineStage,
  crmTag,
  whatsappAccount,
  whatsappMessage,
  whatsappTemplate,
} from "@/server/db/schema";
import {
  canManageCrmBroadcasts,
  computeDailyBroadcastWindowKey,
  isTemplateParameterModeCompatible,
  resolveContactTemplateParameters,
  type CrmTemplateParameterMode,
} from "@/modules/crm/domain/permissions";
import type { OrganizationRole } from "@/modules/relationships/domain/permissions";
import { enqueueOutboxEventsBatch, type DbClient } from "@/server/queue/outbox";
import { normalizeWhatsAppPhone } from "@/server/whatsapp/phone";

export const CRM_BROADCAST_SAMPLE_LIMIT = 20;
export const CRM_BROADCAST_INSERT_BATCH_SIZE = 250;
export const CRM_BROADCAST_SCAN_BATCH_SIZE = 1000;
export const CRM_BROADCAST_MAX_MATERIALIZED_AUDIENCE = 100_000;

export type BroadcastSegmentFilter = {
  stageId?: string;
  tagId?: string;
};

export type BroadcastEligibleRecipient = {
  contactId: string;
  firstName: string;
  lastName: string;
  normalizedPhone: string;
};

export type BroadcastAudienceEvaluation =
  | { kind: "invalid_filter"; field: "stageId" | "tagId" }
  | {
      kind: "ok";
      totalInSegment: number;
      eligible: BroadcastEligibleRecipient[];
      skippedNoConsent: number;
      skippedSuppressedOrOptOut: number;
      skippedInvalidPhone: number;
      skippedDuplicatePhone: number;
    };

export type BroadcastPreviewResult =
  | { kind: "forbidden" }
  | { kind: "invalid_filter"; field: "stageId" | "tagId" }
  | { kind: "no_account" }
  | { kind: "invalid_template" }
  | { kind: "invalid_parameters" }
  | {
      kind: "ok";
      totalInSegment: number;
      eligibleCount: number;
      skippedNoConsent: number;
      skippedSuppressedOrOptOut: number;
      skippedInvalidPhone: number;
      skippedDuplicatePhone: number;
      dailyLimit: number;
      usedToday: number;
      remainingToday: number;
      dailyWindowKey: string;
      timeZone: string;
      sampleRecipients: Array<{ contactId: string; firstName: string; lastName: string; phone: string }>;
    };

export type BroadcastEnqueueResult =
  | { kind: "ok"; id: string; created: boolean; totalTargeted: number; dailyWindowKey: string }
  | { kind: "forbidden" }
  | { kind: "invalid_filter"; field: "stageId" | "tagId" }
  | { kind: "no_account" }
  | { kind: "invalid_template" }
  | { kind: "invalid_parameters" }
  | { kind: "empty_audience" }
  | {
      kind: "daily_limit_exceeded";
      limit: number;
      usedToday: number;
      requested: number;
      remaining: number;
      dailyWindowKey: string;
    };

function getBroadcastConfig(overrides?: { now?: Date; dailyLimit?: number; timeZone?: string }) {
  const now = overrides?.now ?? new Date();
  const timeZone = overrides?.timeZone ?? env.CRM_BROADCAST_TIMEZONE;
  const dailyLimit = overrides?.dailyLimit ?? env.CRM_BROADCAST_DAILY_ORG_LIMIT;
  const dailyWindowKey = computeDailyBroadcastWindowKey(now, timeZone);
  return { now, timeZone, dailyLimit, dailyWindowKey };
}

async function validateSegmentFilter(
  client: DbClient,
  organizationId: string,
  segmentFilter: BroadcastSegmentFilter,
): Promise<{ ok: true } | { kind: "invalid_filter"; field: "stageId" | "tagId" }> {
  if (segmentFilter.stageId) {
    const [stage] = await client
      .select({ id: crmPipelineStage.id })
      .from(crmPipelineStage)
      .where(and(eq(crmPipelineStage.id, segmentFilter.stageId), eq(crmPipelineStage.organizationId, organizationId)))
      .limit(1);
    if (!stage) return { kind: "invalid_filter", field: "stageId" };
  }

  if (segmentFilter.tagId) {
    const [tag] = await client
      .select({ id: crmTag.id })
      .from(crmTag)
      .where(and(eq(crmTag.id, segmentFilter.tagId), eq(crmTag.organizationId, organizationId)))
      .limit(1);
    if (!tag) return { kind: "invalid_filter", field: "tagId" };
  }

  return { ok: true };
}

function buildOrgScopedTagExistsSql(
  contactIdRef: typeof crmContact.id | null,
  organizationId: string,
  tagId: string,
): SQL {
  const joinCond = contactIdRef ? sql`ct.contact_id = ${contactIdRef}` : sql`ct.contact_id = c.id`;
  return sql`exists (
    select 1
    from crm_contact_tag ct
    inner join crm_tag t on t.id = ct.tag_id
    where ${joinCond}
      and ct.tag_id = ${tagId}
      and t.organization_id = ${organizationId}
  )`;
}

/**
 * Shared PostgreSQL CTE classifying a strict organization-scoped broadcast
 * segment identically for preview aggregation, sample fetching, and cursor-based
 * batched enqueue. Zero contact arrays or tag-ID lists cross into Node.js.
 */
function buildClassifiedSegmentCte(
  organizationId: string,
  segmentFilter: BroadcastSegmentFilter,
  parameterMode: CrmTemplateParameterMode,
): SQL {
  const whereClauses: SQL[] = [
    sql`c.organization_id = ${organizationId}`,
    sql`c.status = 'ACTIVE'`,
  ];
  if (segmentFilter.stageId) {
    whereClauses.push(sql`c.current_stage_id = ${segmentFilter.stageId}`);
  }
  if (segmentFilter.tagId) {
    whereClauses.push(buildOrgScopedTagExistsSql(null, organizationId, segmentFilter.tagId));
  }
  const whereSql = sql.join(whereClauses, sql` and `);

  // Exact SQL equivalent of JS `.trim()` check for CONTACT_FIRST_NAME / CONTACT_FULL_NAME.
  const blankFirstSql = sql`regexp_replace(c.first_name, E'[[:space:]\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', '', 'g') = ''`;
  const blankLastSql = sql`regexp_replace(c.last_name, E'[[:space:]\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', '', 'g') = ''`;
  const invalidParamExpr =
    parameterMode === "CONTACT_FIRST_NAME"
      ? blankFirstSql
      : parameterMode === "CONTACT_FULL_NAME"
        ? sql`(${blankFirstSql} and ${blankLastSql})`
        : sql`false`;

  // Exact SQL port of `normalizeWhatsAppPhone` (ASCII digits, 8-digit TN rule, 11..15 length),
  // decoupled from consent so `whatsapp_opt_in_phone = raw_norm_phone` can fail closed on
  // unbound legacy rows or unconsented phone changes.
  const rawNormPhoneExpr = sql`case
    when c.phone is null or c.phone = '' then null
    else (
      select case when length(v.norm) between 11 and 15 then v.norm else null end
      from (
        select case
          when length(d.digits) = 8 and left(d.digits, 3) <> '216' and strpos(c.phone, '+') = 0
            then '216' || d.digits
          else d.digits
        end as norm
        from (select regexp_replace(c.phone, '[^0123456789]', '', 'g') as digits) d
      ) v
    )
  end`;

  return sql`with normalized as (
    select
      c.id,
      c.first_name,
      c.last_name,
      c.phone,
      c.created_at,
      c.whatsapp_opt_in,
      c.whatsapp_opt_in_phone,
      (c.whatsapp_suppressed = true or c.whatsapp_opt_out_at is not null) as is_suppressed_or_opt_out,
      (${rawNormPhoneExpr}) as raw_norm_phone,
      (${invalidParamExpr}) as raw_invalid_param
    from crm_contact c
    where ${whereSql}
  ),
  base as (
    select
      n.id,
      n.first_name,
      n.last_name,
      n.created_at,
      n.is_suppressed_or_opt_out,
      (
        not n.is_suppressed_or_opt_out
        and n.raw_norm_phone is null
        and n.phone is not null
        and btrim(n.phone) <> ''
      ) as is_invalid_phone,
      (
        not n.is_suppressed_or_opt_out
        and not (n.raw_norm_phone is null and n.phone is not null and btrim(n.phone) <> '')
        and (
          n.raw_norm_phone is null
          or not n.whatsapp_opt_in
          or n.whatsapp_opt_in_phone is null
          or n.whatsapp_opt_in_phone <> n.raw_norm_phone
        )
      ) as is_no_consent,
      case
        when not n.is_suppressed_or_opt_out
          and n.raw_norm_phone is not null
          and n.whatsapp_opt_in = true
          and n.whatsapp_opt_in_phone is not null
          and n.whatsapp_opt_in_phone = n.raw_norm_phone
        then n.raw_norm_phone
        else null
      end as norm_phone,
      n.raw_invalid_param
    from normalized n
  ),
  deduped as (
    select
      b.id,
      b.first_name,
      b.last_name,
      b.created_at,
      b.is_suppressed_or_opt_out,
      b.is_no_consent,
      b.norm_phone,
      b.is_invalid_phone,
      case
        when not b.is_suppressed_or_opt_out and not b.is_no_consent and not b.is_invalid_phone and b.norm_phone is not null
          then row_number() over (partition by b.norm_phone order by b.created_at asc, b.id asc)
        else null
      end as phone_rn,
      b.raw_invalid_param
    from base b
  ),
  classified as materialized (
    select
      d.id,
      d.first_name,
      d.last_name,
      d.created_at,
      d.norm_phone,
      d.is_suppressed_or_opt_out,
      d.is_no_consent,
      d.is_invalid_phone,
      (d.phone_rn is not null and d.phone_rn > 1) as is_duplicate_phone,
      (d.phone_rn = 1) as is_eligible,
      (d.phone_rn = 1 and d.raw_invalid_param) as is_invalid_param
    from deduped d
  )`;
}

type BroadcastSegmentCounts = {
  totalInSegment: number;
  eligibleCount: number;
  invalidParamCount: number;
  skippedNoConsent: number;
  skippedSuppressedOrOptOut: number;
  skippedInvalidPhone: number;
  skippedDuplicatePhone: number;
};

type BroadcastSegmentSummary = BroadcastSegmentCounts & {
  sampleRecipients: Array<{ contactId: string; firstName: string; lastName: string; phone: string }>;
};

const SEGMENT_SUMMARY_COLUMNS_SQL = sql`
  count(*)::int as total_in_segment,
  count(*) filter (where cl.is_eligible)::int as eligible_count,
  count(*) filter (where cl.is_invalid_param)::int as invalid_param_count,
  count(*) filter (where cl.is_no_consent)::int as skipped_no_consent,
  count(*) filter (where cl.is_suppressed_or_opt_out)::int as skipped_suppressed_or_opt_out,
  count(*) filter (where cl.is_invalid_phone)::int as skipped_invalid_phone,
  count(*) filter (where cl.is_duplicate_phone)::int as skipped_duplicate_phone
`;

function parseSegmentCounts(row: Record<string, unknown>): BroadcastSegmentCounts {
  return {
    totalInSegment: Number(row.total_in_segment ?? 0),
    eligibleCount: Number(row.eligible_count ?? 0),
    invalidParamCount: Number(row.invalid_param_count ?? 0),
    skippedNoConsent: Number(row.skipped_no_consent ?? 0),
    skippedSuppressedOrOptOut: Number(row.skipped_suppressed_or_opt_out ?? 0),
    skippedInvalidPhone: Number(row.skipped_invalid_phone ?? 0),
    skippedDuplicatePhone: Number(row.skipped_duplicate_phone ?? 0),
  };
}

async function summarizeBroadcastSegment(
  client: DbClient,
  organizationId: string,
  segmentFilter: BroadcastSegmentFilter,
  parameterMode: CrmTemplateParameterMode,
  options: { includeSample: boolean },
): Promise<BroadcastSegmentSummary> {
  const cteSql = buildClassifiedSegmentCte(organizationId, segmentFilter, parameterMode);
  const sampleCteSql = options.includeSample
    ? sql`sample as (
        select coalesce(
          json_agg(
            json_build_object(
              'contactId', s.id,
              'firstName', s.first_name,
              'lastName', s.last_name,
              'phone', '+' || s.norm_phone
            )
            order by s.created_at asc, s.id asc
          ),
          '[]'::json
        ) as sample_recipients
        from (
          select cl.id, cl.first_name, cl.last_name, cl.norm_phone, cl.created_at
          from classified cl
          where cl.is_eligible
          order by cl.created_at asc, cl.id asc
          limit ${CRM_BROADCAST_SAMPLE_LIMIT}
        ) s
      )`
    : sql`sample as (select '[]'::json as sample_recipients)`;

  const res = await client.execute(sql`
    ${cteSql},
    summary as (
      select ${SEGMENT_SUMMARY_COLUMNS_SQL}
      from classified cl
    ),
    ${sampleCteSql}
    select summary.*, sample.sample_recipients
    from summary cross join sample
  `);

  const row = (res.rows[0] ?? {}) as Record<string, unknown>;
  const rawSample = Array.isArray(row.sample_recipients)
    ? (row.sample_recipients as Array<{ contactId: string; firstName: string; lastName: string; phone: string }>)
    : [];

  return {
    ...parseSegmentCounts(row),
    sampleRecipients: rawSample,
  };
}

/**
 * Evaluates segment counts and freezes exact eligible recipients into a
 * transaction-local staging relation (`pg_temp.crm_bcast_eligible`, `ON COMMIT DROP`)
 * in one single atomic MVCC statement so campaign counters, quota usage,
 * and queued recipients never diverge under concurrent contact mutations.
 */
async function snapshotAndSummarizeBroadcastSegment(
  tx: DbClient,
  organizationId: string,
  segmentFilter: BroadcastSegmentFilter,
  parameterMode: CrmTemplateParameterMode,
  remainingQuota: number,
): Promise<BroadcastSegmentCounts & { stagedCount: number }> {
  await tx.execute(sql`drop table if exists pg_temp.crm_bcast_eligible`);
  await tx.execute(sql`
    create temp table crm_bcast_eligible (
      seq integer primary key,
      id text not null,
      first_name text not null,
      last_name text not null,
      norm_phone text not null
    ) on commit drop
  `);

  const cteSql = buildClassifiedSegmentCte(organizationId, segmentFilter, parameterMode);
  const res = await tx.execute(sql`
    ${cteSql},
    eligible_numbered as (
      select
        row_number() over (order by cl.created_at asc, cl.id asc)::int as seq,
        count(*) over ()::int as eligible_total,
        cl.id,
        cl.first_name,
        cl.last_name,
        cl.norm_phone,
        cl.is_invalid_param
      from classified cl
      where cl.is_eligible
    ),
    param_check as (
      select count(*) filter (where en.is_invalid_param)::int as invalid_param_count
      from eligible_numbered en
    ),
    snap as (
      insert into pg_temp.crm_bcast_eligible (seq, id, first_name, last_name, norm_phone)
      select en.seq, en.id, en.first_name, en.last_name, en.norm_phone
      from eligible_numbered en
      cross join param_check pc
      where en.eligible_total > 0
        and en.eligible_total <= ${remainingQuota}
        and pc.invalid_param_count = 0
      returning seq
    )
    select
      ${SEGMENT_SUMMARY_COLUMNS_SQL},
      (select count(*)::int from snap) as staged_count
    from classified cl
  `);

  const row = (res.rows[0] ?? {}) as Record<string, unknown>;
  return {
    ...parseSegmentCounts(row),
    stagedCount: Number(row.staged_count ?? 0),
  };
}

/**
 * Evaluates a strict server-side segment filter inside `organizationId` using
 * organization-scoped SQL `EXISTS` tag filtering and keyset-paginated scans,
 * returning deduplicated, consented, active, valid-phone contacts along with
 * exact skip counts. Cross-org stage/tag ids fail closed.
 *
 * Bounded by `CRM_BROADCAST_MAX_MATERIALIZED_AUDIENCE` (`100_000`) so Node
 * heap cannot grow unboundedly. Preview and broadcast queueing use
 * `summarizeBroadcastSegment` (server-side aggregation) + SQL cursor batching
 * instead of materializing full segments in Node.
 */
export async function evaluateBroadcastAudience(
  client: DbClient,
  organizationId: string,
  segmentFilter: BroadcastSegmentFilter,
): Promise<BroadcastAudienceEvaluation> {
  const filterValidity = await validateSegmentFilter(client, organizationId, segmentFilter);
  if ("kind" in filterValidity) return filterValidity;

  const baseConditions: SQL[] = [eq(crmContact.organizationId, organizationId), eq(crmContact.status, "ACTIVE")];
  if (segmentFilter.stageId) {
    baseConditions.push(eq(crmContact.currentStageId, segmentFilter.stageId));
  }
  if (segmentFilter.tagId) {
    baseConditions.push(buildOrgScopedTagExistsSql(crmContact.id, organizationId, segmentFilter.tagId));
  }

  const seenPhones = new Set<string>();
  const eligible: BroadcastEligibleRecipient[] = [];
  let totalInSegment = 0;
  let skippedNoConsent = 0;
  let skippedSuppressedOrOptOut = 0;
  let skippedInvalidPhone = 0;
  let skippedDuplicatePhone = 0;
  let cursor: { createdAt: Date; id: string } | null = null;

  while (true) {
    const pageConditions = [...baseConditions];
    if (cursor) {
      pageConditions.push(
        or(
          gt(crmContact.createdAt, cursor.createdAt),
          and(eq(crmContact.createdAt, cursor.createdAt), gt(crmContact.id, cursor.id)),
        )!,
      );
    }

    const batch = await client
      .select({
        id: crmContact.id,
        firstName: crmContact.firstName,
        lastName: crmContact.lastName,
        phone: crmContact.phone,
        whatsappOptIn: crmContact.whatsappOptIn,
        whatsappOptInPhone: crmContact.whatsappOptInPhone,
        whatsappOptOutAt: crmContact.whatsappOptOutAt,
        whatsappSuppressed: crmContact.whatsappSuppressed,
        createdAt: crmContact.createdAt,
      })
      .from(crmContact)
      .where(and(...pageConditions))
      .orderBy(asc(crmContact.createdAt), asc(crmContact.id))
      .limit(CRM_BROADCAST_SCAN_BATCH_SIZE);

    if (!batch.length) break;

    for (const contact of batch) {
      totalInSegment += 1;
      if (contact.whatsappSuppressed || contact.whatsappOptOutAt !== null) {
        skippedSuppressedOrOptOut += 1;
        continue;
      }
      const normalizedPhone = normalizeWhatsAppPhone(contact.phone);
      if (!normalizedPhone && contact.phone && contact.phone.trim() !== "") {
        skippedInvalidPhone += 1;
        continue;
      }
      if (
        !normalizedPhone ||
        !contact.whatsappOptIn ||
        !contact.whatsappOptInPhone ||
        contact.whatsappOptInPhone !== normalizedPhone
      ) {
        skippedNoConsent += 1;
        continue;
      }
      if (seenPhones.has(normalizedPhone)) {
        skippedDuplicatePhone += 1;
        continue;
      }
      if (eligible.length >= CRM_BROADCAST_MAX_MATERIALIZED_AUDIENCE) {
        throw new Error(`BROADCAST_AUDIENCE_EXCEEDS_MAX_MATERIALIZATION:${CRM_BROADCAST_MAX_MATERIALIZED_AUDIENCE}`);
      }
      seenPhones.add(normalizedPhone);
      eligible.push({
        contactId: contact.id,
        firstName: contact.firstName,
        lastName: contact.lastName,
        normalizedPhone,
      });
    }

    const last = batch[batch.length - 1]!;
    cursor = { createdAt: last.createdAt, id: last.id };
    if (batch.length < CRM_BROADCAST_SCAN_BATCH_SIZE) break;
  }

  return {
    kind: "ok",
    totalInSegment,
    eligible,
    skippedNoConsent,
    skippedSuppressedOrOptOut,
    skippedInvalidPhone,
    skippedDuplicatePhone,
  };
}

async function getUsedTodayInWindow(
  client: DbClient,
  organizationId: string,
  dailyWindowKey: string,
): Promise<number> {
  const [row] = await client
    .select({ used: sql<number>`coalesce(sum(${crmBroadcast.totalTargeted}), 0)::int` })
    .from(crmBroadcast)
    .where(
      and(
        eq(crmBroadcast.organizationId, organizationId),
        eq(crmBroadcast.dailyWindowKey, dailyWindowKey),
        ne(crmBroadcast.status, "CANCELLED"),
      ),
    );
  return Number(row?.used ?? 0);
}

/**
 * Dry-run broadcast preview: computes segment counts and up to 20 sample
 * recipients inside PostgreSQL without materializing full segments in Node.js,
 * and checks template approval, parameter eligibility, and daily quota.
 */
export async function previewCrmBroadcast(
  actorRole: OrganizationRole,
  organizationId: string,
  input: {
    templateId: string;
    language: string;
    parameterMode: CrmTemplateParameterMode;
    segmentFilter: BroadcastSegmentFilter;
  },
  overrides?: { now?: Date; dailyLimit?: number; timeZone?: string },
): Promise<BroadcastPreviewResult> {
  if (!canManageCrmBroadcasts(actorRole)) return { kind: "forbidden" };

  const [account] = await db
    .select({ id: whatsappAccount.id, status: whatsappAccount.status, provider: whatsappAccount.provider })
    .from(whatsappAccount)
    .where(eq(whatsappAccount.organizationId, organizationId))
    .limit(1);
  if (!account || account.provider !== "meta" || account.status !== "ACTIVE") {
    return { kind: "no_account" };
  }

  const [template] = await db
    .select()
    .from(whatsappTemplate)
    .where(and(eq(whatsappTemplate.id, input.templateId), eq(whatsappTemplate.organizationId, organizationId)))
    .limit(1);
  if (!template || template.status !== "APPROVED" || template.language !== input.language) {
    return { kind: "invalid_template" };
  }
  if (!isTemplateParameterModeCompatible(input.parameterMode, template.parameterCount)) {
    return { kind: "invalid_parameters" };
  }

  const filterValidity = await validateSegmentFilter(db, organizationId, input.segmentFilter);
  if ("kind" in filterValidity) return filterValidity;

  const summary = await summarizeBroadcastSegment(db, organizationId, input.segmentFilter, input.parameterMode, {
    includeSample: true,
  });
  if (summary.invalidParamCount > 0) return { kind: "invalid_parameters" };

  const { dailyLimit, timeZone, dailyWindowKey } = getBroadcastConfig(overrides);
  const usedToday = await getUsedTodayInWindow(db, organizationId, dailyWindowKey);

  return {
    kind: "ok",
    totalInSegment: summary.totalInSegment,
    eligibleCount: summary.eligibleCount,
    skippedNoConsent: summary.skippedNoConsent,
    skippedSuppressedOrOptOut: summary.skippedSuppressedOrOptOut,
    skippedInvalidPhone: summary.skippedInvalidPhone,
    skippedDuplicatePhone: summary.skippedDuplicatePhone,
    dailyLimit,
    usedToday,
    remainingToday: Math.max(0, dailyLimit - usedToday),
    dailyWindowKey,
    timeZone,
    sampleRecipients: summary.sampleRecipients,
  };
}

/**
 * Concurrency-safe, idempotent broadcast creation + outbox queuing.
 * Acquires per-(org, requestId) then per-(org, day) advisory locks, fails fast
 * when daily quota is already exhausted before scanning contacts, evaluates
 * segment counts and parameter validity server-side in PostgreSQL, verifies
 * `eligibleCount <= remainingQuota`, and streams/inserts recipients in bounded
 * batches via `NO SCROLL CURSOR` without N+1 queries or full-segment arrays.
 */
export async function createAndQueueCrmBroadcast(
  actorUserId: string,
  actorRole: OrganizationRole,
  organizationId: string,
  input: {
    name: string;
    templateId: string;
    language: string;
    parameterMode: CrmTemplateParameterMode;
    segmentFilter: BroadcastSegmentFilter;
    requestId?: string;
  },
  overrides?: { now?: Date; dailyLimit?: number; timeZone?: string },
): Promise<BroadcastEnqueueResult> {
  if (!canManageCrmBroadcasts(actorRole)) return { kind: "forbidden" };

  const cfg = getBroadcastConfig(overrides);
  const localRequestId = input.requestId?.trim().slice(0, 128) || null;

  return db.transaction(async (tx) => {
    if (localRequestId) {
      const reqLockKey = `crm-broadcast-req:${organizationId}:${localRequestId}`;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${reqLockKey}))`);

      const [existing] = await tx
        .select({
          id: crmBroadcast.id,
          totalTargeted: crmBroadcast.totalTargeted,
          dailyWindowKey: crmBroadcast.dailyWindowKey,
        })
        .from(crmBroadcast)
        .where(and(eq(crmBroadcast.organizationId, organizationId), eq(crmBroadcast.localRequestId, localRequestId)))
        .limit(1);
      if (existing) {
        return {
          kind: "ok",
          id: existing.id,
          created: false,
          totalTargeted: existing.totalTargeted,
          dailyWindowKey: existing.dailyWindowKey,
        };
      }
    }

    const [account] = await tx
      .select()
      .from(whatsappAccount)
      .where(eq(whatsappAccount.organizationId, organizationId))
      .limit(1);
    if (!account || account.provider !== "meta" || account.status !== "ACTIVE") {
      return { kind: "no_account" };
    }

    const [template] = await tx
      .select()
      .from(whatsappTemplate)
      .where(and(eq(whatsappTemplate.id, input.templateId), eq(whatsappTemplate.organizationId, organizationId)))
      .limit(1);
    if (!template || template.status !== "APPROVED" || template.language !== input.language) {
      return { kind: "invalid_template" };
    }
    if (!isTemplateParameterModeCompatible(input.parameterMode, template.parameterCount)) {
      return { kind: "invalid_parameters" };
    }

    const filterValidity = await validateSegmentFilter(tx, organizationId, input.segmentFilter);
    if ("kind" in filterValidity) return filterValidity;

    // Serialize all broadcast quota checks & inserts per org + configured day window.
    const lockKey = `crm-broadcast:${organizationId}:${cfg.dailyWindowKey}`;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const usedToday = await getUsedTodayInWindow(tx, organizationId, cfg.dailyWindowKey);
    const remainingQuota = Math.max(0, cfg.dailyLimit - usedToday);
    if (remainingQuota <= 0) {
      return {
        kind: "daily_limit_exceeded",
        limit: cfg.dailyLimit,
        usedToday,
        requested: 0,
        remaining: 0,
        dailyWindowKey: cfg.dailyWindowKey,
      };
    }

    // Atomic transaction-local MVCC snapshot + summary check: freezes the exact eligible
    // audience under READ COMMITTED before inserting crmBroadcast or consuming cursor rows,
    // without blocking requestId lock visibility.
    const summary = await snapshotAndSummarizeBroadcastSegment(
      tx,
      organizationId,
      input.segmentFilter,
      input.parameterMode,
      remainingQuota,
    );
    if (summary.eligibleCount === 0) return { kind: "empty_audience" };
    if (summary.invalidParamCount > 0) return { kind: "invalid_parameters" };

    if (summary.eligibleCount > remainingQuota) {
      return {
        kind: "daily_limit_exceeded",
        limit: cfg.dailyLimit,
        usedToday,
        requested: summary.eligibleCount,
        remaining: remainingQuota,
        dailyWindowKey: cfg.dailyWindowKey,
      };
    }

    if (summary.stagedCount !== summary.eligibleCount) {
      throw new Error("BROADCAST_SNAPSHOT_STAGING_MISMATCH");
    }

    const broadcastId = crypto.randomUUID();
    await tx.insert(crmBroadcast).values({
      id: broadcastId,
      organizationId,
      name: input.name,
      templateId: template.id,
      templateName: template.name,
      templateLanguage: template.language,
      parameterMode: input.parameterMode,
      segmentFilter: input.segmentFilter,
      status: "QUEUED",
      totalTargeted: summary.eligibleCount,
      skippedNoConsent: summary.skippedNoConsent,
      skippedSuppressedOrOptOut: summary.skippedSuppressedOrOptOut,
      skippedInvalidPhone: summary.skippedInvalidPhone,
      skippedDuplicatePhone: summary.skippedDuplicatePhone,
      dailyWindowKey: cfg.dailyWindowKey,
      localRequestId,
      createdByUserId: actorUserId,
      queuedAt: cfg.now,
    });

    await tx.execute(sql`
      declare crm_bcast_rec_cursor no scroll cursor for
      select
        id as "contactId",
        first_name as "firstName",
        last_name as "lastName",
        norm_phone as "normalizedPhone"
      from pg_temp.crm_bcast_eligible
      order by seq asc
    `);

    let insertedTotal = 0;
    const batchFetchSql = sql`fetch forward 250 from crm_bcast_rec_cursor`;
    while (true) {
      const batchRes = await tx.execute(batchFetchSql);
      const batchRows = batchRes.rows as Array<{
        contactId: string;
        firstName: string;
        lastName: string;
        normalizedPhone: string;
      }>;
      if (!batchRows.length) break;

      if (insertedTotal + batchRows.length > summary.eligibleCount) {
        throw new Error("BROADCAST_QUOTA_INVARIANT_EXCEEDED");
      }

      const msgValues: Array<typeof whatsappMessage.$inferInsert> = [];
      const recValues: Array<typeof crmBroadcastRecipient.$inferInsert> = [];
      const outboxInputs: Array<Parameters<typeof enqueueOutboxEventsBatch>[1][number]> = [];

      for (const recipient of batchRows) {
        const bodyParameters = resolveContactTemplateParameters(input.parameterMode, template.parameterCount, {
          firstName: recipient.firstName,
          lastName: recipient.lastName,
        });
        if (!bodyParameters) {
          throw new Error("BROADCAST_INVALID_PARAMETER_INVARIANT");
        }

        const messageId = crypto.randomUUID();
        msgValues.push({
          id: messageId,
          organizationId,
          accountId: account.id,
          contactId: recipient.contactId,
          direction: "OUTBOUND",
          messageType: "TEMPLATE",
          status: "QUEUED",
          localRequestId: `crm-bcast:${broadcastId}:${recipient.contactId}`,
          toPhone: recipient.normalizedPhone,
          templateName: template.name,
          templateLanguage: template.language,
          bodyParameters,
          bodyParametersEncrypted: null,
          createdByUserId: actorUserId,
        });

        recValues.push({
          organizationId,
          broadcastId,
          contactId: recipient.contactId,
          normalizedPhone: recipient.normalizedPhone,
          whatsappMessageId: messageId,
          status: "QUEUED",
        });

        outboxInputs.push({
          organizationId,
          aggregateType: "whatsappMessage",
          aggregateId: messageId,
          eventType: "WHATSAPP_TEMPLATE_SEND",
          payload: { messageId },
          idempotencyKey: `whatsapp-message:${messageId}`,
        });
      }

      await tx.insert(whatsappMessage).values(msgValues);
      await tx.insert(crmBroadcastRecipient).values(recValues);
      await enqueueOutboxEventsBatch(tx, outboxInputs);
      insertedTotal += batchRows.length;

      if (batchRows.length < CRM_BROADCAST_INSERT_BATCH_SIZE) break;
    }

    await tx.execute(sql`close crm_bcast_rec_cursor`);

    if (insertedTotal !== summary.eligibleCount) {
      throw new Error("BROADCAST_SNAPSHOT_COUNT_MISMATCH");
    }

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "crm.broadcast.queue",
      entityType: "crm_broadcast",
      entityId: broadcastId,
      metadata: {
        organizationId,
        templateId: template.id,
        totalTargeted: insertedTotal,
        dailyWindowKey: cfg.dailyWindowKey,
      },
    });

    return {
      kind: "ok",
      id: broadcastId,
      created: true,
      totalTargeted: insertedTotal,
      dailyWindowKey: cfg.dailyWindowKey,
    };
  });
}

const broadcastStatusRank: Record<string, number> = {
  QUEUED: 0,
  SENT: 1,
  DELIVERED: 2,
  READ: 3,
  FAILED: 4,
  SKIPPED: 4,
};

/**
 * Updates `crm_broadcast_recipient` monotonically when its `whatsapp_message`
 * advances via worker delivery or Meta status webhook, and recomputes the
 * parent `crm_broadcast.status` from persisted recipient states.
 */
export async function syncBroadcastRecipientStatusForMessage(
  tx: DbClient,
  organizationId: string,
  whatsappMessageId: string,
  nextStatus: "SENT" | "DELIVERED" | "READ" | "FAILED" | "SKIPPED",
  error?: { code?: string | null; message?: string | null },
): Promise<void> {
  const [recipient] = await tx
    .select({
      id: crmBroadcastRecipient.id,
      broadcastId: crmBroadcastRecipient.broadcastId,
      status: crmBroadcastRecipient.status,
    })
    .from(crmBroadcastRecipient)
    .where(
      and(
        eq(crmBroadcastRecipient.organizationId, organizationId),
        eq(crmBroadcastRecipient.whatsappMessageId, whatsappMessageId),
      ),
    )
    .limit(1);

  if (!recipient) return;

  const curRank = broadcastStatusRank[recipient.status] ?? 0;
  const nextRank = broadcastStatusRank[nextStatus] ?? 0;
  if (nextRank <= curRank) return;

  await tx
    .update(crmBroadcastRecipient)
    .set({
      status: nextStatus,
      skipOrErrorCode: error?.code ? error.code.slice(0, 64) : null,
      skipOrErrorMessage: error?.message ? error.message.slice(0, 500) : null,
      updatedAt: new Date(),
    })
    .where(eq(crmBroadcastRecipient.id, recipient.id));

  const [counts] = await tx
    .select({
      total: sql<number>`count(*)::int`,
      queued: sql<number>`count(*) filter (where ${crmBroadcastRecipient.status} = 'QUEUED')::int`,
      succeeded: sql<number>`count(*) filter (where ${crmBroadcastRecipient.status} in ('SENT','DELIVERED','READ'))::int`,
      failedOrSkipped: sql<number>`count(*) filter (where ${crmBroadcastRecipient.status} in ('FAILED','SKIPPED'))::int`,
    })
    .from(crmBroadcastRecipient)
    .where(eq(crmBroadcastRecipient.broadcastId, recipient.broadcastId));

  const total = Number(counts?.total ?? 0);
  const queued = Number(counts?.queued ?? 0);
  const failedOrSkipped = Number(counts?.failedOrSkipped ?? 0);
  const now = new Date();

  let broadcastStatus: "QUEUED" | "PROCESSING" | "COMPLETED" | "PARTIAL_FAILURE" = "PROCESSING";
  if (queued === total) {
    broadcastStatus = "QUEUED";
  } else if (queued > 0) {
    broadcastStatus = "PROCESSING";
  } else if (failedOrSkipped > 0) {
    broadcastStatus = "PARTIAL_FAILURE";
  } else {
    broadcastStatus = "COMPLETED";
  }

  await tx
    .update(crmBroadcast)
    .set({
      status: broadcastStatus,
      completedAt: queued === 0 ? now : null,
      updatedAt: now,
    })
    .where(eq(crmBroadcast.id, recipient.broadcastId));
}
