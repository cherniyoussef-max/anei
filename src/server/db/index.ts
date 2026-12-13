import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import { env } from "@/server/env";
import * as schema from "@/server/db/schema";
import { hardenPostgresConnectionString } from "@/server/db/connection-string";

type GlobalDb = typeof globalThis & { __aneiPool?: Pool };
const globalDb = globalThis as GlobalDb;

export const pool =
  globalDb.__aneiPool ??
  new Pool({
    connectionString: hardenPostgresConnectionString(env.DATABASE_URL),
    max: env.NODE_ENV === "production" ? env.DB_POOL_MAX : Math.min(env.DB_POOL_MAX, 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    maxLifetimeSeconds: 1800,
  });

// Cache pool on globalThis across all environments so warm serverless
// containers reuse existing connections instead of renegotiating TLS on every request.
globalDb.__aneiPool = pool;

export const db = drizzle(pool, { schema });

export class DbBudgetTimeoutError extends Error {
  readonly operation: string;
  readonly timeoutMs: number;

  constructor(operation: string, timeoutMs: number, options?: { cause?: unknown }) {
    super(`DB_TIMEOUT:${operation}:${timeoutMs}ms`, options);
    this.name = "DbBudgetTimeoutError";
    this.operation = operation;
    this.timeoutMs = timeoutMs;
  }
}

export type BoundedDbTx = NodePgDatabase<typeof schema>;

function isPgTimeoutOrLockError(err: unknown): boolean {
  if (err instanceof DbBudgetTimeoutError) return true;
  const code =
    (err as { code?: string; cause?: { code?: string } } | null)?.code ??
    (err as { cause?: { code?: string } } | null)?.cause?.code;
  return code === "57014" || code === "55P03";
}

/**
 * Runs a single transaction bounded strictly by `timeoutMs`: enforces
 * transaction-local PostgreSQL `statement_timeout` + `lock_timeout` via
 * parameterized `set_config(..., true)` and races against a client timer that
 * evicts stalled sockets cleanly (`release(true)`) so PostgreSQL aborts and
 * releases row locks immediately without affecting the shared pool elsewhere.
 */
export async function withBoundedDbTransaction<T>(
  options: { operation: string; timeoutMs: number; lockTimeoutMs?: number },
  fn: (tx: BoundedDbTx) => Promise<T>,
): Promise<T> {
  const opTimeoutMs = Math.max(25, Math.trunc(options.timeoutMs));
  const pgStmtTimeoutMs = opTimeoutMs > 40 ? opTimeoutMs - 15 : Math.max(15, opTimeoutMs);
  const pgLockTimeoutMs = Math.max(10, Math.min(pgStmtTimeoutMs, Math.trunc(options.lockTimeoutMs ?? pgStmtTimeoutMs)));

  const state: { client: PoolClient | null; timedOut: boolean; finished: boolean; began: boolean } = {
    client: null,
    timedOut: false,
    finished: false,
    began: false,
  };
  let timer: ReturnType<typeof setTimeout> | null = null;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      state.timedOut = true;
      if (state.client) {
        try {
          state.client.release(true);
        } catch {
          // ignore release errors during forced abort
        }
        state.client = null;
      }
      reject(new DbBudgetTimeoutError(options.operation, opTimeoutMs));
    }, opTimeoutMs);
  });

  const workPromise = (async () => {
    const acquired = await pool.connect();
    if (state.timedOut) {
      acquired.release(true);
      throw new DbBudgetTimeoutError(options.operation, opTimeoutMs);
    }
    state.client = acquired;

    await state.client.query("BEGIN");
    state.began = true;
    await state.client.query(
      "SELECT set_config('statement_timeout', $1, true), set_config('lock_timeout', $2, true)",
      [String(pgStmtTimeoutMs), String(pgLockTimeoutMs)],
    );

    const txDb: BoundedDbTx = drizzle(state.client, { schema });
    const result = await fn(txDb);

    await state.client.query("COMMIT");
    state.began = false;
    return result;
  })();

  // Prevent unhandled rejection if timeoutPromise wins the race first
  workPromise.catch(() => undefined);

  try {
    const result = await Promise.race([workPromise, timeoutPromise]);
    state.finished = true;
    return result;
  } catch (err) {
    if (state.began && state.client && !state.timedOut) {
      await state.client.query("ROLLBACK").catch(() => undefined);
    }
    if (state.timedOut || isPgTimeoutOrLockError(err)) {
      throw new DbBudgetTimeoutError(options.operation, opTimeoutMs, { cause: err });
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    if (state.client) {
      try {
        state.client.release(!state.finished || state.timedOut);
      } catch {
        // ignore release cleanup errors
      }
      state.client = null;
    }
  }
}
