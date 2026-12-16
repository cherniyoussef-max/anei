import "dotenv/config";
import crypto from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, request as playwrightRequest, test, type APIRequestContext } from "@playwright/test";
import { Client } from "pg";

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3201";
const DB_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? "postgresql://anei:anei@127.0.0.1:5432/anei";
const PROBE_UUID = "00000000-0000-4000-8000-000000000001";

const INTENTIONAL_PUBLIC_ANONYMOUS_200_ROUTES = new Set([
  "/api/health",
  "/api/live",
  "/api/ai/health",
  "/api/care/specialists",
  "/api/learning/live/pushed",
  "/api/auth/assurance/status",
  "/api/auth/reset-password",
  "/api/auth/[...all]",
  // Certificate QR verification: public by design, 128-bit code, rate limited, name + course only.
  "/api/verifier/[code]",
]);

type PersonaKey = "STUDENT" | "PARENT" | "AVS" | "TEACHER" | "SPECIALIST" | "ORGANIZATION" | "ADMIN";

async function collectGetRoutes(dir = "src/app/api"): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const routes: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      routes.push(...(await collectGetRoutes(full)));
    } else if (entry.name === "route.ts") {
      const content = await readFile(full, "utf8");
      if (/export\s+(async\s+)?function\s+GET\b|export\s+const\s+GET\b/.test(content)) {
        const normalized = full.replace(/\\/g, "/");
        routes.push("/" + normalized.replace(/^src\/app\//, "").replace(/\/route\.ts$/, ""));
      }
    }
  }
  return routes.sort();
}

function materializeProbeUrl(routePattern: string): string {
  const pathPart = routePattern
    .replace("/[...all]", "/ok")
    .replace("/[...key]", "/course/2026-01-01/sweep-probe.pdf")
    .replace(/\/\[channel\]/g, "/whatsapp")
    .replace(/\/\[peerId\]/g, "/peer-probe")
    .replace(/\/\[phone\]/g, "/21600000000")
    .replace(/\/\[(?:id|assetId|lessonId)\]/g, `/${PROBE_UUID}`);

  if (routePattern === "/api/account/appointments/availability") {
    const from = new Date().toISOString();
    const to = new Date(Date.now() + 7 * 86_400_000).toISOString();
    return `${pathPart}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
  }
  return pathPart;
}

async function signInAndAssure(
  client: Client,
  email: string,
  password: string,
  assure = true,
): Promise<{ context: APIRequestContext; sessionToken: string | null }> {
  const context = await playwrightRequest.newContext({ baseURL: BASE_URL });
  const loginRes = await context.post("/api/auth/sign-in/email", {
    headers: {
      "Content-Type": "application/json",
      Origin: BASE_URL,
    },
    data: { email, password },
  });
  if (!loginRes.ok()) {
    throw new Error(`Sign-in failed for ${email}: HTTP ${loginRes.status()} ${await loginRes.text()}`);
  }

  const cookies = (await context.storageState()).cookies;
  const sessionCookie = cookies.find((c) => c.name.includes("session_token"));
  if (!sessionCookie) {
    throw new Error(`Missing Better Auth session_token cookie after login for ${email}`);
  }

  const rawToken = decodeURIComponent(sessionCookie.value).split(".")[0] ?? "";
  if (rawToken && assure) {
    await client.query(
      `INSERT INTO auth_session_assurance
        (id, session_id, user_id, method, verified_at, completed_at, expires_at, created_at, updated_at)
       SELECT gen_random_uuid()::text, id, user_id, 'EMAIL', now(), now(), expires_at, now(), now()
       FROM session WHERE token = $1
       ON CONFLICT (session_id) DO UPDATE
       SET verified_at = now(), completed_at = now(), expires_at = excluded.expires_at, updated_at = now()`,
      [rawToken],
    );
  }

  return { context, sessionToken: rawToken || null };
}

async function createTempAccountFromSeed(
  client: Client,
  options: {
    label: string;
    templateEmail: string;
    persona?: Exclude<PersonaKey, "ADMIN">;
    copyEnrollments?: boolean;
  },
): Promise<{ userId: string; email: string }> {
  const userId = crypto.randomUUID();
  const email = `sweep-${options.label.toLowerCase()}-${userId.slice(0, 8)}@example.test`;

  const [template] = (
    await client.query<{ id: string; role: string; profile_type: string }>(
      `SELECT id, role, profile_type FROM "user" WHERE email = $1 LIMIT 1`,
      [options.templateEmail],
    )
  ).rows;
  if (!template) {
    throw new Error(`Seeded template account "${options.templateEmail}" not found`);
  }

  const profileType =
    options.persona === "TEACHER"
      ? "teacher"
      : options.persona === "SPECIALIST"
        ? "specialist"
        : options.persona === "ORGANIZATION"
          ? "institution"
          : template.profile_type;

  await client.query(
    `INSERT INTO "user" (id, name, email, email_verified, role, locale, profile_type, created_at, updated_at)
     VALUES ($1, $2, $3, true, $4, 'fr', $5, now(), now())`,
    [userId, `Sweep ${options.label}`, email, template.role, profileType],
  );
  await client.query(
    `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)
     SELECT $1, $2, provider_id, $2, password, now(), now()
     FROM account
     WHERE user_id = $3 AND provider_id = 'credential' LIMIT 1`,
    [crypto.randomUUID(), userId, template.id],
  );
  await client.query(
    `INSERT INTO user_profile (
       id, user_id, first_name, last_name, country, governorate, city, preferred_locale,
       requested_persona, onboarding_completed_at, terms_accepted_at, privacy_accepted_at, created_at, updated_at
     ) VALUES (
       gen_random_uuid()::text, $1, 'Sweep', $2, 'Tunisie', 'Tunis', 'Tunis', 'fr',
       $3, now(), now(), now(), now(), now()
     )`,
    [userId, options.label, options.persona ?? "ORGANIZATION"],
  );

  if (options.persona) {
    await client.query(
      `INSERT INTO persona_membership (id, user_id, persona, status, is_primary, created_at, updated_at)
       VALUES (gen_random_uuid()::text, $1, $2, 'ACTIVE', true, now(), now())`,
      [userId, options.persona],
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

  if (options.copyEnrollments) {
    await client.query(
      `INSERT INTO enrollments (id, user_id, course_id, status, progress_percent, enrolled_at)
       SELECT gen_random_uuid()::text, $1, course_id, status, progress_percent, now()
       FROM enrollments
       WHERE user_id = $2
       ON CONFLICT (user_id, course_id) DO NOTHING`,
      [userId, template.id],
    );
  }

  return { userId, email };
}

test.describe.serial("API GET sweep and security boundary verification", () => {
  let dbClient: Client;
  let anonCtx: APIRequestContext;
  const personaContexts = new Map<PersonaKey, APIRequestContext>();
  const personaUserIds = new Map<PersonaKey, string>();
  const createdSessionTokens: string[] = [];
  const tempUserIds: string[] = [];

  test.beforeAll(async () => {
    dbClient = new Client({ connectionString: DB_URL });
    await dbClient.connect();

    anonCtx = await playwrightRequest.newContext({ baseURL: BASE_URL });

    const personaSpecs: Array<{
      persona: PersonaKey;
      templateEmail: string;
      password: string;
      explicitPersona?: Exclude<PersonaKey, "ADMIN">;
      copyEnrollments?: boolean;
    }> = [
      { persona: "STUDENT", templateEmail: "learner@anei.local", password: "DemoLearner!2026", explicitPersona: "STUDENT", copyEnrollments: true },
      { persona: "PARENT", templateEmail: "parent@anei.local", password: "DemoParent!!2026", explicitPersona: "PARENT" },
      { persona: "AVS", templateEmail: "avs@anei.local", password: "DemoAvs!2026Tunisie", explicitPersona: "AVS" },
      { persona: "TEACHER", templateEmail: "learner@anei.local", password: "DemoLearner!2026", explicitPersona: "TEACHER" },
      { persona: "SPECIALIST", templateEmail: "learner@anei.local", password: "DemoLearner!2026", explicitPersona: "SPECIALIST" },
      { persona: "ORGANIZATION", templateEmail: "learner@anei.local", password: "DemoLearner!2026", explicitPersona: "ORGANIZATION" },
      { persona: "ADMIN", templateEmail: "admin@anei.local", password: "DemoAdmin!!2026" },
    ];

    for (const spec of personaSpecs) {
      const temp = await createTempAccountFromSeed(dbClient, {
        label: spec.persona,
        templateEmail: spec.templateEmail,
        persona: spec.explicitPersona,
        copyEnrollments: spec.copyEnrollments,
      });
      tempUserIds.push(temp.userId);
      personaUserIds.set(spec.persona, temp.userId);
      const { context, sessionToken } = await signInAndAssure(dbClient, temp.email, spec.password, true);
      personaContexts.set(spec.persona, context);
      if (sessionToken) createdSessionTokens.push(sessionToken);
    }
  });

  test.afterAll(async () => {
    await anonCtx?.dispose();
    for (const ctx of personaContexts.values()) {
      await ctx.dispose();
    }
    if (createdSessionTokens.length > 0) {
      await dbClient.query(`DELETE FROM session WHERE token = ANY($1::text[])`, [createdSessionTokens]).catch(() => undefined);
    }
    if (tempUserIds.length > 0) {
      await dbClient.query(`DELETE FROM "user" WHERE id = ANY($1::text[])`, [tempUserIds]).catch(() => undefined);
    }
    await dbClient?.end();
  });

async function getWithRetry(ctx: APIRequestContext, probePath: string) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await ctx.get(probePath, { maxRedirects: 0, timeout: 90_000 });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        (msg.includes("ECONNRESET") ||
          msg.includes("ECONNREFUSED") ||
          msg.includes("aborted") ||
          msg.includes("socket hang up") ||
          msg.includes("EPIPE")) &&
        attempt < 4
      ) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      throw err;
    }
  }
  throw new Error(`Unreachable retry loop for ${probePath}`);
}

  test("sweeps every GET route under src/app/api as anonymous and all 7 personas with zero 5xx and zero unguarded 200s", async () => {
    test.setTimeout(420_000);
    const routes = await collectGetRoutes();
    expect(routes.length).toBeGreaterThanOrEqual(80);

    const serverErrors: string[] = [];
    const anonymousLeaks: string[] = [];
    const summaryRows: Array<Record<string, string | number>> = [];
    const personas: PersonaKey[] = ["STUDENT", "PARENT", "AVS", "TEACHER", "SPECIALIST", "ORGANIZATION", "ADMIN"];

    for (const route of routes) {
      const probePath = materializeProbeUrl(route);
      const row: Record<string, string | number> = { route };

      const anonRes = await getWithRetry(anonCtx, probePath);
      const anonStatus = anonRes.status();
      row.ANONYMOUS = anonStatus;
      if (anonStatus >= 500) {
        serverErrors.push(`ANONYMOUS ${route} (${probePath}) -> ${anonStatus}`);
      }
      if (anonStatus === 200 && !INTENTIONAL_PUBLIC_ANONYMOUS_200_ROUTES.has(route)) {
        anonymousLeaks.push(`ANONYMOUS ${route} (${probePath}) -> 200`);
      }

      const personaStatuses = await Promise.all(
        personas.map(async (persona) => {
          const ctx = personaContexts.get(persona)!;
          const res = await getWithRetry(ctx, probePath);
          return { persona, status: res.status() };
        }),
      );
      for (const { persona, status } of personaStatuses) {
        row[persona] = status;
        if (status >= 500) {
          serverErrors.push(`${persona} ${route} (${probePath}) -> ${status}`);
        }
      }

      summaryRows.push(row);
    }

    console.log(`API GET sweep complete across ${routes.length} routes.`);
    console.log(JSON.stringify(summaryRows, null, 2));

    expect(anonymousLeaks, `Protected routes returned 200 to anonymous:\n${anonymousLeaks.join("\n")}`).toEqual([]);
    expect(serverErrors, `Endpoints returned 5xx:\n${serverErrors.join("\n")}`).toEqual([]);

    const teacherEvalRow = summaryRows.find((r) => r.route === "/api/teacher/evaluations");
    expect(teacherEvalRow).toBeTruthy();
    expect(teacherEvalRow?.TEACHER).toBe(200);
    for (const nonTeacher of ["STUDENT", "PARENT", "AVS", "SPECIALIST", "ORGANIZATION", "ADMIN"] as const) {
      expect(teacherEvalRow?.[nonTeacher]).toBe(403);
    }
  });

  test("F1 live check: unassured password session is rejected (401) by care routes", async () => {
    const temp = await createTempAccountFromSeed(dbClient, {
      label: "UNASSURED-PARENT",
      templateEmail: "parent@anei.local",
      persona: "PARENT",
    });
    tempUserIds.push(temp.userId);
    const { context: unassuredCtx, sessionToken } = await signInAndAssure(
      dbClient,
      temp.email,
      "DemoParent!!2026",
      false,
    );
    if (sessionToken) createdSessionTokens.push(sessionToken);

    try {
      const notifRes = await unassuredCtx.get("/api/care/notifications");
      expect(notifRes.status()).toBe(401);

      const prefsRes = await unassuredCtx.get("/api/care/preferences");
      expect(prefsRes.status()).toBe(401);
    } finally {
      await unassuredCtx.dispose();
    }
  });

  test("F2 live check: anonymous GET of course/ key is 404, enrolled learner gets 200, public image loads", async () => {
    const studentUserId = personaUserIds.get("STUDENT")!;
    const enrollmentRes = await dbClient.query<{ course_id: string }>(
      `SELECT course_id FROM enrollments WHERE user_id = $1 AND status IN ('active', 'completed') LIMIT 1`,
      [studentUserId],
    );
    const courseId = enrollmentRes.rows[0]?.course_id;
    expect(courseId).toBeTruthy();

    const suffix = crypto.randomUUID().slice(0, 8);
    const courseKey = `course/2026-12-15/f2-sweep-${suffix}.pdf`;
    const publicKey = `course-cover/2026-12-15/f2-cover-${suffix}.png`;
    const lessonId = crypto.randomUUID();
    const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );

    await dbClient.query(
      `INSERT INTO app_storage_files (id, object_key, category, filename, content_type, file_size, data, created_at)
       VALUES
         (gen_random_uuid()::text, $1, 'course', 'lesson-guide.pdf', 'application/pdf', $2, $3, now()),
         (gen_random_uuid()::text, $4, 'course-cover', 'cover.png', 'image/png', $5, $6, now())`,
      [courseKey, pdfBytes.length, pdfBytes, publicKey, pngBytes.length, pngBytes],
    );
    await dbClient.query(
      `INSERT INTO lessons (id, course_id, position, title_fr, title_ar, document_url, duration_seconds, preview, created_at)
       VALUES ($1, $2, 9999, 'Leçon PDF test F2', 'درس اختبار F2', $3, 60, false, now())`,
      [lessonId, courseId, `/api/storage/files/${courseKey}`],
    );

    try {
      const anonCourseRes = await anonCtx.get(`/api/storage/files/${courseKey}`);
      expect(anonCourseRes.status()).toBe(404);

      const learnerCtx = personaContexts.get("STUDENT")!;
      const learnerCourseRes = await learnerCtx.get(`/api/storage/files/${courseKey}`);
      expect(learnerCourseRes.status()).toBe(200);
      expect(learnerCourseRes.headers()["content-disposition"]).toContain("attachment");
      expect(learnerCourseRes.headers()["cache-control"]).toContain("no-store");

      const publicImgRes = await anonCtx.get(`/api/storage/files/${publicKey}`);
      expect(publicImgRes.status()).toBe(200);
      expect(publicImgRes.headers()["content-type"]).toContain("image/png");
    } finally {
      await dbClient.query(`DELETE FROM lessons WHERE id = $1`, [lessonId]).catch(() => undefined);
      await dbClient.query(`DELETE FROM app_storage_files WHERE object_key = ANY($1::text[])`, [[courseKey, publicKey]]).catch(() => undefined);
    }
  });

  test("F6 live check: /api/learning/live/pushed never exposes replayUrl", async () => {
    const res = await anonCtx.get("/api/learning/live/pushed");
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { ok: boolean; sessions: Array<Record<string, unknown>> };
    expect(body.ok).toBe(true);
    for (const s of body.sessions) {
      expect("replayUrl" in s).toBe(false);
    }
  });
});
