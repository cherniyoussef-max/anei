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

  const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
  const rawBase =
    process.env.PHASE05_ADMIN_DATABASE_URL?.trim() ||
    process.env.TEST_DATABASE_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    (process.env.NODE_ENV === "production" ? "" : "postgresql://anei:anei@127.0.0.1:5432/postgres");

  if (!rawBase) {
    console.error("A loopback PostgreSQL base connection URL (TEST_DATABASE_URL or DATABASE_URL) is required.");
    process.exit(1);
  }

  let parsedBase;
  try {
    parsedBase = new URL(rawBase);
  } catch {
    console.error("Invalid PostgreSQL base connection URL (details omitted to avoid printing credentials).");
    process.exit(1);
  }

  const host = parsedBase.hostname.toLowerCase();
  if (!LOOPBACK_HOSTS.has(host)) {
    console.error(`Refusing AI-enabled E2E runner against non-loopback PostgreSQL host: ${host}`);
    process.exit(1);
  }

  const ts = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const rand = crypto.randomBytes(4).toString("hex");
  const dbName = `anei_e2e_ai_${ts}_${rand}`;

  const maintUrl = new URL(parsedBase.toString());
  maintUrl.pathname = "/postgres";

  const isoUrl = new URL(parsedBase.toString());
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
  const authSecret = crypto.randomBytes(32).toString("hex");
  const cronSecret = crypto.randomBytes(24).toString("hex");
  console.log([maintUrl.toString(), isoUrl.toString(), dbName, runId, String(port), authSecret, cronSecret].join("\t"));
')"

IFS=$'\t' read -r MAINT_DB_URL ISO_DB_URL DISPOSABLE_DB RUN_ID APP_PORT GENERATED_AUTH_SECRET GENERATED_CRON_SECRET <<<"$META"
LOG_FILE="/tmp/anei-${DISPOSABLE_DB}.log"
SERVER_PID=""
CREATED_DB=0

cleanup() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  if [ "$CREATED_DB" -eq 1 ]; then
    MAINT_DB_URL="$MAINT_DB_URL" DISPOSABLE_DB="$DISPOSABLE_DB" node --input-type=module -e '
      import pg from "pg";
      const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
      const db = process.env.DISPOSABLE_DB;
      if (!db || !/^anei_e2e_ai_[a-z0-9_]+$/.test(db)) process.exit(0);
      const maintUrl = process.env.MAINT_DB_URL;
      if (!maintUrl || !LOOPBACK_HOSTS.has(new URL(maintUrl).hostname.toLowerCase())) process.exit(0);
      const client = new pg.Client({ connectionString: maintUrl });
      await client.connect();
      try {
        await client.query(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
      } finally {
        await client.end();
      }
    ' 2>/dev/null || true
  fi
  rm -f "$LOG_FILE"
}
trap cleanup EXIT

MAINT_DB_URL="$MAINT_DB_URL" DISPOSABLE_DB="$DISPOSABLE_DB" node --input-type=module -e '
  import pg from "pg";
  const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
  const db = process.env.DISPOSABLE_DB;
  if (!db || !/^anei_e2e_ai_[a-z0-9_]+$/.test(db)) {
    throw new Error(`Invalid disposable DB name: ${db}`);
  }
  const maintUrl = process.env.MAINT_DB_URL;
  if (!maintUrl || !LOOPBACK_HOSTS.has(new URL(maintUrl).hostname.toLowerCase())) {
    throw new Error("Refusing CREATE DATABASE against non-loopback PostgreSQL host.");
  }
  const client = new pg.Client({ connectionString: maintUrl });
  await client.connect();
  try {
    await client.query(`CREATE DATABASE "${db}"`);
  } finally {
    await client.end();
  }
'
CREATED_DB=1

env -u TEST_DATABASE_URL -u REDIS_URL DATABASE_URL="$ISO_DB_URL" npm run db:migrate >/dev/null
env -u TEST_DATABASE_URL -u REDIS_URL DATABASE_URL="$ISO_DB_URL" npm run db:seed >/dev/null

ISO_DB_URL="$ISO_DB_URL" DISPOSABLE_DB="$DISPOSABLE_DB" RUN_ID="$RUN_ID" node --input-type=module -e '
  import pg from "pg";
  const client = new pg.Client({ connectionString: process.env.ISO_DB_URL });
  await client.connect();
  try {
    await client.query(`
      CREATE TABLE "_anei_e2e_run_ownership" (
        "run_id" text PRIMARY KEY,
        "database_name" text NOT NULL,
        "project" text NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await client.query(
      `INSERT INTO "_anei_e2e_run_ownership" ("run_id", "database_name", "project") VALUES ($1, $2, $3)`,
      [process.env.RUN_ID, process.env.DISPOSABLE_DB, "ai-enabled-routes"],
    );
  } finally {
    await client.end();
  }
'

# Run local standalone Next.js server with ENABLE_AI="true" (no live LLM provider keys,
# ENABLE_MCP="false") in isolated ANEI_LOCAL_PRODUCTION=1 smoke mode only.
env -u TEST_DATABASE_URL -u PHASE05_ADMIN_DATABASE_URL -u REDIS_URL \
  PORT="$APP_PORT" \
  DATABASE_URL="$ISO_DB_URL" \
  BETTER_AUTH_SECRET="$GENERATED_AUTH_SECRET" \
  CRON_SECRET="$GENERATED_CRON_SECRET" \
  AUTH_REQUIRE_EMAIL_VERIFICATION="false" \
  ENABLE_ADMIN_MFA="false" \
  ENABLE_GOOGLE_AUTH="false" \
  ENABLE_CLICTOPAY="false" \
  ENABLE_AI="true" \
  ENABLE_WHATSAPP="false" \
  ENABLE_MCP="false" \
  PAYMENT_ALLOW_MOCK="true" \
  PAYMENT_DEFAULT_PROVIDER="mock" \
  STORAGE_PROVIDER="local" \
  npm run start:local >"$LOG_FILE" 2>&1 &
SERVER_PID=$!

READY=0
for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:${APP_PORT}/api/health" >/dev/null 2>&1; then
    READY=1
    break
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "AI-enabled isolated server terminated prematurely:" >&2
    cat "$LOG_FILE" >&2 || true
    exit 1
  fi
  sleep 0.5
done

if [ "$READY" -ne 1 ]; then
  echo "AI-enabled isolated server did not become ready on port ${APP_PORT}:" >&2
  cat "$LOG_FILE" >&2 || true
  exit 1
fi

JSON_OUT_DIR="${ANEI_E2E_JSON_DIR:-}"
REPORTER="list"
if [ -n "$JSON_OUT_DIR" ]; then
  mkdir -p "$JSON_OUT_DIR"
  REPORTER="list,json"
fi

echo "==> Running real-HTTP ENABLE_AI=true route suite on http://localhost:${APP_PORT} (DB=${DISPOSABLE_DB})"
env -u DATABASE_URL -u PHASE05_ADMIN_DATABASE_URL \
  PLAYWRIGHT_SKIP_WEBSERVER="1" \
  PLAYWRIGHT_HTML_OPEN="never" \
  PLAYWRIGHT_BASE_URL="http://localhost:${APP_PORT}" \
  TEST_DATABASE_URL="$ISO_DB_URL" \
  ANEI_E2E_DB_NAME="$DISPOSABLE_DB" \
  ANEI_E2E_RUN_ID="$RUN_ID" \
  ANEI_E2E_ENABLE_AI="true" \
  PLAYWRIGHT_JSON_OUTPUT_NAME="${JSON_OUT_DIR:+$JSON_OUT_DIR/ai-routes-enabled.json}" \
  npx playwright test --project=chromium tests/e2e/ai-tools-enabled-routes.spec.ts --reporter="$REPORTER"
