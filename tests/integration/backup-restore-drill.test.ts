import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { Client } from "pg";

const rawBaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

function isLoopback(urlStr: string) {
  try {
    const u = new URL(urlStr);
    return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

async function resolveBinary(name: string): Promise<string | null> {
  const res = spawnSync("which", [name], { encoding: "utf8" });
  if (res.status !== 0) return null;
  const resolved = res.stdout.trim().split(/\r?\n/)[0];
  return resolved || null;
}

async function seedDrillSourceSchema(client: Client) {
  await client.query(`CREATE EXTENSION IF NOT EXISTS vector;`);
  await client.query(`
    CREATE TABLE "user" (
      "id" text PRIMARY KEY,
      "name" text NOT NULL,
      "email" text NOT NULL UNIQUE
    );
    CREATE TABLE "courses" (
      "id" uuid PRIMARY KEY,
      "slug" text NOT NULL UNIQUE,
      "title_fr" text NOT NULL
    );
    CREATE TABLE "lessons" (
      "id" uuid PRIMARY KEY,
      "course_id" uuid NOT NULL REFERENCES "courses"("id") ON DELETE CASCADE,
      "duration_seconds" integer NOT NULL
    );
    CREATE TABLE "enrollments" (
      "id" uuid PRIMARY KEY,
      "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
      "course_id" uuid NOT NULL REFERENCES "courses"("id") ON DELETE CASCADE
    );
    CREATE TABLE "lesson_progress" (
      "id" uuid PRIMARY KEY,
      "enrollment_id" uuid NOT NULL REFERENCES "enrollments"("id") ON DELETE CASCADE,
      "lesson_id" uuid NOT NULL REFERENCES "lessons"("id") ON DELETE CASCADE,
      "resume_seconds" integer NOT NULL DEFAULT 0,
      "watched_budget_ms" integer NOT NULL DEFAULT 0,
      "completed" boolean NOT NULL DEFAULT false,
      CONSTRAINT "lesson_progress_resume_nonnegative" CHECK ("resume_seconds" >= 0),
      CONSTRAINT "lesson_progress_budget_nonnegative" CHECK ("watched_budget_ms" >= 0)
    );
    CREATE TABLE "lesson_progress_events" (
      "id" uuid PRIMARY KEY,
      "enrollment_id" uuid NOT NULL REFERENCES "enrollments"("id") ON DELETE CASCADE,
      "lesson_id" uuid NOT NULL REFERENCES "lessons"("id") ON DELETE CASCADE,
      "event_id" text NOT NULL
    );
    CREATE UNIQUE INDEX "lesson_progress_events_unique" ON "lesson_progress_events" ("enrollment_id", "lesson_id", "event_id");
    CREATE INDEX "lesson_progress_events_lookup_idx" ON "lesson_progress_events" ("enrollment_id", "lesson_id");

    CREATE TABLE "parent_student_link" (
      "id" uuid PRIMARY KEY,
      "status" text NOT NULL,
      "verification_status" text NOT NULL,
      "verified_at" timestamptz,
      CONSTRAINT "parent_student_link_active_verification_check"
        CHECK ("status" <> 'ACTIVE' OR "verification_status" IN ('VERIFIED', 'LEGACY_UNREVIEWED')),
      CONSTRAINT "parent_student_link_verified_timestamp_check"
        CHECK ("verification_status" <> 'VERIFIED' OR "verified_at" IS NOT NULL)
    );

    CREATE TABLE "appointment" (
      "id" uuid PRIMARY KEY,
      "student_user_id" text NOT NULL REFERENCES "user"("id"),
      CONSTRAINT "appointment_student_ownership_check" CHECK (length("student_user_id") > 0)
    );
    CREATE INDEX "appointment_student_idx" ON "appointment" ("student_user_id");

    CREATE TABLE "knowledge_document" (
      "id" uuid PRIMARY KEY,
      "title" text NOT NULL,
      "status" text NOT NULL,
      CONSTRAINT "knowledge_document_status_check" CHECK ("status" IN ('PENDING', 'INDEXED', 'FAILED', 'ARCHIVED'))
    );
    CREATE TABLE "knowledge_chunk" (
      "id" uuid PRIMARY KEY,
      "document_id" uuid NOT NULL REFERENCES "knowledge_document"("id") ON DELETE CASCADE,
      "embedding" vector(1536) NOT NULL
    );
    CREATE INDEX "knowledge_chunk_embedding_idx" ON "knowledge_chunk" USING hnsw ("embedding" vector_cosine_ops);
  `);

  const userId = crypto.randomUUID();
  const courseId = crypto.randomUUID();
  const lessonId = crypto.randomUUID();
  const enrollmentId = crypto.randomUUID();
  const docId = crypto.randomUUID();
  const vectorLiteral = `[${Array.from({ length: 1536 }, (_, i) => (i === 0 ? "1" : "0")).join(",")}]`;

  await client.query(`INSERT INTO "user" ("id", "name", "email") VALUES ($1, 'Drill QA', $2)`, [
    userId,
    `drill-${userId.slice(0, 8)}@example.test`,
  ]);
  await client.query(`INSERT INTO "courses" ("id", "slug", "title_fr") VALUES ($1, $2, 'Cours Drill')`, [
    courseId,
    `drill-${courseId.slice(0, 8)}`,
  ]);
  await client.query(`INSERT INTO "lessons" ("id", "course_id", "duration_seconds") VALUES ($1, $2, 60)`, [
    lessonId,
    courseId,
  ]);
  await client.query(`INSERT INTO "enrollments" ("id", "user_id", "course_id") VALUES ($1, $2, $3)`, [
    enrollmentId,
    userId,
    courseId,
  ]);
  await client.query(
    `INSERT INTO "lesson_progress" ("id", "enrollment_id", "lesson_id", "resume_seconds", "watched_budget_ms", "completed")
     VALUES ($1, $2, $3, 45, 54000, true)`,
    [crypto.randomUUID(), enrollmentId, lessonId],
  );
  await client.query(
    `INSERT INTO "lesson_progress_events" ("id", "enrollment_id", "lesson_id", "event_id") VALUES ($1, $2, $3, 'evt-1')`,
    [crypto.randomUUID(), enrollmentId, lessonId],
  );
  await client.query(
    `INSERT INTO "parent_student_link" ("id", "status", "verification_status", "verified_at") VALUES ($1, 'ACTIVE', 'VERIFIED', now())`,
    [crypto.randomUUID()],
  );
  await client.query(`INSERT INTO "appointment" ("id", "student_user_id") VALUES ($1, $2)`, [
    crypto.randomUUID(),
    userId,
  ]);
  await client.query(`INSERT INTO "knowledge_document" ("id", "title", "status") VALUES ($1, 'Guide Drill', 'INDEXED')`, [
    docId,
  ]);
  await client.query(`INSERT INTO "knowledge_chunk" ("id", "document_id", "embedding") VALUES ($1, $2, $3::vector)`, [
    crypto.randomUUID(),
    docId,
    vectorLiteral,
  ]);
}

test(
  "backup restore drill fails nonzero when pg_restore fails after data load, cleans up only its own DB/dir, and passes full populated parity + constraints/indexes",
  { skip: !rawBaseUrl || !isLoopback(rawBaseUrl) },
  async () => {
    const suffix = crypto.randomBytes(4).toString("hex");
    const srcDb = `anei_drill_src_${suffix}`;
    const guardDb = `anei_drill_guard_${suffix}`;

    const maintUrl = new URL(rawBaseUrl!);
    maintUrl.pathname = "/postgres";
    const srcUrl = new URL(rawBaseUrl!);
    srcUrl.pathname = `/${srcDb}`;

    const maintClient = new Client({ connectionString: maintUrl.toString() });
    await maintClient.connect();

    const privateTmp = await mkdtemp(path.join(os.tmpdir(), `anei-drill-test-${suffix}-`));
    const binDir = path.join(privateTmp, "bin");
    const drillTmpDir = path.join(privateTmp, "drill-work");
    await chmod(privateTmp, 0o700);
    await mkdir(binDir, { recursive: true, mode: 0o700 });
    await mkdir(drillTmpDir, { recursive: true, mode: 0o700 });

    try {
      await maintClient.query(`CREATE DATABASE "${srcDb}"`);
      await maintClient.query(`CREATE DATABASE "${guardDb}"`);

      const srcClient = new Client({ connectionString: srcUrl.toString() });
      await srcClient.connect();
      try {
        await seedDrillSourceSchema(srcClient);
      } finally {
        await srcClient.end();
      }

      // 1. Regression: inject nonzero pg_restore exit AFTER real data restoration (so row counts match).
      const realDocker = await resolveBinary("docker");
      const realPgRestore = await resolveBinary("pg_restore");

      if (realDocker) {
        const dockerShim = path.join(binDir, "docker");
        await writeFile(
          dockerShim,
          `#!/usr/bin/env bash
set -euo pipefail
if [ "\${1:-}" = "exec" ] && printf ' %s ' "$@" | grep -q ' pg_restore ' && ! printf ' %s ' "$@" | grep -q ' --list '; then
  "${realDocker}" "$@"
  echo "pg_restore: error: simulated post-data failure after restoring table rows" >&2
  exit 1
fi
exec "${realDocker}" "$@"
`,
        );
        await chmod(dockerShim, 0o700);
      }
      if (realPgRestore) {
        const pgRestoreShim = path.join(binDir, "pg_restore");
        await writeFile(
          pgRestoreShim,
          `#!/usr/bin/env bash
set -euo pipefail
if printf ' %s ' "$@" | grep -q ' --list '; then
  exec "${realPgRestore}" "$@"
fi
"${realPgRestore}" "$@"
echo "pg_restore: error: simulated post-data failure after restoring table rows" >&2
exit 1
`,
        );
        await chmod(pgRestoreShim, 0o700);
      }

      const failRun = spawnSync("bash", ["scripts/db-backup-restore-drill.sh", srcUrl.toString()], {
        encoding: "utf8",
        env: {
          ...process.env,
          TMPDIR: drillTmpDir,
          PATH: `${binDir}:${process.env.PATH ?? ""}`,
        },
      });
      assert.notEqual(failRun.status, 0, "Drill must exit nonzero when pg_restore exits nonzero after restoring data");
      assert.match(failRun.stderr, /simulated post-data failure after restoring table rows/);
      assert.doesNotMatch(failRun.stdout, /Backup & restore drill passed/);

      // Unrelated sibling DB must still exist; drill temp dir must be empty.
      const guardExists = await maintClient.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [guardDb]);
      assert.equal(guardExists.rowCount, 1, "Cleanup must never touch unrelated existing databases");
      const leftoverFailWorkDirs = await readdir(drillTmpDir);
      assert.equal(leftoverFailWorkDirs.length, 0, "Failed drill run must clean up its private working directory");

      // 2. Successful populated restore: verify row counts, constraints, indexes, and cleanup.
      const okRun = spawnSync("bash", ["scripts/db-backup-restore-drill.sh", srcUrl.toString()], {
        encoding: "utf8",
        env: {
          ...process.env,
          TMPDIR: drillTmpDir,
        },
      });
      assert.equal(okRun.status, 0, `Populated drill failed: ${okRun.stderr}\n${okRun.stdout}`);
      assert.match(okRun.stdout, /Backup & restore drill passed:/);
      assert.match(okRun.stdout, /user=1 courses=1 lessons=1 enrollments=1 lesson_progress=1 knowledge_document=1/);
      assert.match(okRun.stdout, /verifiedConstraints=6/);
      assert.match(okRun.stdout, /verifiedIndexes=4/);

      const leftoverOkWorkDirs = await readdir(drillTmpDir);
      assert.equal(leftoverOkWorkDirs.length, 0, "Successful drill run must remove its private working directory");

      const guardStillExists = await maintClient.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [guardDb]);
      assert.equal(guardStillExists.rowCount, 1, "Successful drill run must keep unrelated databases intact");
    } finally {
      await rm(privateTmp, { recursive: true, force: true }).catch(() => {});
      await maintClient.query(`DROP DATABASE IF EXISTS "${srcDb}" WITH (FORCE)`).catch(() => {});
      await maintClient.query(`DROP DATABASE IF EXISTS "${guardDb}" WITH (FORCE)`).catch(() => {});
      await maintClient.end().catch(() => {});
    }
  },
);
