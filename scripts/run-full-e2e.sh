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

MINIO_IMAGE="${ANEI_E2E_MINIO_IMAGE:-minio/minio:RELEASE.2025-09-07T16-13-09Z}"
REDIS_IMAGE="${ANEI_E2E_REDIS_IMAGE:-redis:8-alpine}"
JSON_OUT_DIR="${ANEI_E2E_JSON_DIR:-$(mktemp -d /tmp/anei-e2e-results.XXXXXX)}"
OWNED_JSON_DIR=0
if [ -z "${ANEI_E2E_JSON_DIR:-}" ]; then
  OWNED_JSON_DIR=1
else
  mkdir -p "$JSON_OUT_DIR"
fi

SERVER_PID=""
SMTP_PID=""
SMTP_DIR=""
CURRENT_DB=""
MINIO_CONTAINER=""
REDIS_CONTAINER=""

cleanup_project_resources() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    pkill -P "$SERVER_PID" 2>/dev/null || true
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  SERVER_PID=""

  if [ -n "$SMTP_PID" ] && kill -0 "$SMTP_PID" 2>/dev/null; then
    kill "$SMTP_PID" 2>/dev/null || true
    wait "$SMTP_PID" 2>/dev/null || true
  fi
  SMTP_PID=""

  if [ -n "$SMTP_DIR" ] && [ -d "$SMTP_DIR" ]; then
    rm -rf "$SMTP_DIR"
  fi
  SMTP_DIR=""

  if [ -n "$MINIO_CONTAINER" ]; then
    docker rm -f "$MINIO_CONTAINER" >/dev/null 2>&1 || true
  fi
  MINIO_CONTAINER=""

  if [ -n "$REDIS_CONTAINER" ]; then
    docker rm -f "$REDIS_CONTAINER" >/dev/null 2>&1 || true
  fi
  REDIS_CONTAINER=""

  if [ -n "$CURRENT_DB" ] && [[ "$CURRENT_DB" =~ ^anei_e2e_[a-z0-9_]+$ ]]; then
    BASE_PG_URL="$BASE_PG_URL" CURRENT_DB="$CURRENT_DB" node --input-type=module -e '
      import pg from "pg";
      const client = new pg.Client({ connectionString: process.env.BASE_PG_URL });
      await client.connect();
      try {
        await client.query(`DROP DATABASE IF EXISTS "${process.env.CURRENT_DB}" WITH (FORCE)`);
      } finally {
        await client.end();
      }
    ' >/dev/null 2>&1 || true
  fi
  CURRENT_DB=""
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
    while (ports.length < 4) {
      const p = await allocate();
      if (!ports.includes(p)) ports.push(p);
    }
    console.log(ports.join("\t"));
  '
}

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

  local app_port smtp_port minio_port redis_port
  IFS=$'\t' read -r app_port smtp_port minio_port redis_port <<<"$(allocate_ports)"

  CURRENT_DB="anei_e2e_${project_safe}_${ts}_${rand}"
  local iso_db_url
  iso_db_url="$(BASE_PG_URL="$BASE_PG_URL" CURRENT_DB="$CURRENT_DB" node --input-type=module -e '
    const u = new URL(process.env.BASE_PG_URL);
    u.pathname = `/${process.env.CURRENT_DB}`;
    console.log(u.toString());
  ')"

  echo "==> [${project}] Provisioning disposable DB=${CURRENT_DB}, Redis=${redis_port}, MinIO=${minio_port}, SMTP=${smtp_port}, App=${app_port}"

  BASE_PG_URL="$BASE_PG_URL" CURRENT_DB="$CURRENT_DB" node --input-type=module -e '
    import pg from "pg";
    const db = process.env.CURRENT_DB;
    if (!/^anei_e2e_[a-z0-9_]+$/.test(db)) throw new Error(`Invalid disposable DB name: ${db}`);
    const client = new pg.Client({ connectionString: process.env.BASE_PG_URL });
    await client.connect();
    try {
      await client.query(`CREATE DATABASE "${db}"`);
    } finally {
      await client.end();
    }
  '

  env -u TEST_DATABASE_URL -u REDIS_URL DATABASE_URL="$iso_db_url" npm run db:migrate >/dev/null
  env -u TEST_DATABASE_URL -u REDIS_URL DATABASE_URL="$iso_db_url" npm run db:seed >/dev/null

  ISO_DB_URL="$iso_db_url" CURRENT_DB="$CURRENT_DB" RUN_ID="$run_id" PROJECT="$project" node --input-type=module -e '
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
        [process.env.RUN_ID, process.env.CURRENT_DB, process.env.PROJECT],
      );
    } finally {
      await client.end();
    }
  '

  REDIS_CONTAINER="anei-e2e-redis-${project}-${rand}"
  docker rm -f "$REDIS_CONTAINER" >/dev/null 2>&1 || true
  docker run -d --name "$REDIS_CONTAINER" \
    -p "127.0.0.1:${redis_port}:6379" \
    "$REDIS_IMAGE" redis-server --save "" --appendonly no >/dev/null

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

  MINIO_CONTAINER="anei-e2e-minio-${project}-${rand}"
  local minio_bucket="anei-e2e-${project}-${rand}"
  docker rm -f "$MINIO_CONTAINER" >/dev/null 2>&1 || true
  docker run -d --name "$MINIO_CONTAINER" \
    -p "127.0.0.1:${minio_port}:9000" \
    --tmpfs /data:rw \
    -e MINIO_ROOT_USER=minioadmin \
    -e MINIO_ROOT_PASSWORD=minioadmin \
    "$MINIO_IMAGE" server /data >/dev/null

  for _ in $(seq 1 40); do
    if curl -fsS "http://127.0.0.1:${minio_port}/minio/health/live" >/dev/null 2>&1; then
      break
    fi
    sleep 0.25
  done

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

  SMTP_DIR="$(mktemp -d /tmp/anei-e2e-smtp.XXXXXX)"
  local smtp_log="/tmp/anei-e2e-smtp-${project}-${rand}.log"
  node tests/e2e/fixtures/contact-smtp.mjs "$SMTP_DIR" "$smtp_port" >"$smtp_log" 2>&1 &
  SMTP_PID=$!
  for _ in $(seq 1 30); do
    if grep -q "Local capture SMTP ready" "$smtp_log" 2>/dev/null; then
      break
    fi
    sleep 0.1
  done

  local server_log="/tmp/anei-e2e-server-${project}-${rand}.log"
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
    ENABLE_FLOUCI="false" \
    ENABLE_AI="false" \
    ENABLE_WHATSAPP="false" \
    ENABLE_MCP="false" \
    PAYMENT_ALLOW_MOCK="true" \
    PAYMENT_DEFAULT_PROVIDER="mock" \
    STORAGE_PROVIDER="s3-compatible" \
    STORAGE_ENDPOINT="http://127.0.0.1:${minio_port}" \
    STORAGE_REGION="us-east-1" \
    STORAGE_BUCKET="$minio_bucket" \
    STORAGE_FORCE_PATH_STYLE="true" \
    STORAGE_ACCESS_KEY_ID="minioadmin" \
    STORAGE_SECRET_ACCESS_KEY="minioadmin" \
    npm run start:local >"$server_log" 2>&1 &
  SERVER_PID=$!

  for _ in $(seq 1 60); do
    if curl -fsS "http://127.0.0.1:${app_port}/api/health" >/dev/null 2>&1; then
      break
    fi
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then
      echo "Server failed to start for ${project}:" >&2
      cat "$server_log" >&2
      rm -f "$server_log" "$smtp_log"
      return 1
    fi
    sleep 0.5
  done

  if ! curl -fsS "http://127.0.0.1:${app_port}/api/health" >/dev/null 2>&1; then
    echo "Server health check timed out for ${project}:" >&2
    cat "$server_log" >&2
    rm -f "$server_log" "$smtp_log"
    return 1
  fi

  local json_out="${JSON_OUT_DIR}/${project}.json"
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
    ANEI_E2E_DB_NAME="$CURRENT_DB" \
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
    npx playwright test --project="$project" --reporter="$reporter" || pw_status=$?

  rm -f "$server_log" "$smtp_log"
  cleanup_project_resources
  return "$pw_status"
}

OVERALL_STATUS=0
for project in "${PROJECTS[@]}"; do
  if ! run_project "$project"; then
    OVERALL_STATUS=1
  fi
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
