import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { Client } from "pg";
import {
  E2E_OWNERSHIP_TABLE,
  assureCurrentTestSession,
  createIsolatedPasswordResetToken,
  createIsolatedUser,
  getTestDbUrl,
  verifyIsolatedRunDatabaseOwnership,
} from "../e2e/fixtures/isolated-auth";

const baseConnStr =
  process.env.TEST_DATABASE_URL ??
  (process.env.NODE_ENV !== "production" ? "postgresql://anei:anei@127.0.0.1:5432/postgres" : undefined);

function dbUrlFor(dbName: string): string {
  const parsed = new URL(baseConnStr!);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}

async function createTempDb(dbName: string, options?: { seedTemplateUser?: boolean; markRunId?: string }) {
  const admin = new Client({ connectionString: dbUrlFor("postgres") });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await admin.end();
  }

  const isoUrl = dbUrlFor(dbName);
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    stdio: "pipe",
    env: { ...process.env, DATABASE_URL: isoUrl, TEST_DATABASE_URL: isoUrl },
  });

  const client = new Client({ connectionString: isoUrl });
  await client.connect();
  try {
    if (options?.seedTemplateUser) {
      const templateId = crypto.randomUUID();
      await client.query(
        `INSERT INTO "user" (id, name, email, email_verified, role, profile_type, locale, created_at, updated_at)
         VALUES ($1, 'Sentinel Learner', 'learner@anei.local', true, 'USER', 'learner', 'fr', now(), now())`,
        [templateId],
      );
      await client.query(
        `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)
         VALUES ($1, $2, 'credential', $2, 'hashed-password', now(), now())`,
        [crypto.randomUUID(), templateId],
      );
      await client.query(
        `INSERT INTO user_profile (id, user_id, first_name, last_name, country, preferred_locale, onboarding_completed_at, terms_accepted_at, privacy_accepted_at, created_at, updated_at)
         VALUES ($1, $2, 'Sentinel', 'Learner', 'TN', 'fr', now(), now(), now(), now(), now())`,
        [crypto.randomUUID(), templateId],
      );
      await client.query(
        `INSERT INTO persona_membership (id, user_id, persona, status, is_primary, created_at, updated_at)
         VALUES ($1, $2, 'STUDENT', 'ACTIVE', true, now(), now())`,
        [crypto.randomUUID(), templateId],
      );
    }

    if (options?.markRunId) {
      await client.query(`
        CREATE TABLE "${E2E_OWNERSHIP_TABLE}" (
          "run_id" text PRIMARY KEY,
          "database_name" text NOT NULL,
          "project" text NOT NULL,
          "created_at" timestamptz NOT NULL DEFAULT now()
        )
      `);
      await client.query(
        `INSERT INTO "${E2E_OWNERSHIP_TABLE}" ("run_id", "database_name", "project") VALUES ($1, $2, 'integration-test')`,
        [options.markRunId, dbName],
      );
    }
  } finally {
    await client.end();
  }
}

async function dropTempDb(dbName: string) {
  const admin = new Client({ connectionString: dbUrlFor("postgres") });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  } finally {
    await admin.end();
  }
}

async function countRows(dbName: string, tableName: string): Promise<number> {
  const client = new Client({ connectionString: dbUrlFor(dbName) });
  await client.connect();
  try {
    const res = await client.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM ${tableName}`);
    return Number(res.rows[0]?.cnt ?? "0");
  } finally {
    await client.end();
  }
}

test(
  "writable auth fixture disables DATABASE_URL fallback, rejects unmarked databases before any write or cleanup, and allows verified run-owned DB",
  { skip: !baseConnStr },
  async () => {
    const suffix = crypto.randomBytes(4).toString("hex");
    const sentinelDb = `anei_e2e_sentinel_${suffix}`;
    const unmarkedDb = `anei_e2e_unmarked_${suffix}`;
    const markedDb = `anei_e2e_marked_${suffix}`;
    const runId = crypto.randomUUID();

    const prevEnv = {
      DATABASE_URL: process.env.DATABASE_URL,
      TEST_DATABASE_URL: process.env.TEST_DATABASE_URL,
      ANEI_E2E_DB_NAME: process.env.ANEI_E2E_DB_NAME,
      ANEI_E2E_RUN_ID: process.env.ANEI_E2E_RUN_ID,
    };

    const fakePage = {
      context: () => ({
        cookies: async () => [{ name: "better-auth.session_token", value: "tok.sig" }],
      }),
    } as unknown as Page;

    try {
      await Promise.all([
        createTempDb(sentinelDb, { seedTemplateUser: true }),
        createTempDb(unmarkedDb, { seedTemplateUser: true }),
        createTempDb(markedDb, { seedTemplateUser: true, markRunId: runId }),
      ]);

      const sentinelBeforeUsers = await countRows(sentinelDb, `"user"`);
      const unmarkedBeforeUsers = await countRows(unmarkedDb, `"user"`);
      const unmarkedBeforeAccounts = await countRows(unmarkedDb, "account");
      const markedBeforeUsers = await countRows(markedDb, `"user"`);

      // 1. Refuse DATABASE_URL fallback completely when TEST_DATABASE_URL is unset
      delete process.env.TEST_DATABASE_URL;
      process.env.DATABASE_URL = dbUrlFor(sentinelDb);
      process.env.ANEI_E2E_DB_NAME = sentinelDb;
      process.env.ANEI_E2E_RUN_ID = runId;

      assert.throws(() => getTestDbUrl(), /DATABASE_URL fallback is disabled/);
      await assert.rejects(
        () => createIsolatedUser({ templateEmail: "learner@anei.local", prefix: "should-fail" }),
        /DATABASE_URL fallback is disabled/,
      );
      await assert.rejects(() => assureCurrentTestSession(fakePage), /DATABASE_URL fallback is disabled/);
      await assert.rejects(
        () => createIsolatedPasswordResetToken(crypto.randomUUID(), "x@example.test"),
        /DATABASE_URL fallback is disabled/,
      );
      assert.equal(await countRows(sentinelDb, `"user"`), sentinelBeforeUsers);

      // 2. Reject unmarked database (no _anei_e2e_run_ownership table) BEFORE any write
      delete process.env.DATABASE_URL;
      process.env.TEST_DATABASE_URL = dbUrlFor(unmarkedDb);
      process.env.ANEI_E2E_DB_NAME = unmarkedDb;
      process.env.ANEI_E2E_RUN_ID = runId;

      await assert.rejects(
        () => createIsolatedUser({ templateEmail: "learner@anei.local", prefix: "unmarked" }),
        /unmarked database/i,
      );
      await assert.rejects(() => assureCurrentTestSession(fakePage), /unmarked database/i);
      await assert.rejects(
        () => createIsolatedPasswordResetToken(crypto.randomUUID(), "unmarked@example.test"),
        /unmarked database/i,
      );
      assert.equal(await countRows(unmarkedDb, `"user"`), unmarkedBeforeUsers);
      assert.equal(await countRows(unmarkedDb, "account"), unmarkedBeforeAccounts);
      assert.equal(await countRows(unmarkedDb, "auth_session_assurance"), 0);
      assert.equal(await countRows(unmarkedDb, "password_reset_tokens"), 0);

      // 3. Reject mismatched run_id on a marked database BEFORE any write or cleanup
      process.env.TEST_DATABASE_URL = dbUrlFor(markedDb);
      process.env.ANEI_E2E_DB_NAME = markedDb;
      process.env.ANEI_E2E_RUN_ID = crypto.randomUUID(); // wrong run id

      await assert.rejects(
        () => createIsolatedUser({ templateEmail: "learner@anei.local", prefix: "wrong-run" }),
        /ownership mismatch/i,
      );
      assert.equal(await countRows(markedDb, `"user"`), markedBeforeUsers);

      // 4. Verified run-owned database allows user creation, token insertion, and cleanup,
      //    while moving back to an unmarked DB rejects cleanup() before deleting anything.
      process.env.ANEI_E2E_RUN_ID = runId;
      const markedClient = new Client({ connectionString: dbUrlFor(markedDb) });
      await markedClient.connect();
      try {
        await verifyIsolatedRunDatabaseOwnership(markedClient);
      } finally {
        await markedClient.end();
      }

      const isolated = await createIsolatedUser({ templateEmail: "learner@anei.local", prefix: "owned" });
      assert.equal(await countRows(markedDb, `"user"`), markedBeforeUsers + 1);
      await createIsolatedPasswordResetToken(isolated.userId, isolated.email);
      assert.equal(await countRows(markedDb, "password_reset_tokens"), 1);

      // Switch env to unmarked DB and verify cleanup() refuses to run against unmarked DB
      process.env.TEST_DATABASE_URL = dbUrlFor(unmarkedDb);
      process.env.ANEI_E2E_DB_NAME = unmarkedDb;
      await assert.rejects(() => isolated.cleanup(), /unmarked database/i);
      assert.equal(await countRows(unmarkedDb, `"user"`), unmarkedBeforeUsers);

      // Restore marked DB ownership env and verify cleanup succeeds cleanly
      process.env.TEST_DATABASE_URL = dbUrlFor(markedDb);
      process.env.ANEI_E2E_DB_NAME = markedDb;
      await isolated.cleanup();
      assert.equal(await countRows(markedDb, `"user"`), markedBeforeUsers);
      assert.equal(await countRows(markedDb, "password_reset_tokens"), 0);
    } finally {
      if (prevEnv.DATABASE_URL === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevEnv.DATABASE_URL;
      if (prevEnv.TEST_DATABASE_URL === undefined) delete process.env.TEST_DATABASE_URL;
      else process.env.TEST_DATABASE_URL = prevEnv.TEST_DATABASE_URL;
      if (prevEnv.ANEI_E2E_DB_NAME === undefined) delete process.env.ANEI_E2E_DB_NAME;
      else process.env.ANEI_E2E_DB_NAME = prevEnv.ANEI_E2E_DB_NAME;
      if (prevEnv.ANEI_E2E_RUN_ID === undefined) delete process.env.ANEI_E2E_RUN_ID;
      else process.env.ANEI_E2E_RUN_ID = prevEnv.ANEI_E2E_RUN_ID;

      await Promise.all([dropTempDb(sentinelDb), dropTempDb(unmarkedDb), dropTempDb(markedDb)]);
    }
  },
);
