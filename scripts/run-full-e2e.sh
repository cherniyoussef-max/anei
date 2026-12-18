#!/usr/bin/env bash
set -euo pipefail

if [ ! -f ".next/standalone/server.js" ]; then
  echo "Standalone build not found (.next/standalone/server.js). Run \`npm run build\` first." >&2
  exit 1
fi

PROJECTS=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --project)
      if [ "${2:-}" != "chromium" ] && [ "${2:-}" != "mobile-chromium" ]; then
        echo "Unsupported --project value: ${2:-} (expected chromium or mobile-chromium)" >&2
        exit 1
      fi
      PROJECTS+=("$2")
      shift 2
      ;;
    --project=*)
      val="${1#--project=}"
      if [ "$val" != "chromium" ] && [ "$val" != "mobile-chromium" ]; then
        echo "Unsupported --project value: $val (expected chromium or mobile-chromium)" >&2
        exit 1
      fi
      PROJECTS+=("$val")
      shift
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if [ "${#PROJECTS[@]}" -eq 0 ]; then
  PROJECTS=("chromium" "mobile-chromium")
fi

BASE_PG_URL="$(node --input-type=module -e '
  import { config } from "dotenv";
  config({ path: ".env.local", quiet: true });
  config({ path: ".env", quiet: true });
  const raw =
    process.env.TEST_DATABASE_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    (process.env.NODE_ENV === "production" ? "" : "postgresql://anei:anei@127.0.0.1:5432/postgres");
  if (!raw) {
    throw new Error("A loopback PostgreSQL base connection URL (TEST_DATABASE_URL or DATABASE_URL) is required.");
  }
  const parsed = new URL(raw);
  const host = parsed.hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error(`Refusing full E2E runner against non-loopback PostgreSQL host: ${host}`);
  }
  parsed.pathname = "/postgres";
  console.log(parsed.toString());
')"

# MinIO no longer publishes community images on Docker Hub or quay.io (minio/minio tags now return
# "pull access denied"). Chainguard's maintained MinIO image, pinned by digest so it cannot change under us.
MINIO_IMAGE="${ANEI_E2E_MINIO_IMAGE:-cgr.dev/chainguard/minio@sha256:3614fc2e165a6ac257b6481a0ce244522e3caeff331dae97ce80620cf1720486}"
REDIS_IMAGE="${ANEI_E2E_REDIS_IMAGE:-redis:8-alpine}"
MAILPIT_IMAGE="${ANEI_E2E_MAILPIT_IMAGE:-axllent/mailpit:v1.30.6}"
JSON_OUT_DIR="${ANEI_E2E_JSON_DIR:-$(mktemp -d /tmp/anei-e2e-results.XXXXXX)}"
OWNED_JSON_DIR=0
if [ -z "${ANEI_E2E_JSON_DIR:-}" ]; then
  OWNED_JSON_DIR=1
else
  mkdir -p "$JSON_OUT_DIR"
fi

CREATED_DB=0
CREATED_DB_NAME=""
CREATED_REDIS=0
CREATED_REDIS_CONTAINER=""
CREATED_MINIO=0
CREATED_MINIO_CONTAINER=""
SMTP_PID=""
SMTP_DIR=""
SMTP_LOG=""
CREATED_MAILPIT=0
CREATED_MAILPIT_CONTAINER=""
FAKE_CTP_PID=""
FAKE_CTP_LOG=""
SERVER_PID=""
SERVER_LOG=""

cleanup_project_resources() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    pkill -P "$SERVER_PID" 2>/dev/null || true
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  SERVER_PID=""

  if [ -n "$SERVER_LOG" ] && [ -f "$SERVER_LOG" ]; then
    rm -f "$SERVER_LOG"
  fi
  SERVER_LOG=""

  if [ -n "$SMTP_PID" ] && kill -0 "$SMTP_PID" 2>/dev/null; then
    kill "$SMTP_PID" 2>/dev/null || true
    wait "$SMTP_PID" 2>/dev/null || true
  fi
  SMTP_PID=""

  if [ -n "$SMTP_LOG" ] && [ -f "$SMTP_LOG" ]; then
    rm -f "$SMTP_LOG"
  fi
  SMTP_LOG=""

  if [ -n "$SMTP_DIR" ] && [ -d "$SMTP_DIR" ]; then
    rm -rf "$SMTP_DIR"
  fi
  SMTP_DIR=""

  if [ -n "$FAKE_CTP_PID" ] && kill -0 "$FAKE_CTP_PID" 2>/dev/null; then
    pkill -P "$FAKE_CTP_PID" 2>/dev/null || true
    kill "$FAKE_CTP_PID" 2>/dev/null || true
    wait "$FAKE_CTP_PID" 2>/dev/null || true
  fi
  FAKE_CTP_PID=""
  if [ -n "$FAKE_CTP_LOG" ] && [ -f "$FAKE_CTP_LOG" ]; then
    rm -f "$FAKE_CTP_LOG"
  fi
  FAKE_CTP_LOG=""

  if [ "$CREATED_MAILPIT" -eq 1 ] && [ -n "$CREATED_MAILPIT_CONTAINER" ]; then
    docker rm -f "$CREATED_MAILPIT_CONTAINER" >/dev/null 2>&1 || true
  fi
  CREATED_MAILPIT=0
  CREATED_MAILPIT_CONTAINER=""

  if [ "$CREATED_MINIO" -eq 1 ] && [ -n "$CREATED_MINIO_CONTAINER" ]; then
    docker rm -f "$CREATED_MINIO_CONTAINER" >/dev/null 2>&1 || true
  fi
  CREATED_MINIO=0
  CREATED_MINIO_CONTAINER=""

  if [ "$CREATED_REDIS" -eq 1 ] && [ -n "$CREATED_REDIS_CONTAINER" ]; then
    docker rm -f "$CREATED_REDIS_CONTAINER" >/dev/null 2>&1 || true
  fi
  CREATED_REDIS=0
  CREATED_REDIS_CONTAINER=""

  if [ "$CREATED_DB" -eq 1 ] && [ -n "$CREATED_DB_NAME" ] && [[ "$CREATED_DB_NAME" =~ ^anei_e2e_[a-z0-9_]+$ ]]; then
    BASE_PG_URL="$BASE_PG_URL" CREATED_DB_NAME="$CREATED_DB_NAME" node --input-type=module -e '
      import pg from "pg";
      const client = new pg.Client({ connectionString: process.env.BASE_PG_URL });
      await client.connect();
      try {
        await client.query(`DROP DATABASE IF EXISTS "${process.env.CREATED_DB_NAME}" WITH (FORCE)`);
      } finally {
        await client.end();
      }
    ' >/dev/null 2>&1 || true
  fi
  CREATED_DB=0
  CREATED_DB_NAME=""
}

cleanup_all() {
  cleanup_project_resources
  if [ "$OWNED_JSON_DIR" -eq 1 ] && [ -d "$JSON_OUT_DIR" ]; then
    rm -rf "$JSON_OUT_DIR"
  fi
}
trap cleanup_all EXIT

allocate_ports() {
  node --input-type=module -e '
    import net from "node:net";
    const allocate = () =>
      new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.unref();
        srv.on("error", reject);
        srv.listen(0, "127.0.0.1", () => {
          const addr = srv.address();
          if (!addr || typeof addr === "string" || addr.port === 3000) {
            srv.close(() => allocate().then(resolve, reject));
            return;
          }
          const port = addr.port;
          srv.close(() => resolve(port));
        });
      });
    const ports = [];
    while (ports.length < 7) {
      const p = await allocate();
      if (!ports.includes(p)) ports.push(p);
    }
    console.log(ports.join("\t"));
  '
}

OVERALL_STATUS=0

run_project() {
  local project="$1"
  local project_safe="${project//-/_}"
  local meta
  meta="$(node --input-type=module -e '
    import crypto from "node:crypto";
    const ts = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
    const rand = crypto.randomBytes(4).toString("hex");
    const runId = crypto.randomUUID();
    const authSecret = crypto.randomBytes(32).toString("hex");
    const cronSecret = crypto.randomBytes(24).toString("hex");
    console.log([ts, rand, runId, authSecret, cronSecret].join("\t"));
  ')"
  local ts rand run_id auth_secret cron_secret
  IFS=$'\t' read -r ts rand run_id auth_secret cron_secret <<<"$meta"

  local app_port smtp_port minio_port redis_port ctp_port mailpit_smtp_port mailpit_http_port
  IFS=$'\t' read -r app_port smtp_port minio_port redis_port ctp_port mailpit_smtp_port mailpit_http_port <<<"$(allocate_ports)"

  local target_db="anei_e2e_${project_safe}_${ts}_${rand}"
  local iso_db_url
  iso_db_url="$(BASE_PG_URL="$BASE_PG_URL" TARGET_DB="$target_db" node --input-type=module -e '
    const u = new URL(process.env.BASE_PG_URL);
    u.pathname = `/${process.env.TARGET_DB}`;
    console.log(u.toString());
  ')"

  echo "==> [${project}] Provisioning disposable DB=${target_db}, Redis=${redis_port}, MinIO=${minio_port}, SMTP=${smtp_port}, Mailpit=${mailpit_http_port}, ClicToPay=${ctp_port}, App=${app_port}"

  # Create database and record ownership ONLY after CREATE DATABASE succeeds.
  BASE_PG_URL="$BASE_PG_URL" TARGET_DB="$target_db" node --input-type=module -e '
    import pg from "pg";
    const db = process.env.TARGET_DB;
    if (!/^anei_e2e_[a-z0-9_]+$/.test(db)) throw new Error(`Invalid disposable DB name: ${db}`);
    const client = new pg.Client({ connectionString: process.env.BASE_PG_URL });
    await client.connect();
    try {
      await client.query(`CREATE DATABASE "${db}"`);
    } finally {
      await client.end();
    }
  '
  CREATED_DB_NAME="$target_db"
  CREATED_DB=1

  env -u TEST_DATABASE_URL -u REDIS_URL DATABASE_URL="$iso_db_url" npm run db:migrate >/dev/null

  ISO_DB_URL="$iso_db_url" CREATED_DB_NAME="$CREATED_DB_NAME" RUN_ID="$run_id" PROJECT="$project" node --input-type=module -e '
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
        [process.env.RUN_ID, process.env.CREATED_DB_NAME, process.env.PROJECT],
      );
    } finally {
      await client.end();
    }
  '

  # Start isolated Redis container and track ownership ONLY after creation succeeds.
  local redis_candidate="anei-e2e-redis-${project}-${ts}-${rand}"
  docker run -d --name "$redis_candidate" \
    -p "127.0.0.1:${redis_port}:6379" \
    "$REDIS_IMAGE" redis-server --save "" --appendonly no >/dev/null
  CREATED_REDIS_CONTAINER="$redis_candidate"
  CREATED_REDIS=1

  REDIS_URL="redis://127.0.0.1:${redis_port}" node --input-type=module -e '
    import { createClient } from "redis";
    let ok = false;
    for (let i = 0; i < 40; i++) {
      const client = createClient({ url: process.env.REDIS_URL, socket: { connectTimeout: 300, reconnectStrategy: false } });
      try {
        await client.connect();
        const pong = await client.ping();
        if (pong === "PONG") { ok = true; await client.quit(); break; }
      } catch {}
      try { await client.disconnect(); } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!ok) throw new Error("Isolated Redis container did not become ready.");
  '

  # Start isolated MinIO container and track ownership ONLY after creation succeeds.
  local minio_candidate="anei-e2e-minio-${project}-${ts}-${rand}"
  local minio_bucket="anei-e2e-${project}-${rand}"
  docker run -d --name "$minio_candidate" \
    -p "127.0.0.1:${minio_port}:9000" \
    --tmpfs /data:rw \
    -e MINIO_ROOT_USER=minioadmin \
    -e MINIO_ROOT_PASSWORD=minioadmin \
    -e MINIO_API_CORS_ALLOW_ORIGIN="*" \
    "$MINIO_IMAGE" server /data >/dev/null
  CREATED_MINIO_CONTAINER="$minio_candidate"
  CREATED_MINIO=1

  local minio_ready=0
  for _ in $(seq 1 40); do
    if curl -fsS "http://127.0.0.1:${minio_port}/minio/health/live" >/dev/null 2>&1; then
      minio_ready=1
      break
    fi
    sleep 0.25
  done
  if [ "$minio_ready" -ne 1 ]; then
    echo "Isolated MinIO container did not become ready on port ${minio_port}." >&2
    return 1
  fi

  MINIO_PORT="$minio_port" MINIO_BUCKET="$minio_bucket" node --input-type=module -e '
    import { S3Client, CreateBucketCommand } from "@aws-sdk/client-s3";
    const s3 = new S3Client({
      region: "us-east-1",
      endpoint: `http://127.0.0.1:${process.env.MINIO_PORT}`,
      forcePathStyle: true,
      credentials: { accessKeyId: "minioadmin", secretAccessKey: "minioadmin" },
    });
    await s3.send(new CreateBucketCommand({ Bucket: process.env.MINIO_BUCKET }));
  '

  # Isolated Mailpit: journeys and booking specs read real app emails from its API.
  local mailpit_candidate="anei-e2e-mailpit-${project}-${ts}-${rand}"
  docker run -d --name "$mailpit_candidate" \
    -p "127.0.0.1:${mailpit_smtp_port}:1025" \
    -p "127.0.0.1:${mailpit_http_port}:8025" \
    "$MAILPIT_IMAGE" >/dev/null
  CREATED_MAILPIT_CONTAINER="$mailpit_candidate"
  CREATED_MAILPIT=1
  local mailpit_ready=0
  for _ in $(seq 1 40); do
    if curl -fsS "http://127.0.0.1:${mailpit_http_port}/api/v1/messages?limit=1" >/dev/null 2>&1; then
      mailpit_ready=1
      break
    fi
    sleep 0.25
  done
  if [ "$mailpit_ready" -ne 1 ]; then
    echo "Isolated Mailpit container did not become ready on port ${mailpit_http_port}." >&2
    return 1
  fi

  # Seed after Mailpit is ready so any seed-triggered notifications use isolated Mailpit instead of external SMTP.
  env -u TEST_DATABASE_URL -u REDIS_URL \
    DATABASE_URL="$iso_db_url" \
    SMTP_HOST="127.0.0.1" \
    SMTP_PORT="$mailpit_smtp_port" \
    SMTP_SECURE="false" \
    SMTP_USER="" \
    SMTP_PASS="" \
    SMTP_FROM="ANEI <no-reply@anei.local>" \
    npm run db:seed >/dev/null

  # Fake ClicToPay gateway (local only): specialist bookings require ClicToPay.
  FAKE_CTP_LOG="/tmp/anei-e2e-clictopay-${project}-${rand}.log"
  FAKE_CLICTOPAY_PORT="$ctp_port" npx tsx scripts/fake-clictopay.ts >"$FAKE_CTP_LOG" 2>&1 &
  FAKE_CTP_PID=$!
  local ctp_ready=0
  for _ in $(seq 1 60); do
    if grep -q "Fake ClicToPay server listening" "$FAKE_CTP_LOG" 2>/dev/null; then
      ctp_ready=1
      break
    fi
    if ! kill -0 "$FAKE_CTP_PID" 2>/dev/null; then
      break
    fi
    sleep 0.25
  done
  if [ "$ctp_ready" -ne 1 ]; then
    echo "Fake ClicToPay failed to start on port ${ctp_port}:" >&2
    cat "$FAKE_CTP_LOG" >&2 || true
    return 1
  fi

  SMTP_DIR="$(mktemp -d /tmp/anei-e2e-smtp.XXXXXX)"
  SMTP_LOG="/tmp/anei-e2e-smtp-${project}-${rand}.log"
  node tests/e2e/fixtures/contact-smtp.mjs "$SMTP_DIR" "$smtp_port" "$mailpit_smtp_port" >"$SMTP_LOG" 2>&1 &
  SMTP_PID=$!
  local smtp_ready=0
  for _ in $(seq 1 30); do
    if grep -q "Local capture SMTP ready" "$SMTP_LOG" 2>/dev/null; then
      smtp_ready=1
      break
    fi
    if ! kill -0 "$SMTP_PID" 2>/dev/null; then
      break
    fi
    sleep 0.1
  done
  if [ "$smtp_ready" -ne 1 ]; then
    echo "Local capture SMTP failed to start on port ${smtp_port}:" >&2
    cat "$SMTP_LOG" >&2 || true
    return 1
  fi

  SERVER_LOG="/tmp/anei-e2e-server-${project}-${rand}.log"
  env -u TEST_DATABASE_URL -u PHASE05_ADMIN_DATABASE_URL \
    PORT="$app_port" \
    DATABASE_URL="$iso_db_url" \
    REDIS_URL="redis://127.0.0.1:${redis_port}" \
    BETTER_AUTH_SECRET="$auth_secret" \
    CRON_SECRET="$cron_secret" \
    SMTP_HOST="127.0.0.1" \
    SMTP_PORT="$smtp_port" \
    SMTP_SECURE="false" \
    SMTP_USER="" \
    SMTP_PASS="" \
    SMTP_FROM="ANEI <no-reply@anei.local>" \
    CONTACT_EMAIL="support@example.test" \
    CONTACT_ADDRESS="12 Rue de la Pedagogie, Tunis" \
    AUTH_REQUIRE_EMAIL_VERIFICATION="false" \
    ENABLE_ADMIN_MFA="false" \
    ENABLE_GOOGLE_AUTH="false" \
    ENABLE_CLICTOPAY="true" \
    CLICTOPAY_USERNAME="fake-merchant" \
    CLICTOPAY_PASSWORD="fake-merchant-pass" \
    CLICTOPAY_BASE_URL="http://127.0.0.1:${ctp_port}/payment/rest" \
    CLICTOPAY_RETURN_BASE_URL="http://localhost:${app_port}" \
    ENABLE_AI="false" \
    ENABLE_WHATSAPP="false" \
    ENABLE_MCP="false" \
    PAYMENT_ALLOW_MOCK="true" \
    PAYMENT_DEFAULT_PROVIDER="clictopay" \
    STORAGE_PROVIDER="s3-compatible" \
    STORAGE_ENDPOINT="http://127.0.0.1:${minio_port}" \
    STORAGE_REGION="us-east-1" \
    STORAGE_BUCKET="$minio_bucket" \
    STORAGE_FORCE_PATH_STYLE="true" \
    STORAGE_ACCESS_KEY_ID="minioadmin" \
    STORAGE_SECRET_ACCESS_KEY="minioadmin" \
    npm run start:local >"$SERVER_LOG" 2>&1 &
  SERVER_PID=$!

  local server_ready=0
  for _ in $(seq 1 60); do
    if curl -fsS "http://127.0.0.1:${app_port}/api/health" >/dev/null 2>&1; then
      server_ready=1
      break
    fi
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then
      echo "Server failed to start for ${project}:" >&2
      cat "$SERVER_LOG" >&2 || true
      return 1
    fi
    sleep 0.5
  done
  if [ "$server_ready" -ne 1 ]; then
    echo "Server health check timed out for ${project}:" >&2
    cat "$SERVER_LOG" >&2 || true
    return 1
  fi

  # Optional sharding (CI matrix or local fast runs): E2E_SHARD="1/4", E2E_WORKERS="2".
  # Each shard gets its own output folder and JSON file so parallel shards never overwrite each other.
  local shard_tag=""
  if [ -n "${E2E_SHARD:-}" ]; then
    if ! [[ "$E2E_SHARD" =~ ^[1-9][0-9]*/[1-9][0-9]*$ ]]; then
      echo "Invalid E2E_SHARD: $E2E_SHARD (expected N/M)" >&2
      exit 1
    fi
    shard_tag="-s${E2E_SHARD/\//of}"
  fi
  if [ -n "${E2E_WORKERS:-}" ] && ! [[ "$E2E_WORKERS" =~ ^[1-9][0-9]*$ ]]; then
    echo "Invalid E2E_WORKERS: $E2E_WORKERS" >&2
    exit 1
  fi
  # Optional spec filter for scoped runs: E2E_SPECS="tests/e2e/a.spec.ts tests/e2e/b.spec.ts".
  local -a spec_args=()
  if [ -n "${E2E_SPECS:-}" ]; then
    read -r -a spec_args <<<"$E2E_SPECS"
    local spec
    for spec in "${spec_args[@]}"; do
      if ! [[ "$spec" =~ ^tests/e2e/[A-Za-z0-9._/-]+\.spec\.ts$ ]] || [[ "$spec" == *..* ]] || [ ! -f "$spec" ]; then
        echo "Invalid E2E_SPECS entry: $spec (expected an existing tests/e2e/**/*.spec.ts path)" >&2
        exit 1
      fi
    done
  fi
  local json_out="${JSON_OUT_DIR}/${project}${shard_tag}.json"
  local reporter="${PLAYWRIGHT_REPORTER:-list,json}"
  if [ -n "${CI:-}" ] && [ -z "${PLAYWRIGHT_REPORTER:-}" ]; then
    reporter="list,json,html"
  fi

  local pw_status=0
  env -u DATABASE_URL -u PHASE05_ADMIN_DATABASE_URL \
    PLAYWRIGHT_SKIP_WEBSERVER="1" \
    PLAYWRIGHT_HTML_OPEN="never" \
    PLAYWRIGHT_BASE_URL="http://localhost:${app_port}" \
    TEST_DATABASE_URL="$iso_db_url" \
    ANEI_E2E_DB_NAME="$CREATED_DB_NAME" \
    ANEI_E2E_RUN_ID="$run_id" \
    ANEI_SPECIALIST_TEST_DATABASE_URL="$iso_db_url" \
    REDIS_URL="redis://127.0.0.1:${redis_port}" \
    CONTACT_TEST_SMTP_CAPTURE_DIR="$SMTP_DIR" \
    STORAGE_PROVIDER="s3-compatible" \
    STORAGE_ENDPOINT="http://127.0.0.1:${minio_port}" \
    STORAGE_REGION="us-east-1" \
    STORAGE_BUCKET="$minio_bucket" \
    STORAGE_FORCE_PATH_STYLE="true" \
    STORAGE_ACCESS_KEY_ID="minioadmin" \
    STORAGE_SECRET_ACCESS_KEY="minioadmin" \
    PLAYWRIGHT_JSON_OUTPUT_NAME="$json_out" \
    ANEI_E2E_ENABLE_CLICTOPAY="true" \
    ANEI_MAILPIT_URL="http://127.0.0.1:${mailpit_http_port}" \
    MAILPIT_URL="http://127.0.0.1:${mailpit_http_port}" \
    npx playwright test "${spec_args[@]}" --project="$project" --reporter="$reporter" \
      ${E2E_WORKERS:+--workers="$E2E_WORKERS"} \
      ${E2E_SHARD:+--shard="$E2E_SHARD"} \
      --output="test-results/${project}${shard_tag}" || pw_status=$?

  if [ "$pw_status" -ne 0 ]; then
    echo "=== [${project}] Server/SMTP error summary (pw_status=${pw_status}) ===" >&2
    if [ -n "${SMTP_LOG:-}" ] && [ -f "$SMTP_LOG" ]; then
      grep -iE "error|failed|Relay failed" "$SMTP_LOG" | tail -n 30 >&2 || true
    fi
    if [ -n "${SERVER_LOG:-}" ] && [ -f "$SERVER_LOG" ]; then
      grep -iE "error|failed|Relay failed" "$SERVER_LOG" | tail -n 40 >&2 || true
    fi
  fi

  cleanup_project_resources
  if [ "$pw_status" -ne 0 ]; then
    OVERALL_STATUS=1
  fi
}

# Call run_project directly (never inside `if !` or `||`) so `set -euo pipefail`
# stays active throughout every provisioning step and immediately aborts on failure.
for project in "${PROJECTS[@]}"; do
  run_project "$project"
done

JSON_OUT_DIR="$JSON_OUT_DIR" node --input-type=module -e '
  import fs from "node:fs";
  import path from "node:path";
  const dir = process.env.JSON_OUT_DIR;
  console.log("=== FULL E2E SUMMARY ===");
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    const project = file.replace(/\.json$/, "");
    const data = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
    const s = data.stats ?? {};
    let totalSpecs = 0;
    let didNotRun = 0;
    const failed = [];
    const walk = (suites) => {
      for (const suite of suites || []) {
        for (const spec of suite.specs || []) {
          for (const test of spec.tests || []) {
            totalSpecs += 1;
            const results = test.results || [];
            if (results.length === 0) {
              didNotRun += 1;
            }
            if (test.status !== "expected" && test.status !== "skipped") {
              failed.push(`${spec.file}:${spec.line} ${spec.title} [${test.status}]`);
            }
          }
        }
        walk(suite.suites);
      }
    };
    walk(data.suites);
    console.log(
      `${project}: passed=${s.expected ?? 0} failed=${s.unexpected ?? 0} skipped=${s.skipped ?? 0} flaky=${s.flaky ?? 0} didNotRun=${didNotRun} total=${totalSpecs} durationMs=${Math.round(s.duration ?? 0)}`,
    );
    for (const item of failed) {
      console.log(`  FAIL ${item}`);
    }
  }
'

exit "$OVERALL_STATUS"
