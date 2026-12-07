#!/usr/bin/env bash
set -euo pipefail

# Local PostgreSQL backup & isolated restore drill verifier.
# Never modifies the source database; resolves expected extensions cleanly,
# fails on any nonzero pg_restore exit, verifies row/constraint/index parity,
# and removes only the private per-run working directory and drill database.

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
PG_DOCKER_CONTAINER="${PG_DOCKER_CONTAINER:-anei-postgres}"

UMASK_OLD="$(umask)"
umask 077
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/anei-restore-drill.XXXXXX")"
umask "$UMASK_OLD"
chmod 700 "$WORK_DIR"

DUMP_FILE="${WORK_DIR}/backup.dump"
TOC_FULL="${WORK_DIR}/toc.full.list"
TOC_FILTERED="${WORK_DIR}/toc.filtered.list"
RESTORE_STDERR="${WORK_DIR}/pg_restore.stderr"
CREATED_TARGET_DB=0
CTR_WORK_DIR=""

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
  rm -rf "$WORK_DIR"
  if [ "$USE_DOCKER" -eq 1 ] && [ -n "$CTR_WORK_DIR" ]; then
    docker exec "$PG_DOCKER_CONTAINER" rm -rf "$CTR_WORK_DIR" >/dev/null 2>&1 || true
  fi
  if [ "$CREATED_TARGET_DB" -eq 1 ] && [[ "$TARGET_DB" =~ ^anei_restore_drill_[0-9]{14}_[0-9a-f]{8}$ ]]; then
    run_psql "$MAINT_URL" "DROP DATABASE IF EXISTS \"${TARGET_DB}\" WITH (FORCE);" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

run_pg_dump() {
  if [ "$USE_DOCKER" -eq 1 ]; then
    docker exec -i "$PG_DOCKER_CONTAINER" pg_dump --format=custom --no-owner --no-acl "$SRC_URL" > "$DUMP_FILE"
  else
    pg_dump --format=custom --no-owner --no-acl --file="$DUMP_FILE" "$SRC_URL"
  fi
}

run_pg_restore_list() {
  if [ "$USE_DOCKER" -eq 1 ]; then
    docker exec -i "$PG_DOCKER_CONTAINER" pg_restore --list < "$DUMP_FILE" > "$TOC_FULL"
  else
    pg_restore --list "$DUMP_FILE" > "$TOC_FULL"
  fi
}

run_pg_restore() {
  if [ "$USE_DOCKER" -eq 1 ]; then
    CTR_WORK_DIR="$(docker exec "$PG_DOCKER_CONTAINER" sh -c 'd=$(mktemp -d "${TMPDIR:-/tmp}/anei-drill-ctr.XXXXXX") && chmod 700 "$d" && printf "%s" "$d"')"
    docker exec -i "$PG_DOCKER_CONTAINER" sh -c 'cat > "$1/backup.dump"' _ "$CTR_WORK_DIR" < "$DUMP_FILE"
    docker exec -i "$PG_DOCKER_CONTAINER" sh -c 'cat > "$1/toc.filtered.list"' _ "$CTR_WORK_DIR" < "$TOC_FILTERED"
    docker exec "$PG_DOCKER_CONTAINER" pg_restore \
      --exit-on-error \
      --no-owner \
      --no-acl \
      --use-list="${CTR_WORK_DIR}/toc.filtered.list" \
      --dbname="$TARGET_URL" \
      "${CTR_WORK_DIR}/backup.dump"
  else
    pg_restore \
      --exit-on-error \
      --no-owner \
      --no-acl \
      --use-list="$TOC_FILTERED" \
      --dbname="$TARGET_URL" \
      "$DUMP_FILE"
  fi
}

START_MS=$(node -e 'console.log(Date.now())')
run_pg_dump
DUMP_BYTES=$(wc -c < "$DUMP_FILE" | tr -d ' ')
run_pg_restore_list

# Create a fresh restore DB and track ownership ONLY after creation succeeds.
run_psql "$MAINT_URL" "CREATE DATABASE \"${TARGET_DB}\";" >/dev/null
CREATED_TARGET_DB=1

# Resolve expected extensions against the target instance before restoring (never suppress pg_restore errors).
EXPECTED_EXTS="$(TARGET_URL="$TARGET_URL" TOC_FULL="$TOC_FULL" TOC_FILTERED="$TOC_FILTERED" node --input-type=module -e '
  import fs from "node:fs";
  import pg from "pg";

  const rawToc = fs.readFileSync(process.env.TOC_FULL, "utf8");
  const lines = rawToc.split(/\r?\n/);

  const extCreateRe = /^\d+;\s+\d+\s+\d+\s+EXTENSION\s+-\s+([^\s]+)\s*$/;
  const extCommentRe = /^\d+;\s+\d+\s+\d+\s+COMMENT\s+-\s+EXTENSION\s+([^\s]+)\s*$/;

  const expected = new Set();
  for (const line of lines) {
    const m = line.match(extCreateRe);
    if (m) expected.add(m[1]);
  }

  const client = new pg.Client({ connectionString: process.env.TARGET_URL });
  await client.connect();
  try {
    const installedRes = await client.query("SELECT extname FROM pg_extension");
    const availableRes = await client.query("SELECT name FROM pg_available_extensions");
    const installed = new Set(installedRes.rows.map((r) => r.extname));
    const available = new Set(availableRes.rows.map((r) => r.name));

    for (const ext of expected) {
      if (!installed.has(ext) && !available.has(ext)) {
        throw new Error(`Expected extension "${ext}" is neither installed nor available on restore target`);
      }
    }

    const filteredLines = lines.filter((line) => {
      const mCreate = line.match(extCreateRe);
      if (mCreate && installed.has(mCreate[1])) return false;
      const mComment = line.match(extCommentRe);
      if (mComment && installed.has(mComment[1])) return false;
      return true;
    });

    fs.writeFileSync(process.env.TOC_FILTERED, filteredLines.join("\n") + "\n", { mode: 0o600 });
    console.log(Array.from(expected).join(","));
  } finally {
    await client.end();
  }
')"

set +e
run_pg_restore > /dev/null 2> "$RESTORE_STDERR"
RESTORE_EXIT=$?
set -e
if [ "$RESTORE_EXIT" -ne 0 ]; then
  echo "pg_restore failed with exit code ${RESTORE_EXIT} (stderr retained in drill output):" >&2
  cat "$RESTORE_STDERR" >&2
  exit "$RESTORE_EXIT"
fi

PARITY="$(SRC_URL="$SRC_URL" TARGET_URL="$TARGET_URL" EXPECTED_EXTS="$EXPECTED_EXTS" node --input-type=module -e '
  import pg from "pg";
  const requiredTables = [
    "user",
    "courses",
    "lessons",
    "enrollments",
    "lesson_progress",
    "knowledge_document",
  ];
  const expectedConstraintsByTable = {
    parent_student_link: [
      "parent_student_link_active_verification_check",
      "parent_student_link_verified_timestamp_check",
    ],
    appointment: ["appointment_student_ownership_check"],
    lesson_progress: [
      "lesson_progress_budget_nonnegative",
      "lesson_progress_resume_nonnegative",
    ],
    knowledge_document: ["knowledge_document_status_check"],
  };
  const expectedIndexesByTable = {
    knowledge_chunk: ["knowledge_chunk_embedding_idx"],
    appointment: ["appointment_student_idx"],
    lesson_progress_events: [
      "lesson_progress_events_unique",
      "lesson_progress_events_lookup_idx",
    ],
  };

  const src = new pg.Client({ connectionString: process.env.SRC_URL });
  const dst = new pg.Client({ connectionString: process.env.TARGET_URL });
  await src.connect();
  await dst.connect();
  try {
    const expectedExts = (process.env.EXPECTED_EXTS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (expectedExts.length > 0) {
      const extRes = await dst.query("SELECT extname FROM pg_extension");
      const dstExts = new Set(extRes.rows.map((r) => r.extname));
      for (const ext of expectedExts) {
        if (!dstExts.has(ext)) {
          throw new Error(`Expected extension "${ext}" missing after pg_restore`);
        }
      }
    }

    const tables = [...requiredTables];
    const srcMig = await src.query(`SELECT to_regclass(\x27public."_anei_schema_migrations"\x27) AS rel`);
    if (srcMig.rows[0]?.rel) {
      tables.unshift("_anei_schema_migrations");
    }
    const rowReport = [];
    for (const table of tables) {
      const q = `SELECT count(*)::int AS cnt FROM "${table}"`;
      const [sRes, dRes] = await Promise.all([src.query(q), dst.query(q)]);
      const sCnt = sRes.rows[0]?.cnt ?? -1;
      const dCnt = dRes.rows[0]?.cnt ?? -1;
      if (sCnt !== dCnt) {
        throw new Error(`Row count parity mismatch on ${table}: source=${sCnt} target=${dCnt}`);
      }
      rowReport.push(`${table}=${dCnt}`);
    }

    const [srcConRes, dstConRes] = await Promise.all([
      src.query(
        `SELECT count(*)::int AS cnt FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = $1`,
        ["public"],
      ),
      dst.query(
        `SELECT count(*)::int AS cnt FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = $1`,
        ["public"],
      ),
    ]);
    const srcConCnt = srcConRes.rows[0]?.cnt ?? 0;
    const dstConCnt = dstConRes.rows[0]?.cnt ?? 0;
    if (srcConCnt !== dstConCnt) {
      throw new Error(`Constraint count parity mismatch: source=${srcConCnt} target=${dstConCnt}`);
    }

    const [srcIdxRes, dstIdxRes] = await Promise.all([
      src.query(`SELECT count(*)::int AS cnt FROM pg_indexes WHERE schemaname = $1`, ["public"]),
      dst.query(`SELECT count(*)::int AS cnt FROM pg_indexes WHERE schemaname = $1`, ["public"]),
    ]);
    const srcIdxCnt = srcIdxRes.rows[0]?.cnt ?? 0;
    const dstIdxCnt = dstIdxRes.rows[0]?.cnt ?? 0;
    if (srcIdxCnt !== dstIdxCnt) {
      throw new Error(`Index count parity mismatch: source=${srcIdxCnt} target=${dstIdxCnt}`);
    }

    const verifiedConstraints = [];
    for (const [table, names] of Object.entries(expectedConstraintsByTable)) {
      const exists = await src.query(`SELECT to_regclass($1) AS rel`, [`public."${table}"`]);
      if (!exists.rows[0]?.rel) continue;
      const res = await dst.query(
        `SELECT conname FROM pg_constraint c
         JOIN pg_class t ON t.oid = c.conrelid
         JOIN pg_namespace n ON n.oid = t.relnamespace
         WHERE n.nspname = $1 AND t.relname = $2`,
        ["public", table],
      );
      const found = new Set(res.rows.map((r) => r.conname));
      for (const name of names) {
        if (!found.has(name)) {
          throw new Error(`Missing restored constraint "${name}" on "${table}"`);
        }
        verifiedConstraints.push(name);
      }
    }

    const verifiedIndexes = [];
    for (const [table, names] of Object.entries(expectedIndexesByTable)) {
      const exists = await src.query(`SELECT to_regclass($1) AS rel`, [`public."${table}"`]);
      if (!exists.rows[0]?.rel) continue;
      const res = await dst.query(
        `SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND tablename = $2`,
        ["public", table],
      );
      const found = new Set(res.rows.map((r) => r.indexname));
      for (const name of names) {
        if (!found.has(name)) {
          throw new Error(`Missing restored index "${name}" on "${table}"`);
        }
        verifiedIndexes.push(name);
      }
    }

    console.log(
      `${rowReport.join(" ")} constraints=${dstConCnt} verifiedConstraints=${verifiedConstraints.length} indexes=${dstIdxCnt} verifiedIndexes=${verifiedIndexes.length}`,
    );
  } finally {
    await src.end();
    await dst.end();
  }
')"

END_MS=$(node -e 'console.log(Date.now())')
RTO_MS=$((END_MS - START_MS))

echo "Backup & restore drill passed: source=${SOURCE_DB} target=${TARGET_DB} workDir=${WORK_DIR} dumpBytes=${DUMP_BYTES} rtoMs=${RTO_MS} mode=$([ "$USE_DOCKER" -eq 1 ] && echo docker || echo local) parity=[${PARITY}]"
