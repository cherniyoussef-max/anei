import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

test("run-ai-enabled-routes-e2e.sh refuses non-loopback PostgreSQL hosts (including PHASE05_ADMIN_DATABASE_URL) before any connection or DDL without leaking credentials, and parses loopback IPv4/IPv6 cleanly", async () => {
  const suffix = crypto.randomBytes(4).toString("hex");
  const tempDir = await mkdtemp(path.join(os.tmpdir(), `anei-ai-runner-reg-${suffix}-`));
  const binDir = path.join(tempDir, "bin");
  const fixtureWorkspace = path.join(tempDir, "fixture-workspace");
  const pgOpsLog = path.join(tempDir, "pg-ops.log");
  const cmdLog = path.join(tempDir, "cmd.log");
  const pgSpyPath = path.join(tempDir, "pg-spy.cjs");
  const runnerScriptPath = path.resolve(process.cwd(), "scripts/run-ai-enabled-routes-e2e.sh");

  try {
    await chmod(tempDir, 0o700);
    await mkdir(binDir, { recursive: true, mode: 0o700 });
    await mkdir(path.join(fixtureWorkspace, ".next", "standalone"), { recursive: true, mode: 0o700 });
    await writeFile(
      path.join(fixtureWorkspace, ".next", "standalone", "server.js"),
      "// Test-only standalone placeholder\n",
    );
    await symlink(path.resolve(process.cwd(), "node_modules"), path.join(fixtureWorkspace, "node_modules"));

    const resolvedPgPath = path.resolve(process.cwd(), "node_modules/pg");
    await writeFile(
      pgSpyPath,
      `const fs = require("node:fs");
const pg = require(${JSON.stringify(resolvedPgPath)});
const logFile = process.env.ANEI_AI_RUNNER_PG_LOG;
const mode = process.env.ANEI_AI_RUNNER_PG_MODE || "forbid";
const origClient = pg.Client;

class SpyClient {
  constructor(config) {
    this.config = config;
    const raw = typeof config === "string" ? config : config && config.connectionString ? config.connectionString : "";
    let parsedHost = "unknown";
    let parsedDb = "unknown";
    try {
      const u = new URL(raw);
      parsedHost = u.hostname;
      parsedDb = u.pathname;
    } catch {}
    fs.appendFileSync(logFile, JSON.stringify({ op: "new_client", host: parsedHost, db: parsedDb }) + "\\n");
    this._inner = mode === "mock" ? null : new origClient(config);
  }
  async connect() {
    fs.appendFileSync(logFile, JSON.stringify({ op: "connect" }) + "\\n");
    if (mode === "forbid") throw new Error("pg.connect must not be called for non-loopback URLs");
    if (mode === "create_fail") return;
  }
  async query(sql) {
    const normalized = String(sql).replace(/\\s+/g, " ").trim();
    fs.appendFileSync(logFile, JSON.stringify({ op: "query", sql: normalized }) + "\\n");
    if (mode === "create_fail" && /^CREATE DATABASE/i.test(normalized)) {
      throw new Error("simulated CREATE DATABASE permission error");
    }
    return { rows: [] };
  }
  async end() {
    fs.appendFileSync(logFile, JSON.stringify({ op: "end" }) + "\\n");
  }
}

pg.Client = SpyClient;
if (pg.default) {
  pg.default.Client = SpyClient;
}
`,
    );

    for (const tool of ["npm", "npx"]) {
      const shimPath = path.join(binDir, tool);
      await writeFile(
        shimPath,
        `#!/usr/bin/env bash
set -euo pipefail
echo "${tool} $*" >> "${cmdLog}"
if [ "${tool}" = "npm" ] && [ "\${1:-}" = "run" ] && [ "\${2:-}" = "db:migrate" ]; then
  echo "simulated migrate abort" >&2
  exit 1
fi
exit 99
`,
      );
      await chmod(shimPath, 0o700);
    }

    const secretUser = "remote_admin_actor";
    const secretPass = "SuperSecretCred99!";

    const nonLoopbackCases: Array<{
      name: string;
      envOverrides: Record<string, string | undefined>;
      expectedHostFragment?: RegExp;
    }> = [
      {
        name: "PHASE05_ADMIN_DATABASE_URL non-loopback even when TEST_DATABASE_URL is loopback",
        envOverrides: {
          PHASE05_ADMIN_DATABASE_URL: `postgresql://${secretUser}:${secretPass}@prod-pg.internal:5432/postgres`,
          TEST_DATABASE_URL: "postgresql://anei:anei@127.0.0.1:5432/postgres",
          DATABASE_URL: "postgresql://anei:anei@127.0.0.1:5432/postgres",
        },
        expectedHostFragment: /prod-pg\.internal/,
      },
      {
        name: "TEST_DATABASE_URL non-loopback RFC1918 IP",
        envOverrides: {
          PHASE05_ADMIN_DATABASE_URL: "",
          TEST_DATABASE_URL: `postgresql://${secretUser}:${secretPass}@10.20.30.40:5432/anei`,
          DATABASE_URL: "",
        },
        expectedHostFragment: /10\.20\.30\.40/,
      },
      {
        name: "DATABASE_URL non-loopback IPv6 remote host",
        envOverrides: {
          PHASE05_ADMIN_DATABASE_URL: "",
          TEST_DATABASE_URL: "",
          DATABASE_URL: `postgresql://${secretUser}:${secretPass}@[2001:db8::1]:5432/anei`,
        },
        expectedHostFragment: /2001:db8::1/,
      },
      {
        name: "malformed URL with embedded credentials",
        envOverrides: {
          PHASE05_ADMIN_DATABASE_URL: `postgresql://${secretUser}:${secretPass}@bad host:5432/anei`,
          TEST_DATABASE_URL: "",
          DATABASE_URL: "",
        },
      },
    ];

    for (const item of nonLoopbackCases) {
      await writeFile(pgOpsLog, "");
      await writeFile(cmdLog, "");
      const run = spawnSync("bash", [runnerScriptPath], {
        cwd: fixtureWorkspace,
        encoding: "utf8",
        env: {
          ...process.env,
          ...item.envOverrides,
          PATH: `${binDir}:${process.env.PATH ?? ""}`,
          NODE_OPTIONS: `--require=${pgSpyPath}`,
          ANEI_AI_RUNNER_PG_LOG: pgOpsLog,
          ANEI_AI_RUNNER_PG_MODE: "forbid",
        },
      });
      assert.notEqual(run.status, 0, `${item.name} must fail non-zero`);
      if (item.expectedHostFragment) {
        assert.match(run.stderr, item.expectedHostFragment, `${item.name} must report host`);
      }
      assert.equal(run.stderr.includes(secretPass), false, `${item.name} leaked password in stderr`);
      assert.equal(run.stderr.includes(secretUser), false, `${item.name} leaked username in stderr`);
      assert.equal(run.stdout.includes(secretPass), false, `${item.name} leaked password in stdout`);
      assert.equal(run.stdout.includes(secretUser), false, `${item.name} leaked username in stdout`);
      assert.equal((await readFile(pgOpsLog, "utf8")).trim(), "", `${item.name} must not open PG or run DDL`);
      assert.equal((await readFile(cmdLog, "utf8")).trim(), "", `${item.name} must not run npm/npx`);
    }

    // Confirm loopback IPv4 (127.0.0.1, localhost) and IPv6 ([::1], [0:0:0:0:0:0:0:1]) URL parsing passes the guard
    // and cleanly drops only the created database on migrate failure.
    const loopbackCases = [
      { url: "postgresql://anei:test@127.0.0.1:5432/anei_dev", expectedHost: "127.0.0.1" },
      { url: "postgresql://anei:test@localhost:5432/anei_dev", expectedHost: "localhost" },
      { url: "postgresql://anei:test@[::1]:5432/anei_dev", expectedHost: "[::1]" },
      { url: "postgresql://anei:test@[0:0:0:0:0:0:0:1]:5432/anei_dev", expectedHost: "[::1]" },
    ];

    for (const item of loopbackCases) {
      await writeFile(pgOpsLog, "");
      await writeFile(cmdLog, "");
      const run = spawnSync("bash", [runnerScriptPath], {
        cwd: fixtureWorkspace,
        encoding: "utf8",
        env: {
          ...process.env,
          PHASE05_ADMIN_DATABASE_URL: item.url,
          TEST_DATABASE_URL: "",
          DATABASE_URL: "",
          PATH: `${binDir}:${process.env.PATH ?? ""}`,
          NODE_OPTIONS: `--require=${pgSpyPath}`,
          ANEI_AI_RUNNER_PG_LOG: pgOpsLog,
          ANEI_AI_RUNNER_PG_MODE: "mock",
        },
      });
      assert.notEqual(run.status, 0);
      const ops = (await readFile(pgOpsLog, "utf8"))
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { op: string; host?: string; db?: string; sql?: string });
      const clientOps = ops.filter((entry) => entry.op === "new_client");
      assert.equal(clientOps.length >= 2, true, `${item.url} should pass guard and run CREATE + DROP`);
      assert.equal(clientOps[0]?.host, item.expectedHost);
      assert.equal(clientOps[0]?.db, "/postgres");
      assert.match(ops.find((e) => e.op === "query")?.sql ?? "", /^CREATE DATABASE "anei_e2e_ai_/);
      assert.match(
        ops.filter((e) => e.op === "query").at(-1)?.sql ?? "",
        /^DROP DATABASE IF EXISTS "anei_e2e_ai_[a-z0-9_]+" WITH \(FORCE\)$/,
      );
      assert.match(await readFile(cmdLog, "utf8"), /npm run db:migrate/);
    }

    // When CREATE DATABASE itself fails, cleanup must NOT issue DROP DATABASE.
    await writeFile(pgOpsLog, "");
    await writeFile(cmdLog, "");
    const createFailRun = spawnSync("bash", [runnerScriptPath], {
      cwd: fixtureWorkspace,
      encoding: "utf8",
      env: {
        ...process.env,
        PHASE05_ADMIN_DATABASE_URL: "",
        TEST_DATABASE_URL: "postgresql://anei:test@127.0.0.1:5432/anei_dev",
        DATABASE_URL: "",
        PATH: `${binDir}:${process.env.PATH ?? ""}`,
        NODE_OPTIONS: `--require=${pgSpyPath}`,
        ANEI_AI_RUNNER_PG_LOG: pgOpsLog,
        ANEI_AI_RUNNER_PG_MODE: "create_fail",
      },
    });
    assert.notEqual(createFailRun.status, 0);
    const createFailSql = await readFile(pgOpsLog, "utf8");
    assert.doesNotMatch(createFailSql, /DROP DATABASE/i);
    assert.equal((await readFile(cmdLog, "utf8")).trim(), "");
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
