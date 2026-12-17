#!/usr/bin/env bash
set -euo pipefail

APP_PORT="${ANEI_JOURNEY_PORT:-3222}"
CLICTOPAY_PORT="${FAKE_CLICTOPAY_PORT:-4010}"
DB_NAME="${ANEI_JOURNEY_DB:-anei_e2e_round4_21}"
REPORT_DIR="${ANEI_JOURNEYS_REPORT_DIR:-test-results/journeys-report}"
ONLY_JOURNEYS=0
ONLY_AUDIT=0
FORCE_BUILD=0
KEEP_DB=0
WORKERS="${ANEI_JOURNEY_WORKERS:-1}"
CUSTOM_SPECS=()
if [ -n "${ANEI_JOURNEY_SPECS:-}" ]; then
  read -r -a CUSTOM_SPECS <<<"$ANEI_JOURNEY_SPECS"
fi

while [ "$#" -gt 0 ]; do
  case "$1" in
    --only-journeys) ONLY_JOURNEYS=1; shift ;;
    --only-audit) ONLY_AUDIT=1; shift ;;
    --build) FORCE_BUILD=1; shift ;;
    --keep-db) KEEP_DB=1; shift ;;
    --workers=*) WORKERS="${1#--workers=}"; shift ;;
    --workers) WORKERS="${2:-1}"; shift 2 ;;
    tests/*) CUSTOM_SPECS+=("$1"); shift ;;
    *) echo "Unknown flag: $1" >&2; exit 1 ;;
  esac
done

BASE_PG_URL="$(node --input-type=module -e '
  import { config } from "dotenv";
  config({ path: ".env.local", quiet: true });
  config({ path: ".env", quiet: true });
  const raw =
    process.env.TEST_DATABASE_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    "postgresql://anei:anei@127.0.0.1:5432/postgres";
  const parsed = new URL(raw);
  const host = parsed.hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error(`Refusing journey runner against non-loopback PostgreSQL host: ${host}`);
  }
  parsed.pathname = "/postgres";
  console.log(parsed.toString());
')"

ISO_DB_URL="$(BASE_PG_URL="$BASE_PG_URL" DB_NAME="$DB_NAME" node --input-type=module -e '
  const u = new URL(process.env.BASE_PG_URL);
  u.pathname = `/${process.env.DB_NAME}`;
  console.log(u.toString());
')"

if ! curl -fsS "http://127.0.0.1:8025/api/v1/messages" >/dev/null 2>&1; then
  echo "Mailpit is not reachable on http://127.0.0.1:8025. Start Mailpit before running journeys." >&2
  exit 1
fi

RUN_ID="$(node --input-type=module -e 'import crypto from "node:crypto"; console.log(crypto.randomUUID());')"
AUTH_SECRET="$(node --input-type=module -e 'import crypto from "node:crypto"; console.log(crypto.randomBytes(32).toString("hex"));')"
CRON_SECRET="$(node --input-type=module -e 'import crypto from "node:crypto"; console.log(crypto.randomBytes(24).toString("hex"));')"

CREATED_DB=0
CLICTOPAY_PID=""
SERVER_PID=""
CLICTOPAY_LOG="/tmp/anei-fake-clictopay-${APP_PORT}.log"
SERVER_LOG="/tmp/anei-journeys-server-${APP_PORT}.log"

cleanup() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    pkill -P "$SERVER_PID" 2>/dev/null || true
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  if [ -n "$CLICTOPAY_PID" ] && kill -0 "$CLICTOPAY_PID" 2>/dev/null; then
    pkill -P "$CLICTOPAY_PID" 2>/dev/null || true
    kill "$CLICTOPAY_PID" 2>/dev/null || true
    wait "$CLICTOPAY_PID" 2>/dev/null || true
  fi
  if [ "$CREATED_DB" -eq 1 ] && [ "$KEEP_DB" -eq 0 ] && [[ "$DB_NAME" =~ ^anei_e2e_[a-z0-9_]+$ ]]; then
    BASE_PG_URL="$BASE_PG_URL" DB_NAME="$DB_NAME" node --input-type=module -e '
      import pg from "pg";
      const client = new pg.Client({ connectionString: process.env.BASE_PG_URL });
      await client.connect();
      try {
        await client.query(`DROP DATABASE IF EXISTS "${process.env.DB_NAME}" WITH (FORCE)`);
      } finally {
        await client.end();
      }
    ' >/dev/null 2>&1 || true
    echo "==> Dropped disposable DB ${DB_NAME}"
  fi
  if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    git checkout -- next-env.d.ts AGENTS.md >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

if [ "$FORCE_BUILD" -eq 1 ] || [ ! -f ".next/standalone/server.js" ]; then
  echo "==> Building standalone application..."
  npm run build
fi

echo "==> Provisioning disposable database ${DB_NAME}..."
BASE_PG_URL="$BASE_PG_URL" DB_NAME="$DB_NAME" node --input-type=module -e '
  import pg from "pg";
  const db = process.env.DB_NAME;
  if (!/^anei_e2e_[a-z0-9_]+$/.test(db)) throw new Error(`Invalid disposable DB name: ${db}`);
  const client = new pg.Client({ connectionString: process.env.BASE_PG_URL });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
    await client.query(`CREATE DATABASE "${db}"`);
  } finally {
    await client.end();
  }
'
CREATED_DB=1

echo "==> Running migrations & seeds (Mailpit SMTP 127.0.0.1:1025)..."
env -u TEST_DATABASE_URL -u REDIS_URL \
  DATABASE_URL="$ISO_DB_URL" \
  SMTP_HOST="127.0.0.1" SMTP_PORT="1025" SMTP_SECURE="false" SMTP_USER="" SMTP_PASS="" \
  npm run db:migrate >/dev/null

env -u TEST_DATABASE_URL -u REDIS_URL \
  DATABASE_URL="$ISO_DB_URL" \
  SMTP_HOST="127.0.0.1" SMTP_PORT="1025" SMTP_SECURE="false" SMTP_USER="" SMTP_PASS="" \
  npm run db:seed >/dev/null

env -u TEST_DATABASE_URL -u REDIS_URL \
  DATABASE_URL="$ISO_DB_URL" \
  SMTP_HOST="127.0.0.1" SMTP_PORT="1025" SMTP_SECURE="false" SMTP_USER="" SMTP_PASS="" \
  npx tsx --conditions=react-server scripts/seed-autism-course.ts >/dev/null

env -u TEST_DATABASE_URL -u REDIS_URL \
  DATABASE_URL="$ISO_DB_URL" \
  SMTP_HOST="127.0.0.1" SMTP_PORT="1025" SMTP_SECURE="false" SMTP_USER="" SMTP_PASS="" \
  npx tsx --conditions=react-server scripts/seed-learning-upgrade.ts >/dev/null

ISO_DB_URL="$ISO_DB_URL" DB_NAME="$DB_NAME" RUN_ID="$RUN_ID" node --input-type=module -e '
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
      [process.env.RUN_ID, process.env.DB_NAME, "agent-21-journeys"],
    );
  } finally {
    await client.end();
  }
'

echo "==> Starting fake ClicToPay on port ${CLICTOPAY_PORT}..."
FAKE_CLICTOPAY_PORT="$CLICTOPAY_PORT" npx tsx scripts/fake-clictopay.ts >"$CLICTOPAY_LOG" 2>&1 &
CLICTOPAY_PID=$!
CLICTOPAY_READY=0
for _ in $(seq 1 30); do
  if ! kill -0 "$CLICTOPAY_PID" 2>/dev/null; then
    echo "Fake ClicToPay terminated prematurely:" >&2
    cat "$CLICTOPAY_LOG" >&2 || true
    exit 1
  fi
  if curl -fsS "http://127.0.0.1:${CLICTOPAY_PORT}/health" >/dev/null 2>&1; then
    CLICTOPAY_READY=1
    break
  fi
  sleep 0.2
done
if [ "$CLICTOPAY_READY" -ne 1 ]; then
  echo "Fake ClicToPay failed to become ready on port ${CLICTOPAY_PORT}:" >&2
  cat "$CLICTOPAY_LOG" >&2 || true
  exit 1
fi

echo "==> Starting ANEI standalone server on port ${APP_PORT}..."
env -u TEST_DATABASE_URL -u PHASE05_ADMIN_DATABASE_URL \
  PORT="$APP_PORT" \
  DATABASE_URL="$ISO_DB_URL" \
  BETTER_AUTH_SECRET="$AUTH_SECRET" \
  CRON_SECRET="$CRON_SECRET" \
  APP_URL="http://localhost:${APP_PORT}" \
  BETTER_AUTH_URL="http://localhost:${APP_PORT}" \
  TRUSTED_ORIGINS="http://localhost:${APP_PORT},http://127.0.0.1:${APP_PORT}" \
  SMTP_HOST="127.0.0.1" \
  SMTP_PORT="1025" \
  SMTP_SECURE="false" \
  SMTP_USER="" \
  SMTP_PASS="" \
  SMTP_FROM="ANEI <no-reply@anei.local>" \
  AUTH_REQUIRE_EMAIL_VERIFICATION="true" \
  ENABLE_ADMIN_MFA="false" \
  ENABLE_GOOGLE_AUTH="false" \
  ENABLE_CLICTOPAY="true" \
  CLICTOPAY_USERNAME="anei-test" \
  CLICTOPAY_PASSWORD="anei-test-secret" \
  CLICTOPAY_BASE_URL="http://localhost:${CLICTOPAY_PORT}/payment/rest" \
  CLICTOPAY_RETURN_BASE_URL="http://localhost:${APP_PORT}" \
  PAYMENT_ALLOW_MOCK="false" \
  PAYMENT_DEFAULT_PROVIDER="clictopay" \
  ENABLE_AI="false" \
  ENABLE_WHATSAPP="false" \
  ENABLE_MCP="false" \
  npm run start:local >"$SERVER_LOG" 2>&1 &
SERVER_PID=$!

READY=0
for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:${APP_PORT}/api/health" >/dev/null 2>&1; then
    READY=1
    break
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "App server terminated prematurely:" >&2
    cat "$SERVER_LOG" >&2 || true
    exit 1
  fi
  sleep 0.5
done
if [ "$READY" -ne 1 ]; then
  echo "App server health check timed out on port ${APP_PORT}:" >&2
  cat "$SERVER_LOG" >&2 || true
  exit 1
fi

mkdir -p "$REPORT_DIR/journey-shots" "$REPORT_DIR/audit"

SPECS=()
if [ "${#CUSTOM_SPECS[@]}" -gt 0 ]; then
  SPECS=("${CUSTOM_SPECS[@]}")
elif [ "$ONLY_AUDIT" -eq 1 ]; then
  SPECS=("tests/e2e/audit/ux-audit.spec.ts")
elif [ "$ONLY_JOURNEYS" -eq 1 ]; then
  SPECS=("tests/e2e/journeys")
else
  SPECS=("tests/e2e/journeys" "tests/e2e/audit/ux-audit.spec.ts")
fi

echo "==> Running Playwright (--workers=${WORKERS}): ${SPECS[*]}..."
PW_STATUS=0
env -u DATABASE_URL \
  PLAYWRIGHT_SKIP_WEBSERVER="1" \
  PLAYWRIGHT_BASE_URL="http://localhost:${APP_PORT}" \
  TEST_DATABASE_URL="$ISO_DB_URL" \
  ANEI_E2E_DB_NAME="$DB_NAME" \
  ANEI_E2E_RUN_ID="$RUN_ID" \
  ANEI_E2E_ENABLE_CLICTOPAY="true" \
  ANEI_MAILPIT_URL="http://127.0.0.1:8025" \
  ANEI_JOURNEY_SCREENSHOTS="${REPORT_DIR}/journey-shots" \
  ANEI_AUDIT_DIR="${REPORT_DIR}/audit" \
  PLAYWRIGHT_JSON_OUTPUT_NAME="${REPORT_DIR}/playwright-results.json" \
  npx playwright test "${SPECS[@]}" --project=chromium --workers="${WORKERS}" --reporter=list,json || PW_STATUS=$?

echo "==> Verifying Mailpit-only SMTP log..."
if grep -E "mail\.send" "$SERVER_LOG" | grep -v '"provider":"127.0.0.1"' >/dev/null 2>&1; then
  echo "CRITICAL: Detected mail.send using non-Mailpit provider in ${SERVER_LOG}!" >&2
  grep -E "mail\.send" "$SERVER_LOG" | grep -v '"provider":"127.0.0.1"' >&2 || true
  exit 2
fi
MAIL_COUNT="$(grep -c '"event":"mail.send.succeeded"' "$SERVER_LOG" 2>/dev/null || echo 0)"
echo "==> Verified mail.send.succeeded count (all provider=127.0.0.1): ${MAIL_COUNT}"

echo "==> Generating HTML & JSON report at ${REPORT_DIR}/index.html..."
ANEI_JOURNEYS_REPORT_DIR="$REPORT_DIR" \
  ANEI_AUDIT_DIR="${REPORT_DIR}/audit" \
  ANEI_JOURNEY_SCREENSHOTS="${REPORT_DIR}/journey-shots" \
  npx tsx scripts/generate-journeys-report.ts

exit "$PW_STATUS"
