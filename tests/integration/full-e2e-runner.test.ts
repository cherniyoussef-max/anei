import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { Client } from "pg";

const rawBaseUrl =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  (process.env.NODE_ENV !== "production" ? "postgresql://anei:anei@127.0.0.1:5432/postgres" : undefined);

function isLoopback(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

test(
  "full E2E runner requires standalone build, aborts nonzero when CREATE DATABASE fails with no migrate, seed, browser run, or database drop, and cleans up only its own DB when migrate fails",
  { skip: !rawBaseUrl || !isLoopback(rawBaseUrl) },
  async () => {
    const suffix = crypto.randomBytes(4).toString("hex");
    const restrictedRole = `anei_e2e_nocreatedb_${suffix}`;
    const restrictedPass = `NoCreateDb_${suffix}_Pass!`;
    const guardDb = `anei_e2e_guard_${suffix}`;

    const maintUrl = new URL(rawBaseUrl!);
    maintUrl.pathname = "/postgres";

    const restrictedUrl = new URL(maintUrl.toString());
    restrictedUrl.username = restrictedRole;
    restrictedUrl.password = restrictedPass;

    const maintClient = new Client({ connectionString: maintUrl.toString() });
    await maintClient.connect();

    const tempDir = await mkdtemp(path.join(os.tmpdir(), `anei-runner-reg-${suffix}-`));
    const binDir = path.join(tempDir, "bin");
    const emptyWorkspace = path.join(tempDir, "empty-workspace");
    const fixtureWorkspace = path.join(tempDir, "fixture-workspace");
    const cmdLog = path.join(tempDir, "commands.log");
    const sqlLog = path.join(tempDir, "sql.log");
    const pgSpyPath = path.join(tempDir, "pg-spy.cjs");
    const runnerScriptPath = path.resolve(process.cwd(), "scripts/run-full-e2e.sh");

    try {
      await chmod(tempDir, 0o700);
      await mkdir(binDir, { recursive: true, mode: 0o700 });
      await mkdir(emptyWorkspace, { recursive: true, mode: 0o700 });
      await mkdir(path.join(fixtureWorkspace, ".next", "standalone"), { recursive: true, mode: 0o700 });
      await writeFile(
        path.join(fixtureWorkspace, ".next", "standalone", "server.js"),
        "// Test-only standalone placeholder for clean-checkout runner regression\n",
      );
      await symlink(path.resolve(process.cwd(), "node_modules"), path.join(fixtureWorkspace, "node_modules"));

      await maintClient.query(`CREATE ROLE "${restrictedRole}" WITH LOGIN PASSWORD '${restrictedPass}' NOCREATEDB`);
      await maintClient.query(`CREATE DATABASE "${guardDb}"`);

      const resolvedPgPath = path.resolve(process.cwd(), "node_modules/pg");
      await writeFile(
        pgSpyPath,
        `const fs = require("node:fs");
const pg = require(${JSON.stringify(resolvedPgPath)});
const logFile = process.env.ANEI_RUNNER_SQL_LOG;
const origQuery = pg.Client.prototype.query;
pg.Client.prototype.query = function patchedQuery(config, ...rest) {
  const sql = typeof config === "string" ? config : config && typeof config.text === "string" ? config.text : "";
  if (logFile && sql) {
    fs.appendFileSync(logFile, sql.replace(/\\s+/g, " ").trim() + "\\n");
  }
  return origQuery.call(this, config, ...rest);
};
`,
      );

      for (const tool of ["npm", "npx", "docker"]) {
        const shimPath = path.join(binDir, tool);
        await writeFile(
          shimPath,
          `#!/usr/bin/env bash
set -euo pipefail
echo "${tool} $*" >> "${cmdLog}"
if [ "${tool}" = "npm" ] && [ "\${1:-}" = "run" ] && [ "\${2:-}" = "db:migrate" ]; then
  echo "simulated migrate failure" >&2
  exit 1
fi
exit 99
`,
        );
        await chmod(shimPath, 0o700);
      }

      // 0. Real runner refuses to start when .next/standalone/server.js is missing.
      await writeFile(cmdLog, "");
      await writeFile(sqlLog, "");
      const missingBuildRun = spawnSync("bash", [runnerScriptPath], {
        cwd: emptyWorkspace,
        encoding: "utf8",
        env: {
          ...process.env,
          TEST_DATABASE_URL: maintUrl.toString(),
          DATABASE_URL: maintUrl.toString(),
          PATH: `${binDir}:${process.env.PATH ?? ""}`,
          NODE_OPTIONS: `--require=${pgSpyPath}`,
          ANEI_RUNNER_SQL_LOG: sqlLog,
        },
      });
      assert.notEqual(missingBuildRun.status, 0);
      assert.match(missingBuildRun.stderr, /Standalone build not found/);
      assert.equal((await readFile(sqlLog, "utf8")).trim(), "");
      assert.equal((await readFile(cmdLog, "utf8")).trim(), "");

      // 1. Force CREATE DATABASE to fail via NOCREATEDB PostgreSQL role in clean fixture workspace.
      await writeFile(cmdLog, "");
      await writeFile(sqlLog, "");
      const createDbFailRun = spawnSync("bash", [runnerScriptPath], {
        cwd: fixtureWorkspace,
        encoding: "utf8",
        env: {
          ...process.env,
          TEST_DATABASE_URL: restrictedUrl.toString(),
          DATABASE_URL: restrictedUrl.toString(),
          PATH: `${binDir}:${process.env.PATH ?? ""}`,
          NODE_OPTIONS: `--require=${pgSpyPath}`,
          ANEI_RUNNER_SQL_LOG: sqlLog,
        },
      });

      assert.notEqual(createDbFailRun.status, 0, "Runner must exit nonzero when CREATE DATABASE fails");
      const sqlAfterCreateFail = await readFile(sqlLog, "utf8");
      const cmdAfterCreateFail = await readFile(cmdLog, "utf8");

      assert.match(sqlAfterCreateFail, /CREATE DATABASE "anei_e2e_chromium_/);
      assert.doesNotMatch(sqlAfterCreateFail, /DROP DATABASE/i, "Cleanup must NOT drop any DB when CREATE DATABASE fails");
      assert.equal(
        cmdAfterCreateFail.trim(),
        "",
        `No migrate, seed, docker, or playwright command may run after CREATE DATABASE failure; saw:\n${cmdAfterCreateFail}`,
      );

      const guardAfterCreateFail = await maintClient.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [guardDb]);
      assert.equal(guardAfterCreateFail.rowCount, 1, "Unrelated existing DB must remain untouched");

      // 2. When CREATE DATABASE succeeds and migrate fails, abort before seed/docker/browser,
      //    drop ONLY the newly created DB, and keep unrelated sentinel DB untouched.
      await writeFile(cmdLog, "");
      await writeFile(sqlLog, "");
      const migrateFailRun = spawnSync("bash", [runnerScriptPath, "--project", "chromium"], {
        cwd: fixtureWorkspace,
        encoding: "utf8",
        env: {
          ...process.env,
          TEST_DATABASE_URL: maintUrl.toString(),
          DATABASE_URL: maintUrl.toString(),
          PATH: `${binDir}:${process.env.PATH ?? ""}`,
          NODE_OPTIONS: `--require=${pgSpyPath}`,
          ANEI_RUNNER_SQL_LOG: sqlLog,
        },
      });

      assert.notEqual(migrateFailRun.status, 0, "Runner must exit nonzero when migrate fails");
      const sqlAfterMigrateFail = await readFile(sqlLog, "utf8");
      const cmdAfterMigrateFail = await readFile(cmdLog, "utf8");

      const createdMatch = sqlAfterMigrateFail.match(/CREATE DATABASE "(anei_e2e_chromium_[^"]+)"/);
      assert.ok(createdMatch?.[1], `Expected CREATE DATABASE in SQL log, saw:\n${sqlAfterMigrateFail}`);
      const createdDbName = createdMatch[1];

      assert.match(
        sqlAfterMigrateFail,
        new RegExp(`DROP DATABASE IF EXISTS "${createdDbName}"`),
        "Cleanup must drop only the database created by this run",
      );
      assert.equal(
        cmdAfterMigrateFail.trim(),
        "npm run db:migrate",
        `Expected only migrate before abort (no seed, docker, or playwright); saw:\n${cmdAfterMigrateFail}`,
      );

      const createdExists = await maintClient.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [createdDbName]);
      assert.equal(createdExists.rowCount, 0, "Newly created DB must be cleaned up after migrate abort");

      const guardAfterMigrateFail = await maintClient.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [guardDb]);
      assert.equal(guardAfterMigrateFail.rowCount, 1, "Cleanup must preserve unrelated existing databases");
    } finally {
      await rm(tempDir, { recursive: true, force: true }).catch(() => {});
      await maintClient.query(`DROP DATABASE IF EXISTS "${guardDb}" WITH (FORCE)`).catch(() => {});
      await maintClient.query(`DROP ROLE IF EXISTS "${restrictedRole}"`).catch(() => {});
      await maintClient.end().catch(() => {});
    }
  },
);
