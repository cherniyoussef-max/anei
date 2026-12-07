#!/usr/bin/env bash
set -euo pipefail

# Local PostgreSQL backup & isolated restore drill verifier.
# Never modifies the source database; restores into an ephemeral loopback DB
# and drops both the temporary dump and restored DB cleanly on exit.

SOURCE_URL="${1:-${TEST_DATABASE_URL:-${DATABASE_URL:-}}}"
if [ -z "$SOURCE_URL" ]; then
  echo "Usage: $0 <postgresql-source-url> (or set TEST_DATABASE_URL / DATABASE_URL)" >&2
  exit 1
fi

META="$(SOURCE_URL="$SOURCE_URL" node --input-type=module -e '
  import crypto from "node:crypto";
  import pg from "pg";
  const src = new URL(process.env.SOURCE_URL);
  const loopback = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
  if (!loopback.has(src.hostname)) {
    throw new Error(`Refusing restore drill against non-loopback host: ${src.hostname}`);
  }
  const sourceDb = src.pathname.replace(/^\//, "");
  if (!sourceDb) throw new Error("Source URL must specify a database name");
  const ts = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const rand = crypto.randomBytes(4).toString("hex");
  const targetDb = `anei_restore_drill_${ts}_${rand}`;

  const maint = new URL(src.toString());
  maint.pathname = "/postgres";

  const target = new URL(src.toString());
  target.pathname = `/${targetDb}`;

  const client = new pg.Client({ connectionString: src.toString() });
  await client.connect();
  let major = "";
  try {
    const res = await client.query("SHOW server_version_num");
    major = String(Math.floor(Number(res.rows[0].server_version_num) / 10000));
  } finally {
    await client.end();
  }

  console.log([src.toString(), maint.toString(), target.toString(), sourceDb, targetDb, major].join("\t"));
')"

IFS=$'\t' read -r SRC_URL MAINT_URL TARGET_URL SOURCE_DB TARGET_DB SERVER_MAJOR <<<"$META"
DUMP_FILE="/tmp/${TARGET_DB}.dump"
PG_DOCKER_CONTAINER="${PG_DOCKER_CONTAINER:-anei-postgres}"

USE_DOCKER=0
LOCAL_MAJOR="$(pg_dump --version 2>/dev/null | sed -n 's/.* \([0-9][0-9]*\)\..*/\1/p' || true)"
if [ -z "$LOCAL_MAJOR" ] || [ "$LOCAL_MAJOR" -lt "$SERVER_MAJOR" ]; then
  if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx "$PG_DOCKER_CONTAINER"; then
    USE_DOCKER=1
  else
    echo "pg_dump >= ${SERVER_MAJOR} required (found local '${LOCAL_MAJOR:-none}' and container '${PG_DOCKER_CONTAINER}' not running)" >&2
    exit 1
  fi
fi

run_pg_dump() {
  if [ "$USE_DOCKER" -eq 1 ]; then
    docker exec -i "$PG_DOCKER_CONTAINER" pg_dump --format=custom --no-owner --no-acl "$SRC_URL" > "$DUMP_FILE"
  else
    pg_dump --format=custom --no-owner --no-acl --file="$DUMP_FILE" "$SRC_URL"
  fi
}

run_pg_restore() {
  if [ "$USE_DOCKER" -eq 1 ]; then
    docker exec -i "$PG_DOCKER_CONTAINER" pg_restore --no-owner --no-acl --dbname="$TARGET_URL" < "$DUMP_FILE"
  else
    pg_restore --no-owner --no-acl --dbname="$TARGET_URL" "$DUMP_FILE"
  fi
}

run_psql() {
  local url="$1"
  local sql="$2"
  if [ "$USE_DOCKER" -eq 1 ]; then
    docker exec -i "$PG_DOCKER_CONTAINER" psql "$url" -v ON_ERROR_STOP=1 -c "$sql"
  else
    psql "$url" -v ON_ERROR_STOP=1 -c "$sql"
  fi
}

cleanup() {
  rm -f "$DUMP_FILE" "/tmp/${TARGET_DB}.restore.stderr"
  run_psql "$MAINT_URL" "DROP DATABASE IF EXISTS \"${TARGET_DB}\" WITH (FORCE);" >/dev/null 2>&1 || true
}
trap cleanup EXIT

START_MS=$(node -e 'console.log(Date.now())')
run_pg_dump
DUMP_BYTES=$(wc -c < "$DUMP_FILE" | tr -d ' ')

run_psql "$MAINT_URL" "CREATE DATABASE \"${TARGET_DB}\";" >/dev/null
run_psql "$TARGET_URL" "CREATE EXTENSION IF NOT EXISTS vector;" >/dev/null

# pg_restore may emit harmless extension ownership/exists notices when vector was already created.
run_pg_restore 2>"/tmp/${TARGET_DB}.restore.stderr" || true
if grep -E -v "(already exists|ERROR:  must be owner of extension vector)" "/tmp/${TARGET_DB}.restore.stderr" | grep -q "ERROR:"; then
  cat "/tmp/${TARGET_DB}.restore.stderr" >&2
  exit 1
fi

PARITY="$(SRC_URL="$SRC_URL" TARGET_URL="$TARGET_URL" node --input-type=module -e '
  import pg from "pg";
  const tables = [
    "user",
    "courses",
    "lessons",
    "enrollments",
    "lesson_progress",
    "knowledge_document",
  ];
  const src = new pg.Client({ connectionString: process.env.SRC_URL });
  const dst = new pg.Client({ connectionString: process.env.TARGET_URL });
  await src.connect();
  await dst.connect();
  try {
    const srcMig = await src.query(`SELECT to_regclass(\x27public."_anei_schema_migrations"\x27) AS rel`);
    if (srcMig.rows[0]?.rel) {
      tables.unshift("_anei_schema_migrations");
    }
    const report = [];
    for (const table of tables) {
      const q = `SELECT count(*)::int AS cnt FROM "${table}"`;
      const [sRes, dRes] = await Promise.all([src.query(q), dst.query(q)]);
      const sCnt = sRes.rows[0]?.cnt ?? -1;
      const dCnt = dRes.rows[0]?.cnt ?? -1;
      if (sCnt !== dCnt) {
        throw new Error(`Row count parity mismatch on ${table}: source=${sCnt} target=${dCnt}`);
      }
      report.push(`${table}=${dCnt}`);
    }
    console.log(report.join(" "));
  } finally {
    await src.end();
    await dst.end();
  }
')"

END_MS=$(node -e 'console.log(Date.now())')
RTO_MS=$((END_MS - START_MS))

echo "Backup & restore drill passed: source=${SOURCE_DB} target=${TARGET_DB} dumpBytes=${DUMP_BYTES} rtoMs=${RTO_MS} mode=$([ "$USE_DOCKER" -eq 1 ] && echo docker || echo local) parity=[${PARITY}]"
