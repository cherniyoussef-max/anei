#!/usr/bin/env bash
set -euo pipefail

if [ ! -f ".next/standalone/server.js" ]; then
  echo "Standalone build not found (.next/standalone/server.js). Run \`npm run build\` first." >&2
  exit 1
fi

META="$(node --input-type=module -e '
  import crypto from "node:crypto";
  import net from "node:net";
  import { config } from "dotenv";

  config({ path: ".env.local", quiet: true });
  config({ path: ".env", quiet: true });

  const rawBase =
    process.env.PHASE05_ADMIN_DATABASE_URL?.trim() ||
    process.env.TEST_DATABASE_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    (process.env.NODE_ENV === "production" ? "" : "postgresql://anei:anei@127.0.0.1:5432/postgres");

  if (!rawBase) {
    throw new Error("A PostgreSQL base connection URL (PHASE05_ADMIN_DATABASE_URL, TEST_DATABASE_URL, or DATABASE_URL) is required.");
  }

  const ts = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const rand = crypto.randomBytes(4).toString("hex");
  const dbName = `anei_p05_degraded_${ts}_${rand}`;

  const maintUrl = new URL(rawBase);
  maintUrl.pathname = "/postgres";

  const isoUrl = new URL(rawBase);
  isoUrl.pathname = `/${dbName}`;

  const port = await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string" || addr.port === 3000) {
        srv.close(() => reject(new Error("Unable to allocate isolated port != 3000")));
        return;
      }
      const p = addr.port;
      srv.close(() => resolve(p));
    });
  });

  const runId = crypto.randomUUID();
  const authSecret = crypto.randomBytes(24).toString("hex");
  console.log([maintUrl.toString(), isoUrl.toString(), dbName, runId, String(port), authSecret].join("\t"));
')"

IFS=$'\t' read -r MAINT_DB_URL ISO_DB_URL DISPOSABLE_DB RUN_ID APP_PORT GENERATED_AUTH_SECRET <<<"$META"
LOG_FILE="/tmp/anei-${DISPOSABLE_DB}.log"
SERVER_PID=""

cleanup() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  MAINT_DB_URL="$MAINT_DB_URL" DISPOSABLE_DB="$DISPOSABLE_DB" node --input-type=module -e '
    import pg from "pg";
    const db = process.env.DISPOSABLE_DB;
    if (!db || !/^anei_p05_degraded_[a-z0-9_]+$/.test(db)) process.exit(0);
    const client = new pg.Client({ connectionString: process.env.MAINT_DB_URL });
    await client.connect();
    try {
      await client.query(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
    } finally {
      await client.end();
    }
  ' 2>/dev/null || true
  rm -f "$LOG_FILE"
}
trap cleanup EXIT

MAINT_DB_URL="$MAINT_DB_URL" DISPOSABLE_DB="$DISPOSABLE_DB" node --input-type=module -e '
  import pg from "pg";
  const db = process.env.DISPOSABLE_DB;
  if (!db || !/^anei_p05_degraded_[a-z0-9_]+$/.test(db)) {
    throw new Error(`Invalid disposable DB name: ${db}`);
  }
  const client = new pg.Client({ connectionString: process.env.MAINT_DB_URL });
  await client.connect();
  try {
    await client.query(`CREATE DATABASE "${db}"`);
  } finally {
    await client.end();
  }
'

env -u TEST_DATABASE_URL DATABASE_URL="$ISO_DB_URL" npm run db:migrate

ISO_DB_URL="$ISO_DB_URL" DISPOSABLE_DB="$DISPOSABLE_DB" RUN_ID="$RUN_ID" node --input-type=module -e '
  import pg from "pg";
  const client = new pg.Client({ connectionString: process.env.ISO_DB_URL });
  await client.connect();
  try {
    await client.query(`
      CREATE TABLE "_anei_e2e_degraded_run_ownership" (
        "run_id" text PRIMARY KEY,
        "database_name" text NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await client.query(
      `INSERT INTO "_anei_e2e_degraded_run_ownership" ("run_id", "database_name") VALUES ($1, $2)`,
      [process.env.RUN_ID, process.env.DISPOSABLE_DB],
    );
  } finally {
    await client.end();
  }
'

env -u TEST_DATABASE_URL -u REDIS_URL \
  PORT="$APP_PORT" \
  DATABASE_URL="$ISO_DB_URL" \
  BETTER_AUTH_SECRET="${BETTER_AUTH_SECRET:-$GENERATED_AUTH_SECRET}" \
  STORAGE_PROVIDER="${STORAGE_PROVIDER:-s3-compatible}" \
  STORAGE_ENDPOINT="${STORAGE_ENDPOINT:-http://127.0.0.1:9100}" \
  STORAGE_REGION="${STORAGE_REGION:-us-east-1}" \
  STORAGE_BUCKET="${STORAGE_BUCKET:-anei-degraded-e2e}" \
  STORAGE_ACCESS_KEY_ID="${STORAGE_ACCESS_KEY_ID:-degraded-e2e-access}" \
  STORAGE_SECRET_ACCESS_KEY="${STORAGE_SECRET_ACCESS_KEY:-degraded-e2e-secret}" \
  STORAGE_FORCE_PATH_STYLE="${STORAGE_FORCE_PATH_STYLE:-true}" \
  npm run start:local >"$LOG_FILE" 2>&1 &
SERVER_PID=$!

for _ in $(seq 1 40); do
  if curl -fsS "http://localhost:${APP_PORT}/api/health" >/dev/null 2>&1; then
    break
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "Isolated degraded E2E app instance exited unexpectedly:" >&2
    cat "$LOG_FILE" >&2
    exit 1
  fi
  sleep 0.5
done

if ! curl -fsS "http://localhost:${APP_PORT}/api/health" >/dev/null 2>&1; then
  echo "Isolated degraded E2E app instance did not become healthy on port ${APP_PORT}:" >&2
  cat "$LOG_FILE" >&2
  exit 1
fi

env -u DATABASE_URL -u TEST_DATABASE_URL -u PHASE05_ADMIN_DATABASE_URL \
  PHASE05_DEGRADED_ISOLATED="1" \
  PHASE05_DEGRADED_RUN_ID="$RUN_ID" \
  PHASE05_DEGRADED_DB_NAME="$DISPOSABLE_DB" \
  PHASE05_DEGRADED_DATABASE_URL="$ISO_DB_URL" \
  PLAYWRIGHT_BASE_URL="http://localhost:${APP_PORT}" \
  npx playwright test --config=playwright.degraded.config.ts --reporter=list "$@"
