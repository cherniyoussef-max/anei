import crypto, { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { Client } from "pg";

export const E2E_OWNERSHIP_TABLE = "_anei_e2e_run_ownership";
export const DISPOSABLE_E2E_DB_PATTERN = /^anei_e2e_[a-z0-9_]+$/;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function getTestDbUrl(): string {
  const url = process.env.TEST_DATABASE_URL?.trim();
  if (!url) {
    throw new Error(
      "TEST_DATABASE_URL is required for writable E2E auth fixtures (DATABASE_URL fallback is disabled).",
    );
  }
  const parsed = new URL(url);
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Refusing writable E2E auth fixture against non-loopback host "${parsed.hostname}".`);
  }
  const dbFromUrl = parsed.pathname.replace(/^\/+/, "");
  if (!DISPOSABLE_E2E_DB_PATTERN.test(dbFromUrl)) {
    throw new Error(
      `Refusing writable E2E auth fixture against non-disposable database "${dbFromUrl}" (expected anei_e2e_*).`,
    );
  }
  const expectedDbName = process.env.ANEI_E2E_DB_NAME?.trim();
  const expectedRunId = process.env.ANEI_E2E_RUN_ID?.trim();
  if (!expectedDbName || !expectedRunId) {
    throw new Error(
      "ANEI_E2E_DB_NAME and ANEI_E2E_RUN_ID are required for per-run E2E database ownership verification.",
    );
  }
  if (dbFromUrl !== expectedDbName) {
    throw new Error(
      `TEST_DATABASE_URL database "${dbFromUrl}" does not match ANEI_E2E_DB_NAME "${expectedDbName}".`,
    );
  }
  return url;
}

export async function verifyIsolatedRunDatabaseOwnership(client: Client): Promise<void> {
  getTestDbUrl();
  const expectedDbName = process.env.ANEI_E2E_DB_NAME!.trim();
  const expectedRunId = process.env.ANEI_E2E_RUN_ID!.trim();

  const currentDbRes = await client.query<{ db_name: string }>(`SELECT current_database() AS db_name`);
  const actualDbName = currentDbRes.rows[0]?.db_name;
  if (!actualDbName || actualDbName !== expectedDbName || !DISPOSABLE_E2E_DB_PATTERN.test(actualDbName)) {
    throw new Error(
      `Connected database "${actualDbName}" does not match expected disposable DB "${expectedDbName}".`,
    );
  }

  let markerRows: Array<{ run_id: string; database_name: string }>;
  try {
    const markerRes = await client.query<{ run_id: string; database_name: string }>(
      `SELECT run_id, database_name FROM "${E2E_OWNERSHIP_TABLE}"`,
    );
    markerRows = markerRes.rows;
  } catch (error: unknown) {
    const pgCode =
      error && typeof error === "object" && "code" in error ? (error as { code?: string }).code : undefined;
    if (pgCode === "42P01") {
      throw new Error(
        `Refusing writable E2E auth operation on unmarked database "${actualDbName}" (missing "${E2E_OWNERSHIP_TABLE}").`,
      );
    }
    throw error;
  }

  if (
    markerRows.length !== 1 ||
    markerRows[0]?.run_id !== expectedRunId ||
    markerRows[0]?.database_name !== expectedDbName
  ) {
    throw new Error(
      `Database "${actualDbName}" ownership mismatch: expected run "${expectedRunId}", found ${JSON.stringify(markerRows)}.`,
    );
  }
}

async function waitForSessionCookie(page: Page, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const cookie = (await page.context().cookies()).find((item) => item.name.includes("session_token"));
    if (cookie) return cookie;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting ${timeoutMs}ms for Better Auth session_token cookie.`);
}

export type IsolatedUser = {
  userId: string;
  email: string;
  name: string;
  cleanup: () => Promise<void>;
};

export async function createIsolatedUser(options: {
  templateEmail: string;
  prefix: string;
  name?: string;
  emailDomain?: string;
  copyEnrollments?: boolean;
  enrollSlugs?: string[];
  personaOverride?: {
    persona: "STUDENT" | "TEACHER" | "PARENT" | "AVS" | "SPECIALIST" | "ORGANIZATION";
    status: "ACTIVE" | "PENDING_REVIEW";
  };
}): Promise<IsolatedUser> {
  const client = new Client({ connectionString: getTestDbUrl() });
  await client.connect();
  const userId = randomUUID();
  const email = `${options.prefix}-${userId}@${options.emailDomain ?? "anei.local"}`;

  try {
    await verifyIsolatedRunDatabaseOwnership(client);

    const templateRes = await client.query<{ id: string; name: string }>(
      `SELECT id, name FROM "user" WHERE email = $1 LIMIT 1`,
      [options.templateEmail],
    );
    const template = templateRes.rows[0];
    if (!template) {
      throw new Error(`Seeded template account "${options.templateEmail}" not found`);
    }

    const userName = options.name ?? template.name;
    const nameParts = userName.trim().split(/\s+/);
    const firstName = nameParts[0] || "Test";
    const lastName = nameParts.slice(1).join(" ") || "ANEI";

    await client.query(
      `INSERT INTO "user" (id, name, email, email_verified, image, role, locale, profile_type, created_at, updated_at)
       SELECT $1, $2, $3, true, image, role, locale, profile_type, now(), now()
       FROM "user" WHERE id = $4`,
      [userId, userName, email, template.id],
    );

    await client.query(
      `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)
       SELECT $1, $2, provider_id, $2, password, now(), now()
       FROM account
       WHERE user_id = $3 AND provider_id = 'credential'`,
      [randomUUID(), userId, template.id],
    );

    await client.query(
      `INSERT INTO user_profile (
         id, user_id, first_name, last_name, birth_date, birth_year, phone_number, phone_verified_at,
         country, governorate, city, preferred_locale, requested_persona, education_level, institution_name,
         onboarding_completed_at, terms_accepted_at, privacy_accepted_at, created_at, updated_at
       )
       SELECT
         gen_random_uuid()::text, $1, $2, $3, birth_date, birth_year, NULL, NULL,
         country, governorate, city, preferred_locale, coalesce($5, requested_persona), education_level, institution_name,
         coalesce(onboarding_completed_at, now()), coalesce(terms_accepted_at, now()), coalesce(privacy_accepted_at, now()), now(), now()
       FROM user_profile
       WHERE user_id = $4`,
      [userId, firstName, lastName, template.id, options.personaOverride?.persona ?? null],
    );

    if (options.personaOverride) {
      await client.query(
        `INSERT INTO persona_membership (id, user_id, persona, status, is_primary, created_at, updated_at)
         VALUES (gen_random_uuid()::text, $1, $2, $3, true, now(), now())`,
        [userId, options.personaOverride.persona, options.personaOverride.status],
      );
    } else {
      await client.query(
        `INSERT INTO persona_membership (id, user_id, persona, status, is_primary, created_at, updated_at)
         SELECT gen_random_uuid()::text, $1, persona, status, is_primary, now(), now()
         FROM persona_membership
         WHERE user_id = $2`,
        [userId, template.id],
      );
    }

    await client.query(
      `INSERT INTO admin_staff_role (user_id, role)
       SELECT $1, role
       FROM admin_staff_role
       WHERE user_id = $2
       ON CONFLICT (user_id, role) DO NOTHING`,
      [userId, template.id],
    );

    if (options.copyEnrollments) {
      await client.query(
        `INSERT INTO enrollments (id, user_id, course_id, status, progress_percent, enrolled_at)
         SELECT gen_random_uuid()::text, $1, course_id, 'active', 0, now()
         FROM enrollments
         WHERE user_id = $2
         ON CONFLICT (user_id, course_id) DO NOTHING`,
        [userId, template.id],
      );
    }

    if (options.enrollSlugs?.length) {
      await client.query(
        `INSERT INTO enrollments (id, user_id, course_id, status, progress_percent, enrolled_at)
         SELECT gen_random_uuid()::text, $1, c.id, 'active', 0, now()
         FROM courses c
         WHERE c.slug = ANY($2::text[])
         ON CONFLICT (user_id, course_id) DO NOTHING`,
        [userId, options.enrollSlugs],
      );
    }

    return {
      userId,
      email,
      name: userName,
      cleanup: async () => {
        const db = new Client({ connectionString: getTestDbUrl() });
        await db.connect();
        try {
          await verifyIsolatedRunDatabaseOwnership(db);
          await db.query(`DELETE FROM course_discussion_posts WHERE user_id = $1`, [userId]).catch(() => undefined);
          await db.query(`DELETE FROM "rateLimit" WHERE key LIKE $1`, [`%${email}%`]).catch(() => undefined);
          await db.query(`DELETE FROM "user" WHERE id = $1`, [userId]).catch(() => undefined);
        } finally {
          await db.end();
        }
      },
    };
  } finally {
    await client.end();
  }
}

export async function assureCurrentTestSession(page: Page): Promise<void> {
  const client = new Client({ connectionString: getTestDbUrl() });
  await client.connect();
  try {
    await verifyIsolatedRunDatabaseOwnership(client);
    const cookie = await waitForSessionCookie(page, 20_000);
    const token = decodeURIComponent(cookie.value).split(".")[0];
    await client.query(
      `INSERT INTO auth_session_assurance
        (id, session_id, user_id, method, verified_at, completed_at, expires_at, created_at, updated_at)
       SELECT gen_random_uuid()::text, id, user_id, 'EMAIL', now(), now(), expires_at, now(), now()
       FROM session WHERE token = $1
       ON CONFLICT (session_id) DO UPDATE
       SET verified_at = now(), completed_at = now(), expires_at = excluded.expires_at, updated_at = now()`,
      [token],
    );
  } finally {
    await client.end();
  }
}

function syntheticTestIp(): string {
  const hex = randomUUID().replace(/-/g, "");
  return `2001:db8:${hex.slice(0, 4)}:${hex.slice(4, 8)}::1`;
}

export async function isolateRateLimitFingerprint(page: Page, tag: string = randomUUID()): Promise<void> {
  await page.context().setExtraHTTPHeaders({
    "user-agent": `ANEI-E2E-Playwright/${tag}`,
    "x-forwarded-for": syntheticTestIp(),
  });
}

export async function signInWithIsolatedUser(
  page: Page,
  user: Pick<IsolatedUser, "email">,
  password: string,
  options?: { locale?: "fr" | "ar"; assureSession?: boolean },
): Promise<void> {
  void options?.locale;
  const origin = page.url().startsWith("http")
    ? new URL(page.url()).origin
    : new URL(process.env.PLAYWRIGHT_BASE_URL?.trim() || "http://localhost:3000").origin;
  const response = await page.request.post("/api/auth/sign-in/email", {
    headers: {
      origin,
      "x-forwarded-for": syntheticTestIp(),
    },
    data: {
      email: user.email,
      password,
    },
  });
  if (!response.ok()) {
    const body = await response.text().catch(() => "");
    throw new Error(`signInWithIsolatedUser failed (${response.status()}): ${body}`);
  }
  await waitForSessionCookie(page, 20_000);
  if (!page.url().startsWith("http")) {
    await page.goto("/api/health", { waitUntil: "commit" });
  }
  if (options?.assureSession !== false) {
    await assureCurrentTestSession(page);
  }
}

export async function createIsolatedPasswordResetToken(userId: string, email: string): Promise<string> {
  const token = crypto.randomBytes(24).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const client = new Client({ connectionString: getTestDbUrl() });
  await client.connect();
  try {
    await verifyIsolatedRunDatabaseOwnership(client);
    await client.query(
      `INSERT INTO password_reset_tokens (id, user_id, email, token_hash, status, expires_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'ACTIVE', now() + interval '30 minutes', now(), now())`,
      [randomUUID(), userId, email, tokenHash],
    );
    return token;
  } finally {
    await client.end();
  }
}
