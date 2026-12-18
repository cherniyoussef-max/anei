import "dotenv/config";
import crypto from "node:crypto";
import path from "node:path";
import { mkdirSync } from "node:fs";
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { Client } from "pg";

const VIEWPORT_WIDTHS = [375, 768, 1024, 1280, 1440] as const;

function createIsolatedS3Client() {
  const endpoint = process.env.STORAGE_ENDPOINT || "http://127.0.0.1:9000";
  const region = process.env.STORAGE_REGION || "us-east-1";
  const bucket = process.env.STORAGE_BUCKET;
  const accessKeyId = process.env.STORAGE_ACCESS_KEY_ID;
  const secretAccessKey = process.env.STORAGE_SECRET_ACCESS_KEY;
  if (
    process.env.STORAGE_PROVIDER !== "s3-compatible" ||
    !bucket ||
    !accessKeyId ||
    !secretAccessKey
  ) {
    throw new Error(
      "Isolated object storage env (STORAGE_PROVIDER=s3-compatible, STORAGE_BUCKET, STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY) is required for Phase 01 E2E",
    );
  }
  const client = new S3Client({
    region,
    endpoint,
    forcePathStyle: process.env.STORAGE_FORCE_PATH_STYLE !== "false",
    credentials: { accessKeyId, secretAccessKey },
  });
  return { client, bucket };
}

function getDbConnectionString(): string {
  const conn = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!conn) {
    throw new Error("TEST_DATABASE_URL or DATABASE_URL is required for Phase 01 E2E verification");
  }
  return conn;
}

async function withDb<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: getDbConnectionString() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function assureContextSession(context: BrowserContext) {
  const cookie = (await context.cookies()).find((item) => item.name.includes("session_token"));
  if (!cookie) {
    throw new Error("Better Auth session cookie missing after authentication");
  }
  const token = decodeURIComponent(cookie.value).split(".")[0];
  await withDb(async (client) => {
    await client.query(
      `insert into auth_session_assurance
        (id, session_id, user_id, method, verified_at, completed_at, expires_at, created_at, updated_at)
       select gen_random_uuid()::text, id, user_id, 'EMAIL', now(), now(), expires_at, now(), now()
       from session where token = $1
       on conflict (session_id) do update
         set verified_at = now(),
             completed_at = now(),
             expires_at = excluded.expires_at,
             updated_at = now()`,
      [token],
    );
  });
}

async function signUpAndSeedUser(
  context: BrowserContext,
  baseURL: string,
  opts: {
    name: string;
    email: string;
    password: string;
    persona?: "PARENT" | "STUDENT" | "SPECIALIST" | "AVS";
  },
): Promise<string> {
  const userId = crypto.randomUUID();
  const normalizedEmail = opts.email.trim().toLowerCase();
  const passwordHash = await hashPassword(opts.password);

  await withDb(async (client) => {
    await client.query(
      `insert into "user" (id, name, email, email_verified, role, locale, profile_type, created_at, updated_at)
       values ($1, $2, $3, true, 'USER', 'fr', 'learner', now(), now())`,
      [userId, opts.name, normalizedEmail],
    );

    await client.query(
      `insert into account (id, account_id, provider_id, user_id, password, created_at, updated_at)
       values ($1, $2, 'credential', $2, $3, now(), now())`,
      [crypto.randomUUID(), userId, passwordHash],
    );

    const cleanParts = opts.name.trim().split(/\s+/);
    const firstName = cleanParts[0] ?? opts.name;
    const lastName = cleanParts.slice(1).join(" ") || "Test";

    await client.query(
      `insert into user_profile (id, user_id, first_name, last_name, preferred_locale, onboarding_completed_at, created_at, updated_at)
       values ($1, $2, $3, $4, 'fr', now(), now(), now())
       on conflict (user_id) do update set onboarding_completed_at = now()`,
      [crypto.randomUUID(), userId, firstName, lastName],
    );

    if (opts.persona) {
      await client.query(
        `insert into persona_membership (id, user_id, persona, status, is_primary, created_at, updated_at)
         values ($1, $2, $3, 'ACTIVE', true, now(), now())`,
        [crypto.randomUUID(), userId, opts.persona],
      );
    }
  });

  const signInRes = await context.request.post(`${baseURL}/api/auth/sign-in/email`, {
    headers: {
      Origin: baseURL,
      "Content-Type": "application/json",
    },
    data: {
      email: normalizedEmail,
      password: opts.password,
    },
  });
  expect(signInRes.ok(), `sign-in failed for ${normalizedEmail}: ${signInRes.status()}`).toBeTruthy();

  await assureContextSession(context);
  return userId;
}

async function assertNoHorizontalOverflow(page: Page, urlPath: string) {
  await page.goto(urlPath, { waitUntil: "load" });
  for (const width of VIEWPORT_WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      dir: document.documentElement.dir,
    }));
    expect(
      metrics.scrollWidth,
      `Horizontal overflow on ${urlPath} at ${width}px (scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth})`,
    ).toBeLessThanOrEqual(metrics.innerWidth);
    if (urlPath.startsWith("/ar/")) {
      expect(metrics.dir).toBe("rtl");
    }
  }
}

async function maybeCapture(page: Page, fileName: string) {
  const dir = process.env.ANEI_SCREENSHOT_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, fileName), fullPage: true });
}

test("Phase 01 E2E: real-HTTP family approval, anti-enumeration, immediate revocation, and multi-guardian continuity", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const origin = baseURL ?? "http://localhost:3100";
  const suffix = crypto.randomUUID().slice(0, 8);
  const password = `TestPass!${suffix}#9`;

  const parentCtx = await browser.newContext();
  const guardian2Ctx = await browser.newContext();
  const studentCtx = await browser.newContext();
  const bystanderCtx = await browser.newContext();
  const specialistCtx = await browser.newContext();

  const createdUserIds: string[] = [];

  try {
    const parentEmail = `parent-e2e-${suffix}@example.test`;
    const guardian2Email = `guardian2-e2e-${suffix}@example.test`;
    const studentEmail = `student-e2e-${suffix}@example.test`;
    const bystanderEmail = `bystander-e2e-${suffix}@example.test`;
    const specialistEmail = `specialist-e2e-${suffix}@example.test`;

    const parentId = await signUpAndSeedUser(parentCtx, origin, {
      name: "Nadia Parent",
      email: parentEmail,
      password,
      persona: "PARENT",
    });
    const guardian2Id = await signUpAndSeedUser(guardian2Ctx, origin, {
      name: "Karim Tuteur",
      email: guardian2Email,
      password,
      persona: "PARENT",
    });
    // Existing student starts WITHOUT STUDENT persona to verify no pre-approval persona mutation
    const studentId = await signUpAndSeedUser(studentCtx, origin, {
      name: "Sami Apprenant",
      email: studentEmail,
      password,
    });
    const bystanderId = await signUpAndSeedUser(bystanderCtx, origin, {
      name: "Autre Utilisateur",
      email: bystanderEmail,
      password,
      persona: "STUDENT",
    });
    const specialistId = await signUpAndSeedUser(specialistCtx, origin, {
      name: "Dr. Amira Orthophoniste",
      email: specialistEmail,
      password,
      persona: "SPECIALIST",
    });

    createdUserIds.push(parentId, guardian2Id, studentId, bystanderId, specialistId);

    // Seed verified second guardian link + active specialist care relationship + conversation + shared note/doc
    const seededCare = await withDb(async (client) => {
      const guardian2LinkId = crypto.randomUUID();
      await client.query(
        `insert into parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, verified_at, created_by, created_at, updated_at)
         values ($1, $2, $3, 'FATHER', 'ACTIVE', 'EXISTING_ACCOUNT', 'VERIFIED_BY_STUDENT', now(), $2, now(), now())`,
        [guardian2LinkId, guardian2Id, studentId],
      );

      const assignmentId = crypto.randomUUID();
      await client.query(
        `insert into specialist_student_assignment (id, specialist_user_id, student_user_id, requested_by_user_id, status, consent_accepted_at, consent_version, start_date, created_by, created_at, updated_at)
         values ($1, $2, $3, $4, 'ACTIVE', now(), 'v1.0', now(), $4, now(), now())`,
        [assignmentId, specialistId, studentId, guardian2Id],
      );

      const conversationId = crypto.randomUUID();
      await client.query(
        `insert into care_conversation (id, specialist_user_id, student_user_id, care_relationship_id, status, created_at, updated_at)
         values ($1, $2, $3, $4, 'OPEN', now(), now())`,
        [conversationId, specialistId, studentId, assignmentId],
      );
      await client.query(
        `insert into care_conversation_participant (id, conversation_id, user_id, role, created_at)
         values ($1, $2, $3, 'SPECIALIST', now()), ($4, $2, $5, 'PARENT', now()), ($6, $2, $7, 'PARENT', now())`,
        [
          crypto.randomUUID(),
          conversationId,
          specialistId,
          crypto.randomUUID(),
          guardian2Id,
          crypto.randomUUID(),
          parentId,
        ],
      );

      await client.query(
        `insert into specialist_session_note (id, assignment_id, specialist_user_id, student_id, title, content, visibility, session_date, is_addendum, created_at, updated_at)
         values ($1, $2, $3, $4, 'Observation partagée E2E', 'Bilan initial satisfaisant.', 'SHARED', now(), false, now(), now())`,
        [crypto.randomUUID(), assignmentId, specialistId, studentId],
      );

      const documentId = crypto.randomUUID();
      const docObjectKey = `care/${studentId}/bilan-${suffix}.pdf`;
      const pdfBytes = Buffer.from(`%PDF-1.4\n% ANEI Phase 01 Verified Object Bytes ${suffix}\n`, "utf8");
      const { client: s3, bucket } = createIsolatedS3Client();
      try {
        await s3.send(new CreateBucketCommand({ Bucket: bucket }));
      } catch {
        // Bucket already exists in isolated local storage
      }
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: docObjectKey,
          Body: pdfBytes,
          ContentType: "application/pdf",
        }),
      );

      await client.query(
        `insert into care_document (id, assignment_id, student_id, uploaded_by_user_id, file_name, object_key, mime_type, size_bytes, title, document_type, visibility, created_at)
         values ($1, $2, $3, $4, 'bilan-e2e.pdf', $5, 'application/pdf', $6, 'Bilan E2E', 'ASSESSMENT', 'SHARED', now())`,
        [documentId, assignmentId, studentId, specialistId, docObjectKey, pdfBytes.length],
      );

      return { convId: conversationId, docId: documentId, docObjectKey, expectedDocBytes: pdfBytes };
    });

    const { convId, docId, docObjectKey, expectedDocBytes } = seededCare;

    // 1. Parent UI: check FR responsive widths, create new managed child, and request existing student
    const parentPage = await parentCtx.newPage();
    await assertNoHorizontalOverflow(parentPage, "/fr/parent");
    await assertNoHorizontalOverflow(parentPage, "/ar/parent");

    await parentPage.setViewportSize({ width: 1440, height: 900 });
    await parentPage.goto("/fr/parent", { waitUntil: "load" });

    // Create managed child via UI modal
    await parentPage.getByRole("button", { name: /Ajouter un enfant|Associer mon premier enfant/i }).first().click();
    await parentPage.getByLabel(/Prénom/i).fill("Lina");
    await parentPage.getByLabel(/Nom de famille/i).fill("Tounsi");
    const newChildRespPromise = parentPage.waitForResponse(
      (resp) => resp.url().includes("/api/parent/children") && resp.request().method() === "POST",
    );
    await parentPage.getByRole("button", { name: "Créer le profil enfant" }).click();
    const newChildResp = await newChildRespPromise;
    expect(newChildResp.status()).toBe(201);
    const newChildJson = (await newChildResp.json()) as { studentId: string };
    createdUserIds.push(newChildJson.studentId);
    await expect(parentPage.getByText(/Lina Tounsi/)).toBeVisible({ timeout: 10_000 });

    // Send existing student link request via modal
    await parentPage.getByRole("button", { name: /Ajouter un enfant|Associer mon premier enfant/i }).first().click();
    await parentPage.getByRole("tab", { name: /Associer un compte existant/i }).click();
    await parentPage.getByLabel(/Adresse email du compte élève/i).fill(studentEmail);
    const existingRespPromise = parentPage.waitForResponse(
      (resp) => resp.url().includes("/api/parent/children") && resp.request().method() === "POST",
    );
    await parentPage.getByRole("button", { name: "Envoyer la demande" }).click();
    const existingResp = await existingRespPromise;
    expect(existingResp.status()).toBe(202);
    await expect(parentPage.getByRole("status")).toContainText("72h");

    // Reload parent page & verify non-disclosing PENDING_VERIFICATION UI
    await parentPage.goto("/fr/parent", { waitUntil: "load" });
    await expect(parentPage.getByText("En attente d'approbation")).toBeVisible();
    await expect(parentPage.getByText("Sami Apprenant")).toHaveCount(0);
    await maybeCapture(parentPage, "parent_pending_fr_1440.png");

    await parentPage.setViewportSize({ width: 375, height: 812 });
    await maybeCapture(parentPage, "parent_pending_fr_375.png");

    await parentPage.setViewportSize({ width: 1440, height: 900 });
    await parentPage.goto("/ar/parent", { waitUntil: "load" });
    await expect(parentPage.getByText("في انتظار الموافقة")).toBeVisible();
    await maybeCapture(parentPage, "parent_pending_ar_1440.png");

    // Also submit an unmatched unknown email and verify identical parent-visible state before consent
    const unmatchedEmail = `unknown-e2e-${suffix}@example.test`;
    const unmatchedResp = await parentCtx.request.post(`${origin}/api/parent/children`, {
      headers: { Origin: origin, "Content-Type": "application/json" },
      data: { mode: "existing", existingStudentEmail: unmatchedEmail, relationshipType: "FATHER" },
    });
    expect(unmatchedResp.status()).toBe(202);

    // Real HTTP checks while PENDING: zero child data & equivalent matched vs unmatched states
    const pendingListRes = await parentCtx.request.get(`${origin}/api/parent/children`);
    expect(pendingListRes.status()).toBe(200);
    const pendingListJson = (await pendingListRes.json()) as {
      activeLinks: Array<{ student: { id: string } }>;
      nonActiveLinks: Array<Record<string, unknown>>;
    };
    expect(pendingListJson.activeLinks.some((a) => a.student.id === studentId)).toBe(false);
    expect(pendingListJson.nonActiveLinks.some((n) => "studentName" in n || "studentEmail" in n)).toBe(false);

    const matchedPending = pendingListJson.nonActiveLinks.find((n) => n.maskedTarget === `st***@example.test`);
    const unmatchedPending = pendingListJson.nonActiveLinks.find((n) => n.maskedTarget === `un***@example.test`);
    expect(matchedPending && unmatchedPending).toBeTruthy();
    expect(matchedPending!.state).toBe("PENDING_VERIFICATION");
    expect(unmatchedPending!.state).toBe("PENDING_VERIFICATION");
    expect(Object.keys(matchedPending!).sort()).toEqual(Object.keys(unmatchedPending!).sort());
    expect(typeof matchedPending!.invitationId).toBe("string");
    expect(typeof unmatchedPending!.invitationId).toBe("string");

    // Cancel unmatched request via real HTTP cleanly (proves unmatched cancel path works identically)
    const cancelUnmatchedRes = await parentCtx.request.post(
      `${origin}/api/parent/children/invitations/${String(unmatchedPending!.invitationId)}/cancel`,
      { headers: { Origin: origin } },
    );
    expect(cancelUnmatchedRes.status()).toBe(200);

    expect((await parentCtx.request.get(`${origin}/api/care/children/${studentId}/care-team`)).status()).toBe(404);
    expect((await parentCtx.request.get(`${origin}/api/care/children/${studentId}/notes`)).status()).toBe(404);
    expect((await parentCtx.request.get(`${origin}/api/care/children/${studentId}/documents`)).status()).toBe(404);
    expect((await parentCtx.request.get(`${origin}/api/care/documents/${docId}/download`)).status()).toBe(403);
    expect((await parentCtx.request.get(`${origin}/api/care/documents/${docId}/download?raw=1`)).status()).toBe(403);

    // Self-link & deduplicated retry checks via HTTP
    const selfRes = await parentCtx.request.post(`${origin}/api/parent/children`, {
      headers: { Origin: origin, "Content-Type": "application/json" },
      data: { mode: "existing", existingStudentEmail: parentEmail, relationshipType: "FATHER" },
    });
    expect(selfRes.status()).toBe(400);

    const retryPendingRes = await parentCtx.request.post(`${origin}/api/parent/children`, {
      headers: { Origin: origin, "Content-Type": "application/json" },
      data: { mode: "existing", existingStudentEmail: studentEmail, relationshipType: "FATHER" },
    });
    expect(retryPendingRes.status()).toBe(202);
    expect(((await retryPendingRes.json()) as { replayed?: boolean }).replayed).toBe(true);

    // Check DB: student has NO STUDENT persona before approval & persisted notification holds NO raw token
    const { prePersonas, invitationId, notifHref } = await withDb(async (client) => {
      const pRows = await client.query(
        `select persona from persona_membership where user_id = $1`,
        [studentId],
      );
      const iRows = await client.query<{ id: string }>(
        `select id from parent_link_invitation where parent_user_id = $1 and student_user_id = $2 and status = 'PENDING'`,
        [parentId, studentId],
      );
      const nRows = await client.query<{ href: string }>(
        `select href from notifications where user_id = $1 order by created_at desc limit 1`,
        [studentId],
      );
      expect(iRows.rowCount).toBe(1);
      expect(nRows.rowCount).toBe(1);
      return { prePersonas: pRows.rowCount, invitationId: iRows.rows[0].id, notifHref: nRows.rows[0].href };
    });
    expect(prePersonas).toBe(0);
    expect(notifHref).toBe("/dashboard/profil#family-access");
    expect(notifHref.includes("familyToken")).toBe(false);

    // 2. Bystander cannot approve another student's invitation
    const bystanderApprove = await bystanderCtx.request.post(
      `${origin}/api/account/parent-links/invitations/${invitationId}/respond`,
      {
        headers: { Origin: origin, "Content-Type": "application/json" },
        data: { decision: "APPROVE" },
      },
    );
    expect(bystanderApprove.status()).toBe(403);

    // 3. Student reviews invitation in /dashboard/profil across FR + AR + mobile
    const studentPage = await studentCtx.newPage();
    await assertNoHorizontalOverflow(studentPage, "/fr/dashboard/profil");
    await assertNoHorizontalOverflow(studentPage, "/ar/dashboard/profil");

    await studentPage.setViewportSize({ width: 1440, height: 900 });
    await studentPage.goto("/fr/dashboard/profil", { waitUntil: "load" });
    await expect(studentPage.getByText("Nadia Parent")).toBeVisible();

    const approveBtn = studentPage.getByRole("button", { name: "Approuver" }).first();
    const approveBox = await approveBtn.boundingBox();
    expect(approveBox && approveBox.height >= 44).toBeTruthy();
    await maybeCapture(studentPage, "learner_profil_pending_fr_1440.png");

    await studentPage.setViewportSize({ width: 375, height: 812 });
    await maybeCapture(studentPage, "learner_profil_pending_fr_375.png");

    await studentPage.setViewportSize({ width: 1440, height: 900 });
    await studentPage.goto("/ar/dashboard/profil", { waitUntil: "load" });
    await expect(studentPage.getByRole("button", { name: "موافقة" }).first()).toBeVisible();
    await maybeCapture(studentPage, "learner_profil_pending_ar_1440.png");

    // Approve in FR
    await studentPage.goto("/fr/dashboard/profil", { waitUntil: "load" });
    const respondPromise = studentPage.waitForResponse(
      (resp) =>
        resp.url().includes(`/api/account/parent-links/invitations/${invitationId}/respond`) &&
        resp.request().method() === "POST",
    );
    await studentPage.getByRole("button", { name: "Approuver" }).first().click();
    const respondRes = await respondPromise;
    expect(respondRes.status()).toBe(200);
    await expect(studentPage.getByRole("status")).toContainText(/approuvée/i);

    // Replay approval via HTTP -> 409
    const replayRespond = await studentCtx.request.post(
      `${origin}/api/account/parent-links/invitations/${invitationId}/respond`,
      {
        headers: { Origin: origin, "Content-Type": "application/json" },
        data: { decision: "APPROVE" },
      },
    );
    expect(replayRespond.status()).toBe(409);

    // Student persona was now granted cleanly
    const postPersonaCount = await withDb(async (client) => {
      const r = await client.query(
        `select status from persona_membership where user_id = $1 and persona = 'STUDENT' and status = 'ACTIVE'`,
        [studentId],
      );
      return r.rowCount;
    });
    expect(postPersonaCount).toBe(1);

    // 4. Parent now has full active access, fetches previously issued downloadUrl & verifies actual bytes from MinIO
    expect((await parentCtx.request.get(`${origin}/api/care/children/${studentId}/care-team`)).status()).toBe(200);
    expect((await parentCtx.request.get(`${origin}/api/care/children/${studentId}/notes`)).status()).toBe(200);
    const parentDlMetaRes = await parentCtx.request.get(`${origin}/api/care/documents/${docId}/download`);
    expect(parentDlMetaRes.status()).toBe(200);
    expect(parentDlMetaRes.headers()["cache-control"]).toContain("no-store");
    const parentDlMeta = (await parentDlMetaRes.json()) as { downloadUrl: string };
    const previouslyIssuedDownloadUrl = parentDlMeta.downloadUrl;
    expect(previouslyIssuedDownloadUrl).toBe(`/api/care/documents/${docId}/download?raw=1`);

    const parentBytesRes = await parentCtx.request.get(`${origin}${previouslyIssuedDownloadUrl}`);
    expect(parentBytesRes.status()).toBe(200);
    expect(parentBytesRes.headers()["cache-control"]).toContain("no-store");
    expect(Buffer.from(await parentBytesRes.body()).equals(expectedDocBytes)).toBe(true);

    const openParentMsgPage = await parentCtx.newPage();
    await openParentMsgPage.setViewportSize({ width: 1280, height: 850 });
    await openParentMsgPage.goto(`/fr/parent/messages/${convId}`, { waitUntil: "load" });
    const msgBeforeRevoke = await parentCtx.request.post(
      `${origin}/api/care/conversations/${convId}/messages`,
      {
        headers: { Origin: origin, "Content-Type": "application/json" },
        data: { content: "Message parent avant révocation" },
      },
    );
    expect(msgBeforeRevoke.status()).toBe(201);

    // Check /fr/parent/enfants overflow too while active
    await assertNoHorizontalOverflow(parentPage, "/fr/parent/enfants");
    await assertNoHorizontalOverflow(parentPage, "/ar/parent/enfants");

    // 5. Student reloads /fr/dashboard/profil, tests modal keyboard Escape, then revokes parent
    await studentPage.setViewportSize({ width: 1440, height: 900 });
    await studentPage.goto("/fr/dashboard/profil", { waitUntil: "load" });
    await expect(studentPage.getByText("Nadia Parent")).toBeVisible();
    await maybeCapture(studentPage, "learner_profil_active_fr_1440.png");

    await studentPage.getByRole("button", { name: /Révoquer l'accès/i }).first().click();
    await expect(studentPage.getByRole("dialog")).toBeVisible();
    await studentPage.keyboard.press("Escape");
    await expect(studentPage.getByRole("dialog")).toHaveCount(0);

    await studentPage.getByRole("button", { name: /Révoquer l'accès/i }).first().click();
    const revokeRespPromise = studentPage.waitForResponse(
      (resp) =>
        resp.url().includes("/api/account/parent-links/") && resp.request().method() === "DELETE",
    );
    await studentPage.getByRole("button", { name: /Confirmer la révocation/i }).click();
    const revokeResp = await revokeRespPromise;
    expect(revokeResp.status()).toBe(200);

    // 6. Immediate cut-off on ALREADY-OPEN parent page + API reads/writes/downloads (including previously issued downloadUrl)
    const staleSend = await openParentMsgPage.evaluate(async (cid) => {
      const r = await fetch(`/api/care/conversations/${cid}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: "Tentative depuis onglet ouvert" }),
      });
      return r.status;
    }, convId);
    expect(staleSend).toBe(403);

    const staleRead = await openParentMsgPage.evaluate(async (cid) => {
      const r = await fetch(`/api/care/conversations/${cid}/messages`);
      return r.status;
    }, convId);
    expect(staleRead).toBe(404);

    await openParentMsgPage.reload({ waitUntil: "load" });
    await expect(openParentMsgPage.getByText("Dr. Amira Orthophoniste")).toHaveCount(0);

    expect((await parentCtx.request.get(`${origin}/api/care/children/${studentId}/care-team`)).status()).toBe(404);
    expect((await parentCtx.request.get(`${origin}/api/care/children/${studentId}/notes`)).status()).toBe(404);
    expect((await parentCtx.request.get(`${origin}/api/care/children/${studentId}/documents`)).status()).toBe(404);
    expect((await parentCtx.request.get(`${origin}/api/care/documents/${docId}/download`)).status()).toBe(403);

    // Previously issued download action URL is ALSO immediately denied (no stale presigned S3 URL bypass)
    const staleIssuedDownloadRes = await parentCtx.request.get(`${origin}${previouslyIssuedDownloadUrl}`);
    expect(staleIssuedDownloadRes.status()).toBe(403);
    expect(staleIssuedDownloadRes.headers()["cache-control"]).toContain("no-store");

    // Retrying REVOKED link cannot restore access
    const retryRevoked = await parentCtx.request.post(`${origin}/api/parent/children`, {
      headers: { Origin: origin, "Content-Type": "application/json" },
      data: {
        mode: "existing",
        existingStudentEmail: studentEmail,
        relationshipType: "FATHER",
      },
    });
    expect(retryRevoked.status()).toBe(409);
    expect(((await retryRevoked.json()) as { error?: string }).error).toBe("LINK_REVOKED");

    await parentPage.setViewportSize({ width: 1440, height: 900 });
    await parentPage.goto("/fr/parent", { waitUntil: "load" });
    await expect(parentPage.getByText("Accès retiré")).toBeVisible();
    await expect(parentPage.getByText("Sami Apprenant")).toHaveCount(0);

    // 7. Second guardian & specialist retain continuous access, actual MinIO bytes, & clinical history
    const g2NotesRes = await guardian2Ctx.request.get(`${origin}/api/care/children/${studentId}/notes`);
    expect(g2NotesRes.status()).toBe(200);
    const g2DlMetaRes = await guardian2Ctx.request.get(`${origin}/api/care/documents/${docId}/download`);
    expect(g2DlMetaRes.status()).toBe(200);
    const g2DlMeta = (await g2DlMetaRes.json()) as { downloadUrl: string };
    const g2BytesRes = await guardian2Ctx.request.get(`${origin}${g2DlMeta.downloadUrl}`);
    expect(g2BytesRes.status()).toBe(200);
    expect(Buffer.from(await g2BytesRes.body()).equals(expectedDocBytes)).toBe(true);

    const g2MsgsRes = await guardian2Ctx.request.get(`${origin}/api/care/conversations/${convId}/messages`);
    expect(g2MsgsRes.status()).toBe(200);
    const specMsgsRes = await specialistCtx.request.get(`${origin}/api/care/conversations/${convId}/messages`);
    expect(specMsgsRes.status()).toBe(200);

    try {
      const { client: s3, bucket } = createIsolatedS3Client();
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: docObjectKey }));
    } catch {
      // Ignore cleanup errors on tear down
    }
  } finally {
    await parentCtx.close().catch(() => undefined);
    await guardian2Ctx.close().catch(() => undefined);
    await studentCtx.close().catch(() => undefined);
    await bystanderCtx.close().catch(() => undefined);
    await specialistCtx.close().catch(() => undefined);

    if (createdUserIds.length > 0) {
      await withDb(async (client) => {
        await client.query(`delete from audit_logs where actor_user_id = any($1) or entity_id = any($1)`, [createdUserIds]);
        await client.query(`delete from care_access_log where actor_user_id = any($1) or student_id = any($1)`, [createdUserIds]);
        await client.query(`delete from care_document where uploaded_by_user_id = any($1) or student_id = any($1)`, [createdUserIds]);
        await client.query(`delete from specialist_session_note where specialist_user_id = any($1) or student_id = any($1)`, [createdUserIds]);
        await client.query(`delete from care_message where sender_user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from care_conversation_participant where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from care_conversation where specialist_user_id = any($1) or student_user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from specialist_student_assignment where specialist_user_id = any($1) or student_user_id = any($1) or requested_by_user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from parent_link_invitation where parent_user_id = any($1) or student_user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from parent_student_link where parent_user_id = any($1) or student_user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from notifications where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from auth_session_assurance where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from session where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from account where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from persona_membership where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from user_profile where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from "user" where id = any($1::text[])`, [createdUserIds]);
      }).catch(() => undefined);
    }
  }
});

test("Phase 01 API E2E: request -> recipient signup -> retry -> approval and pre-consent history parity", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const origin = baseURL ?? "http://localhost:3100";
  const suffix = crypto.randomUUID().slice(0, 8);
  const password = `TestPass!${suffix}#8`;

  const parentCtx = await browser.newContext();
  const matchedStudentCtx = await browser.newContext();
  const lateRecipientCtx = await browser.newContext();
  const bystanderCtx = await browser.newContext();
  const createdUserIds: string[] = [];

  try {
    const parentEmail = `parent-api-${suffix}@example.test`;
    const matchedEmail = `matched-api-${suffix}@example.test`;
    const unmatchedEmail = `unmatched-api-${suffix}@example.test`;
    const lateSignupEmail = `late-api-${suffix}@example.test`;
    const bystanderEmail = `bystander-api-${suffix}@example.test`;

    const parentId = await signUpAndSeedUser(parentCtx, origin, {
      name: "Parent HTTP Test",
      email: parentEmail,
      password,
      persona: "PARENT",
    });
    const matchedId = await signUpAndSeedUser(matchedStudentCtx, origin, {
      name: "Secret Matched Child",
      email: matchedEmail,
      password,
      persona: "STUDENT",
    });
    const bystanderId = await signUpAndSeedUser(bystanderCtx, origin, {
      name: "Bystander HTTP Test",
      email: bystanderEmail,
      password,
      persona: "STUDENT",
    });
    createdUserIds.push(parentId, matchedId, bystanderId);

    // Part A: Request -> Recipient Signup -> Unchanged Retry -> Approval via normal HTTP endpoints
    const controlUnmatchedEmail = `control-unmatched-${suffix}@example.test`;
    const [initLateRes, initControlRes] = await Promise.all([
      parentCtx.request.post(`${origin}/api/parent/children`, {
        headers: { Origin: origin, "Content-Type": "application/json" },
        data: { mode: "existing", existingStudentEmail: lateSignupEmail, relationshipType: "FATHER" },
      }),
      parentCtx.request.post(`${origin}/api/parent/children`, {
        headers: { Origin: origin, "Content-Type": "application/json" },
        data: { mode: "existing", existingStudentEmail: controlUnmatchedEmail, relationshipType: "FATHER" },
      }),
    ]);
    expect(initLateRes.status()).toBe(202);
    expect(initControlRes.status()).toBe(202);

    // Capture GET /api/parent/children snapshot before recipient signup
    const preSignupGet = await parentCtx.request.get(`${origin}/api/parent/children`);
    expect(preSignupGet.status()).toBe(200);
    const preSignupJson = (await preSignupGet.json()) as {
      activeLinks: Array<{ student: { id: string } }>;
      nonActiveLinks: Array<{
        requestId: string;
        invitationId: string | null;
        state: string;
        relationshipType: string;
        maskedTarget: string;
        expiresAt: string | null;
        updatedAt: string;
      }>;
    };
    expect(preSignupJson.activeLinks.length).toBe(0);
    const preLateItem = preSignupJson.nonActiveLinks.find((i) => i.maskedTarget === "la***@example.test");
    const preControlItem = preSignupJson.nonActiveLinks.find((i) => i.maskedTarget === "co***@example.test");
    expect(preLateItem && preControlItem).toBeTruthy();
    expect(preLateItem!.state).toBe("PENDING_VERIFICATION");
    expect(preLateItem!.invitationId).toBeTruthy();

    // Recipient creates eligible account now (while control address stays unmatched)
    const lateRecipientId = await signUpAndSeedUser(lateRecipientCtx, origin, {
      name: "Late Signup Child",
      email: lateSignupEmail,
      password,
    });
    createdUserIds.push(lateRecipientId);

    // Unchanged retry via normal API for BOTH newly registered recipient AND still-unmatched control
    const [retryLateRes, retryControlRes] = await Promise.all([
      parentCtx.request.post(`${origin}/api/parent/children`, {
        headers: { Origin: origin, "Content-Type": "application/json" },
        data: { mode: "existing", existingStudentEmail: lateSignupEmail, relationshipType: "FATHER" },
      }),
      parentCtx.request.post(`${origin}/api/parent/children`, {
        headers: { Origin: origin, "Content-Type": "application/json" },
        data: { mode: "existing", existingStudentEmail: controlUnmatchedEmail, relationshipType: "FATHER" },
      }),
    ]);
    expect(retryLateRes.status()).toBe(202);
    expect(retryControlRes.status()).toBe(202);
    const retryLateJson = (await retryLateRes.json()) as {
      ok: boolean;
      status: string;
      replayed: boolean;
    };
    const retryControlJson = (await retryControlRes.json()) as typeof retryLateJson;
    // Public HTTP retry response is identical whether address remained unmatched or registered
    expect(retryLateJson).toEqual({
      ok: true,
      status: "PENDING_VERIFICATION",
      replayed: true,
    });
    expect(retryLateJson).toEqual(retryControlJson);

    // Parent GET /api/parent/children still has ZERO active links and preserves requestId, expiry, and timestamps
    const postRetryGet = await parentCtx.request.get(`${origin}/api/parent/children`);
    expect(postRetryGet.status()).toBe(200);
    const postRetryJson = (await postRetryGet.json()) as typeof preSignupJson;
    expect(postRetryJson.activeLinks.some((a) => a.student.id === lateRecipientId)).toBe(false);
    const postLateItems = postRetryJson.nonActiveLinks.filter((i) => i.maskedTarget === "la***@example.test");
    const postControlItems = postRetryJson.nonActiveLinks.filter((i) => i.maskedTarget === "co***@example.test");
    expect(postLateItems).toHaveLength(1);
    expect(postControlItems).toHaveLength(1);
    expect(postLateItems[0]).toEqual(preLateItem);
    expect(postControlItems[0]).toEqual(preControlItem);
    const reconciledInvId = postLateItems[0]!.invitationId!;
    expect(typeof reconciledInvId).toBe("string");

    // Bystander cannot approve (403); intended recipient receives internal notification & approves (200)
    const bystanderResp = await bystanderCtx.request.post(
      `${origin}/api/account/parent-links/invitations/${reconciledInvId}/respond`,
      { headers: { Origin: origin, "Content-Type": "application/json" }, data: { decision: "APPROVE" } },
    );
    expect(bystanderResp.status()).toBe(403);

    const recipientResp = await lateRecipientCtx.request.post(
      `${origin}/api/account/parent-links/invitations/${reconciledInvId}/respond`,
      { headers: { Origin: origin, "Content-Type": "application/json" }, data: { decision: "APPROVE" } },
    );
    expect(recipientResp.status()).toBe(200);

    // Parent GET /api/parent/children now shows active link and clears non-active entry for lateRecipient only
    const postApproveGet = await parentCtx.request.get(`${origin}/api/parent/children`);
    expect(postApproveGet.status()).toBe(200);
    const postApproveJson = (await postApproveGet.json()) as typeof preSignupJson;
    expect(postApproveJson.activeLinks.some((a) => a.student.id === lateRecipientId)).toBe(true);
    expect(postApproveJson.nonActiveLinks.filter((i) => i.maskedTarget === "la***@example.test")).toHaveLength(0);
    expect(postApproveJson.nonActiveLinks.filter((i) => i.maskedTarget === "co***@example.test")).toHaveLength(1);

    // Part B: Matched vs unmatched pre-consent history parity across relationship change, cancel, expiry, retry
    for (const targetEmail of [matchedEmail, unmatchedEmail]) {
      expect(
        (
          await parentCtx.request.post(`${origin}/api/parent/children`, {
            headers: { Origin: origin, "Content-Type": "application/json" },
            data: { mode: "existing", existingStudentEmail: targetEmail, relationshipType: "FATHER" },
          })
        ).status(),
      ).toBe(202);
      // Relationship-type change (FATHER -> MOTHER)
      expect(
        (
          await parentCtx.request.post(`${origin}/api/parent/children`, {
            headers: { Origin: origin, "Content-Type": "application/json" },
            data: { mode: "existing", existingStudentEmail: targetEmail, relationshipType: "MOTHER" },
          })
        ).status(),
      ).toBe(202);
    }

    const afterChangeGet = await parentCtx.request.get(`${origin}/api/parent/children`);
    const afterChangeJson = (await afterChangeGet.json()) as {
      activeLinks: Array<{ student: { id: string } }>;
      nonActiveLinks: Array<{
        invitationId: string | null;
        state: string;
        relationshipType: string;
        maskedTarget: string;
      }>;
    };
    // Child still hidden
    expect(afterChangeJson.activeLinks.some((a) => a.student.id === matchedId)).toBe(false);
    expect(JSON.stringify(afterChangeJson.nonActiveLinks).includes("Secret Matched Child")).toBe(false);

    const matchedSeq1 = afterChangeJson.nonActiveLinks
      .filter((n) => n.maskedTarget === "ma***@example.test")
      .map((n) => `${n.state}:${n.relationshipType}:${n.invitationId !== null}`);
    const unmatchedSeq1 = afterChangeJson.nonActiveLinks
      .filter((n) => n.maskedTarget === "un***@example.test")
      .map((n) => `${n.state}:${n.relationshipType}:${n.invitationId !== null}`);
    expect(matchedSeq1).toEqual([
      "PENDING_VERIFICATION:MOTHER:true",
      "CANCELLED:FATHER:false",
    ]);
    expect(unmatchedSeq1).toEqual(matchedSeq1);

    // Cancel both active requests via HTTP
    const matchedActiveId = afterChangeJson.nonActiveLinks.find(
      (n) => n.maskedTarget === "ma***@example.test" && n.invitationId,
    )!.invitationId!;
    const unmatchedActiveId = afterChangeJson.nonActiveLinks.find(
      (n) => n.maskedTarget === "un***@example.test" && n.invitationId,
    )!.invitationId!;

    expect(
      (
        await parentCtx.request.post(
          `${origin}/api/parent/children/invitations/${matchedActiveId}/cancel`,
          { headers: { Origin: origin } },
        )
      ).status(),
    ).toBe(200);
    expect(
      (
        await parentCtx.request.post(
          `${origin}/api/parent/children/invitations/${unmatchedActiveId}/cancel`,
          { headers: { Origin: origin } },
        )
      ).status(),
    ).toBe(200);

    // Retry after cancellation (GUARDIAN), then simulate expiry and retry (FATHER)
    for (const targetEmail of [matchedEmail, unmatchedEmail]) {
      expect(
        (
          await parentCtx.request.post(`${origin}/api/parent/children`, {
            headers: { Origin: origin, "Content-Type": "application/json" },
            data: { mode: "existing", existingStudentEmail: targetEmail, relationshipType: "GUARDIAN" },
          })
        ).status(),
      ).toBe(202);
    }

    await withDb(async (client) => {
      await client.query(
        `update parent_link_invitation set expires_at = now() - interval '1 hour'
         where parent_user_id = $1 and status = 'PENDING'`,
        [parentId],
      );
    });

    const expiredGet = await parentCtx.request.get(`${origin}/api/parent/children`);
    const expiredJson = (await expiredGet.json()) as typeof afterChangeJson;
    expect(
      expiredJson.nonActiveLinks
        .filter((n) => n.maskedTarget === "ma***@example.test")
        .map((n) => `${n.state}:${n.relationshipType}:${n.invitationId !== null}`),
    ).toEqual([
      "EXPIRED:GUARDIAN:false",
      "CANCELLED:MOTHER:false",
      "CANCELLED:FATHER:false",
    ]);
    expect(
      expiredJson.nonActiveLinks
        .filter((n) => n.maskedTarget === "un***@example.test")
        .map((n) => `${n.state}:${n.relationshipType}:${n.invitationId !== null}`),
    ).toEqual([
      "EXPIRED:GUARDIAN:false",
      "CANCELLED:MOTHER:false",
      "CANCELLED:FATHER:false",
    ]);
  } finally {
    await parentCtx.close().catch(() => undefined);
    await matchedStudentCtx.close().catch(() => undefined);
    await lateRecipientCtx.close().catch(() => undefined);
    await bystanderCtx.close().catch(() => undefined);

    if (createdUserIds.length > 0) {
      await withDb(async (client) => {
        await client.query(`delete from audit_logs where actor_user_id = any($1) or entity_id = any($1)`, [createdUserIds]);
        await client.query(`delete from parent_link_invitation where parent_user_id = any($1) or student_user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from parent_student_link where parent_user_id = any($1) or student_user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from notifications where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from auth_session_assurance where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from session where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from account where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from persona_membership where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from user_profile where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from "user" where id = any($1::text[])`, [createdUserIds]);
      }).catch(() => undefined);
    }
  }
});

test("Phase 02 E2E policy: LEGACY_UNREVIEWED keeps existing care reads/docs/messaging while new care requests require a verified link", async ({
  browser,
}, testInfo) => {
  const origin = testInfo.project.use.baseURL ?? "http://127.0.0.1:3100";
  const suffix = crypto.randomUUID().slice(0, 8);
  const password = "Phase02!Password#2026";

  const legacyParentCtx = await browser.newContext({ baseURL: origin });
  const verifiedParentCtx = await browser.newContext({ baseURL: origin });
  const legacyChildCtx = await browser.newContext({ baseURL: origin });
  const verifiedChildCtx = await browser.newContext({ baseURL: origin });
  const oldSpecCtx = await browser.newContext({ baseURL: origin });
  const newSpecCtx = await browser.newContext({ baseURL: origin });

  const createdUserIds: string[] = [];
  let docObjectKey: string | null = null;

  try {
    const legacyParentId = await signUpAndSeedUser(legacyParentCtx, origin, {
      name: "Parent Historique",
      email: `p2-legacy-parent-${suffix}@example.test`,
      password,
      persona: "PARENT",
    });
    const verifiedParentId = await signUpAndSeedUser(verifiedParentCtx, origin, {
      name: "Parent Vérifié",
      email: `p2-verified-parent-${suffix}@example.test`,
      password,
      persona: "PARENT",
    });
    const legacyChildId = await signUpAndSeedUser(legacyChildCtx, origin, {
      name: "Enfant Historique",
      email: `p2-legacy-child-${suffix}@example.test`,
      password,
      persona: "STUDENT",
    });
    const verifiedChildId = await signUpAndSeedUser(verifiedChildCtx, origin, {
      name: "Enfant Vérifié",
      email: `p2-verified-child-${suffix}@example.test`,
      password,
      persona: "STUDENT",
    });
    const oldSpecId = await signUpAndSeedUser(oldSpecCtx, origin, {
      name: "Dr. Ancien",
      email: `p2-old-spec-${suffix}@example.test`,
      password,
      persona: "SPECIALIST",
    });
    const newSpecId = await signUpAndSeedUser(newSpecCtx, origin, {
      name: "Dr. Nouveau",
      email: `p2-new-spec-${suffix}@example.test`,
      password,
      persona: "SPECIALIST",
    });

    createdUserIds.push(
      legacyParentId,
      verifiedParentId,
      legacyChildId,
      verifiedChildId,
      oldSpecId,
      newSpecId,
    );

    const seeded = await withDb(async (client) => {
      const sameChildVerifiedLinkId = crypto.randomUUID();
      const verifiedOtherLinkId = crypto.randomUUID();
      await client.query(
        `insert into parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, verified_at, created_by, created_at, updated_at)
         values ($1, $2, $3, 'MOTHER', 'ACTIVE', 'LEGACY_BACKFILL', 'LEGACY_UNREVIEWED', null, $2, now(), now()),
                ($4, $5, $3, 'FATHER', 'ACTIVE', 'EXISTING_ACCOUNT', 'VERIFIED_BY_STUDENT', now(), $3, now(), now()),
                ($6, $5, $7, 'FATHER', 'ACTIVE', 'EXISTING_ACCOUNT', 'VERIFIED_BY_STUDENT', now(), $7, now(), now())`,
        [
          crypto.randomUUID(),
          legacyParentId,
          legacyChildId,
          sameChildVerifiedLinkId,
          verifiedParentId,
          verifiedOtherLinkId,
          verifiedChildId,
        ],
      );

      const assignmentId = crypto.randomUUID();
      await client.query(
        `insert into specialist_student_assignment (id, specialist_user_id, student_user_id, requested_by_user_id, status, requires_verified_parent, consent_accepted_at, consent_version, start_date, created_by, created_at, updated_at)
         values ($1, $2, $3, $4, 'ACTIVE', false, now(), 'v1.0', now(), $4, now(), now())`,
        [assignmentId, oldSpecId, legacyChildId, legacyParentId],
      );

      const convId = crypto.randomUUID();
      await client.query(
        `insert into care_conversation (id, specialist_user_id, student_user_id, care_relationship_id, status, created_at, updated_at)
         values ($1, $2, $3, $4, 'OPEN', now(), now())`,
        [convId, oldSpecId, legacyChildId, assignmentId],
      );
      await client.query(
        `insert into care_conversation_participant (id, conversation_id, user_id, role, created_at)
         values ($1, $2, $3, 'PARENT', now()), ($4, $2, $5, 'SPECIALIST', now())`,
        [crypto.randomUUID(), convId, legacyParentId, crypto.randomUUID(), oldSpecId],
      );

      await client.query(
        `insert into specialist_session_note (id, assignment_id, specialist_user_id, student_id, title, content, visibility, session_date, is_addendum, created_at, updated_at)
         values ($1, $2, $3, $4, 'Note Historique', 'Contenu existant.', 'SHARED', now(), false, now(), now())`,
        [crypto.randomUUID(), assignmentId, oldSpecId, legacyChildId],
      );

      const docId = crypto.randomUUID();
      const key = `care/${legacyChildId}/legacy-e2e-${suffix}.pdf`;
      const pdfBytes = Buffer.from(`%PDF-1.4\n% ANEI Phase 02 Legacy Preserved Bytes ${suffix}\n`, "utf8");
      const { client: s3, bucket } = createIsolatedS3Client();
      try {
        await s3.send(new CreateBucketCommand({ Bucket: bucket }));
      } catch {
        // Bucket already exists
      }
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: pdfBytes,
          ContentType: "application/pdf",
        }),
      );
      await client.query(
        `insert into care_document (id, assignment_id, student_id, uploaded_by_user_id, file_name, object_key, mime_type, size_bytes, title, document_type, visibility, created_at)
         values ($1, $2, $3, $4, 'legacy-e2e.pdf', $5, 'application/pdf', $6, 'Bilan Legacy E2E', 'ASSESSMENT', 'SHARED', now())`,
        [docId, assignmentId, legacyChildId, oldSpecId, key, pdfBytes.length],
      );

      return { convId, docId, key, pdfBytes, verifiedOtherLinkId };
    });

    docObjectKey = seeded.key;

    // 1. Existing access preserved for LEGACY_UNREVIEWED parent
    const notesRes = await legacyParentCtx.request.get(`${origin}/api/care/children/${legacyChildId}/notes`);
    expect(notesRes.status()).toBe(200);
    const docsRes = await legacyParentCtx.request.get(`${origin}/api/care/children/${legacyChildId}/documents`);
    expect(docsRes.status()).toBe(200);

    const downloadRes = await legacyParentCtx.request.get(
      `${origin}/api/care/documents/${seeded.docId}/download?raw=1`,
    );
    expect(downloadRes.status()).toBe(200);
    expect(Buffer.from(await downloadRes.body()).equals(seeded.pdfBytes)).toBe(true);

    const msgRes = await legacyParentCtx.request.post(
      `${origin}/api/care/conversations/${seeded.convId}/messages`,
      {
        headers: { Origin: origin, "Content-Type": "application/json" },
        data: { content: "Message de suivi existant." },
      },
    );
    expect(msgRes.status()).toBe(201);

    // 2. NEW child-data access request is denied with 403 VERIFIED_FAMILY_LINK_REQUIRED for LEGACY_UNREVIEWED
    const deniedCareReq = await legacyParentCtx.request.post(`${origin}/api/care/relationships/request`, {
      headers: { Origin: origin, "Content-Type": "application/json" },
      data: {
        specialistUserId: newSpecId,
        studentUserId: legacyChildId,
        consentAccepted: true,
        requestMessage: "Nouvelle demande sur lien historique",
      },
    });
    expect(deniedCareReq.status()).toBe(403);
    expect(((await deniedCareReq.json()) as { error: string }).error).toBe(
      "VERIFIED_FAMILY_LINK_REQUIRED",
    );

    // 3. Verified co-guardian on the SAME child requests + specialist accepts -> LEGACY_UNREVIEWED is excluded across conversation, notes, docs
    const sameChildCareReq = await verifiedParentCtx.request.post(`${origin}/api/care/relationships/request`, {
      headers: { Origin: origin, "Content-Type": "application/json" },
      data: {
        specialistUserId: newSpecId,
        studentUserId: legacyChildId,
        consentAccepted: true,
        requestMessage: "Nouvelle demande sur enfant co-lié",
      },
    });
    expect(sameChildCareReq.status()).toBe(201);
    const { id: newRelId } = (await sameChildCareReq.json()) as { id: string };

    const acceptSameChildRes = await newSpecCtx.request.post(
      `${origin}/api/care/relationships/${newRelId}/accept`,
      { headers: { Origin: origin } },
    );
    expect(acceptSameChildRes.status()).toBe(200);
    const { conversationId: newConvId } = (await acceptSameChildRes.json()) as { conversationId: string };

    // Add a shared note via real HTTP + shared document on the verified-only relationship
    const newNoteRes = await newSpecCtx.request.post(`${origin}/api/care/notes`, {
      headers: { Origin: origin, "Content-Type": "application/json" },
      data: {
        assignmentId: newRelId,
        title: "Note Exclusif Vérifié",
        content: "Observation réservée au tuteur vérifié.",
        visibility: "SHARED",
        sessionDate: new Date().toISOString(),
      },
    });
    expect(newNoteRes.status()).toBe(201);

    const newDocId = await withDb(async (client) => {
      const id = crypto.randomUUID();
      await client.query(
        `insert into care_document (id, assignment_id, student_id, uploaded_by_user_id, file_name, object_key, mime_type, size_bytes, title, document_type, visibility, created_at)
         values ($1, $2, $3, $4, 'verified-e2e.pdf', $5, 'application/pdf', 120, 'Bilan Vérifié E2E', 'ASSESSMENT', 'SHARED', now())`,
        [id, newRelId, legacyChildId, newSpecId, seeded.key],
      );
      return id;
    });

    // Legacy co-guardian MUST NOT see the new conversation, messages, shared note, or shared doc download
    expect(
      (await legacyParentCtx.request.get(`${origin}/api/care/conversations/${newConvId}/messages`)).status(),
    ).toBe(404);
    expect(
      (
        await legacyParentCtx.request.post(`${origin}/api/care/conversations/${newConvId}/messages`, {
          headers: { Origin: origin, "Content-Type": "application/json" },
          data: { content: "Intrus sur nouvelle conversation" },
        })
      ).status(),
    ).toBe(403);
    expect(
      (await legacyParentCtx.request.get(`${origin}/api/care/documents/${newDocId}/download?raw=1`)).status(),
    ).toBe(403);

    const legacyNotesAfter = (await (
      await legacyParentCtx.request.get(`${origin}/api/care/children/${legacyChildId}/notes`)
    ).json()) as { notes: Array<{ title: string }> };
    expect(legacyNotesAfter.notes.map((n) => n.title)).toEqual(["Note Historique"]);

    const verifiedNotesAfter = (await (
      await verifiedParentCtx.request.get(`${origin}/api/care/children/${legacyChildId}/notes`)
    ).json()) as { notes: Array<{ title: string }> };
    expect(verifiedNotesAfter.notes.map((n) => n.title)).toContain("Note Exclusif Vérifié");

    // 4. Verified parent requests care on verifiedChildId -> student revokes link -> specialist accept fails 409 REQUEST_AUTHORIZATION_REVOKED
    const allowedCareReq = await verifiedParentCtx.request.post(`${origin}/api/care/relationships/request`, {
      headers: { Origin: origin, "Content-Type": "application/json" },
      data: {
        specialistUserId: newSpecId,
        studentUserId: verifiedChildId,
        consentAccepted: true,
        requestMessage: "Demande révoquée avant acceptation",
      },
    });
    expect(allowedCareReq.status()).toBe(201);
    const { id: revokedReqId } = (await allowedCareReq.json()) as { id: string };

    const revokeRes = await verifiedChildCtx.request.delete(
      `${origin}/api/account/parent-links/${seeded.verifiedOtherLinkId}`,
      { headers: { Origin: origin } },
    );
    expect(revokeRes.status()).toBe(200);

    const acceptRevokedRes = await newSpecCtx.request.post(
      `${origin}/api/care/relationships/${revokedReqId}/accept`,
      { headers: { Origin: origin } },
    );
    expect(acceptRevokedRes.status()).toBe(409);
    const acceptRevokedJson = (await acceptRevokedRes.json()) as {
      error: string;
      currentStatus: string;
    };
    expect(acceptRevokedJson.error).toBe("REQUEST_AUTHORIZATION_REVOKED");
    expect(acceptRevokedJson.currentStatus).toBe("CANCELLED");

    await withDb(async (client) => {
      const { rows: convs } = await client.query(
        `select id from care_conversation where care_relationship_id = $1`,
        [revokedReqId],
      );
      expect(convs.length).toBe(0);
    });
  } finally {
    if (docObjectKey) {
      const { client: s3, bucket } = createIsolatedS3Client();
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: docObjectKey })).catch(() => undefined);
    }
    await legacyParentCtx.close().catch(() => undefined);
    await verifiedParentCtx.close().catch(() => undefined);
    await legacyChildCtx.close().catch(() => undefined);
    await verifiedChildCtx.close().catch(() => undefined);
    await oldSpecCtx.close().catch(() => undefined);
    await newSpecCtx.close().catch(() => undefined);

    if (createdUserIds.length > 0) {
      await withDb(async (client) => {
        await client.query(`delete from audit_logs where actor_user_id = any($1) or entity_id = any($1)`, [createdUserIds]);
        await client.query(`delete from care_access_log where actor_user_id = any($1) or student_id = any($1)`, [createdUserIds]);
        await client.query(`delete from care_message where sender_user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from care_conversation_participant where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from care_conversation where specialist_user_id = any($1) or student_user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from specialist_session_note where specialist_user_id = any($1) or student_id = any($1)`, [createdUserIds]);
        await client.query(`delete from care_document where uploaded_by_user_id = any($1) or student_id = any($1)`, [createdUserIds]);
        await client.query(`delete from specialist_student_assignment where specialist_user_id = any($1) or student_user_id = any($1) or created_by = any($1)`, [createdUserIds]);
        await client.query(`delete from parent_link_invitation where parent_user_id = any($1) or student_user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from parent_student_link where parent_user_id = any($1) or student_user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from notifications where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from auth_session_assurance where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from session where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from account where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from persona_membership where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from user_profile where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from "user" where id = any($1::text[])`, [createdUserIds]);
      }).catch(() => undefined);
    }
  }
});

test("Phase 03 E2E: enforces appointment ownership independently of verification across CRM reassignment, direct SQL contact changes, explicit first association, /parent, /parent/enfants, and care-team API", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const origin = baseURL ?? "http://localhost:3100";
  const suffix = crypto.randomUUID().slice(0, 8);
  const password = `TestPass!${suffix}#9`;

  const adminCtx = await browser.newContext();
  const legacyParentCtx = await browser.newContext();
  const verifiedParentCtx = await browser.newContext();
  const childCtx = await browser.newContext();
  const otherChildCtx = await browser.newContext();
  const oldAvsCtx = await browser.newContext();
  const newAvsCtx = await browser.newContext();
  const oldApptAssigneeCtx = await browser.newContext();
  const newApptAssigneeCtx = await browser.newContext();
  const unlinkedAssigneeCtx = await browser.newContext();
  const reassignedAssigneeCtx = await browser.newContext();
  const sqlReassignedAssigneeCtx = await browser.newContext();

  const createdUserIds: string[] = [];
  const createdOrgIds: string[] = [];

  try {
    const adminId = await signUpAndSeedUser(adminCtx, origin, {
      name: `Admin Crm ${suffix}`,
      email: `p3-adm-${suffix}@example.test`,
      password,
    });
    const legacyParentId = await signUpAndSeedUser(legacyParentCtx, origin, {
      name: `Yassine Legacy ${suffix}`,
      email: `p3-leg-${suffix}@example.test`,
      password,
      persona: "PARENT",
    });
    const verifiedParentId = await signUpAndSeedUser(verifiedParentCtx, origin, {
      name: `Sonia Verifiee ${suffix}`,
      email: `p3-ver-${suffix}@example.test`,
      password,
      persona: "PARENT",
    });
    const childId = await signUpAndSeedUser(childCtx, origin, {
      name: `Lina Eleve ${suffix}`,
      email: `p3-child-${suffix}@example.test`,
      password,
      persona: "STUDENT",
    });
    const otherChildId = await signUpAndSeedUser(otherChildCtx, origin, {
      name: `Sami Autre ${suffix}`,
      email: `p3-other-${suffix}@example.test`,
      password,
      persona: "STUDENT",
    });
    const oldAvsId = await signUpAndSeedUser(oldAvsCtx, origin, {
      name: `Ines OldAvs ${suffix}`,
      email: `p3-oavs-${suffix}@example.test`,
      password,
      persona: "AVS",
    });
    const newAvsId = await signUpAndSeedUser(newAvsCtx, origin, {
      name: `Karim NewAvs ${suffix}`,
      email: `p3-navs-${suffix}@example.test`,
      password,
      persona: "AVS",
    });
    const oldSpecId = await signUpAndSeedUser(oldApptAssigneeCtx, origin, {
      name: `Dr OldSpec ${suffix}`,
      email: `p3-ospec-${suffix}@example.test`,
      password,
      persona: "SPECIALIST",
    });
    const newSpecId = await signUpAndSeedUser(newApptAssigneeCtx, origin, {
      name: `Dr NewSpec ${suffix}`,
      email: `p3-nspec-${suffix}@example.test`,
      password,
      persona: "SPECIALIST",
    });
    const unlinkedSpecId = await signUpAndSeedUser(unlinkedAssigneeCtx, origin, {
      name: `Dr UnlinkedSpec ${suffix}`,
      email: `p3-uspec-${suffix}@example.test`,
      password,
      persona: "SPECIALIST",
    });
    const reassignedSpecId = await signUpAndSeedUser(reassignedAssigneeCtx, origin, {
      name: `Dr ReassignedSpec ${suffix}`,
      email: `p3-rspec-${suffix}@example.test`,
      password,
      persona: "SPECIALIST",
    });
    const sqlReassignedSpecId = await signUpAndSeedUser(sqlReassignedAssigneeCtx, origin, {
      name: `Dr SqlSpec ${suffix}`,
      email: `p3-sspec-${suffix}@example.test`,
      password,
      persona: "SPECIALIST",
    });

    createdUserIds.push(
      adminId,
      legacyParentId,
      verifiedParentId,
      childId,
      otherChildId,
      oldAvsId,
      newAvsId,
      oldSpecId,
      newSpecId,
      unlinkedSpecId,
      reassignedSpecId,
      sqlReassignedSpecId,
    );

    const orgId = crypto.randomUUID();
    const orgUnlinkedId = crypto.randomUUID();
    const orgReassignedId = crypto.randomUUID();
    const orgSqlReassignedId = crypto.randomUUID();
    createdOrgIds.push(orgId, orgUnlinkedId, orgReassignedId, orgSqlReassignedId);

    const contactId = crypto.randomUUID();
    const unlinkedContactId = crypto.randomUUID();
    const reassignedContactId = crypto.randomUUID();
    const sqlReassignedContactId = crypto.randomUUID();
    const oldAvsAssignId = crypto.randomUUID();
    const newAvsAssignId = crypto.randomUUID();
    const oldSpecAssignId = crypto.randomUUID();
    const unlinkedSpecAssignId = crypto.randomUUID();
    const reassignedSpecAssignId = crypto.randomUUID();
    const sqlReassignedSpecAssignId = crypto.randomUUID();
    const newSpecAssignId = crypto.randomUUID();
    const oldApptId = crypto.randomUUID();
    const unlinkedApptId = crypto.randomUUID();
    const reassignedApptId = crypto.randomUUID();
    const sqlReassignedApptId = crypto.randomUUID();
    const newApptId = crypto.randomUUID();

    const oldMeetingUrl = `https://meet.jit.si/p3-est-${suffix}`;
    const unlinkedMeetingUrl = `https://meet.jit.si/p3-unlinked-${suffix}`;
    const reassignedMeetingUrl = `https://meet.jit.si/p3-reassigned-${suffix}`;
    const sqlReassignedMeetingUrl = `https://meet.jit.si/p3-sql-reassigned-${suffix}`;
    const newMeetingUrl = `https://meet.jit.si/p3-new-${suffix}`;

    await withDb(async (client) => {
      await client.query(`update "user" set role = 'ADMIN' where id = $1`, [adminId]);
      await client.query(
        `insert into admin_staff_role (user_id, role) values ($1, 'SUPPORT') on conflict do nothing`,
        [adminId],
      );
      await client.query(
        `insert into organization (id, name, slug, status, created_at, updated_at)
         values
           ($1, $2, $3, 'ACTIVE', now(), now()),
           ($4, $5, $6, 'ACTIVE', now(), now()),
           ($7, $8, $9, 'ACTIVE', now(), now()),
           ($10, $11, $12, 'ACTIVE', now(), now())`,
        [
          orgId,
          `Org Phase 3 ${suffix}`,
          `p3-e2e-org-${suffix}`,
          orgUnlinkedId,
          `Org Phase 3 Unlinked ${suffix}`,
          `p3-e2e-uorg-${suffix}`,
          orgReassignedId,
          `Org Phase 3 Reassigned ${suffix}`,
          `p3-e2e-rorg-${suffix}`,
          orgSqlReassignedId,
          `Org Phase 3 SqlReassigned ${suffix}`,
          `p3-e2e-sorg-${suffix}`,
        ],
      );
      await client.query(
        `insert into crm_contact (id, organization_id, linked_user_id, first_name, last_name, status, created_by_user_id, created_at, updated_at)
         values
           ($1, $2, $3, 'Lina', 'Eleve', 'ACTIVE', $4, now(), now()),
           ($5, $6, null, 'Contact', 'Unlinked', 'ACTIVE', $4, now(), now()),
           ($7, $8, $9, 'Contact', 'Reassigned', 'ACTIVE', $4, now(), now()),
           ($10, $11, $9, 'Contact', 'SqlReassigned', 'ACTIVE', $4, now(), now())`,
        [
          contactId,
          orgId,
          childId,
          oldSpecId,
          unlinkedContactId,
          orgUnlinkedId,
          reassignedContactId,
          orgReassignedId,
          otherChildId,
          sqlReassignedContactId,
          orgSqlReassignedId,
        ],
      );
      await client.query(
        `insert into parent_student_link (id, parent_user_id, student_user_id, relationship_type, status, link_origin, verification_status, verified_at, created_by, created_at, updated_at)
         values
           ($1, $2, $3, 'MOTHER', 'ACTIVE', 'LEGACY_BACKFILL', 'LEGACY_UNREVIEWED', null, $2, now(), now()),
           ($4, $5, $3, 'FATHER', 'ACTIVE', 'EXISTING_ACCOUNT', 'VERIFIED_BY_STUDENT', now(), $3, now(), now())`,
        [crypto.randomUUID(), legacyParentId, childId, crypto.randomUUID(), verifiedParentId],
      );

      // Pre-cutover AVS (false) and post-cutover AVS (true)
      await client.query(
        `insert into avs_student_assignment (id, avs_user_id, student_user_id, status, requires_verified_parent, start_date, created_by, created_at, updated_at)
         values
           ($1, $2, $3, 'ACTIVE', false, now(), $4, now(), now()),
           ($5, $6, $3, 'ACTIVE', true, now(), $4, now(), now())`,
        [oldAvsAssignId, oldAvsId, childId, legacyParentId, newAvsAssignId, newAvsId],
      );

      // Specialist assignments on childId so care-team API exposes each specialist's nextAppointment + meetingUrl
      await client.query(
        `insert into specialist_student_assignment
           (id, specialist_user_id, student_user_id, requested_by_user_id, status, requires_verified_parent, consent_accepted_at, consent_version, start_date, created_by, created_at, updated_at)
         values
           ($1, $2, $3, $4, 'ACTIVE', false, now(), 'v1.0', now(), $4, now(), now()),
           ($5, $6, $3, $4, 'ACTIVE', false, now(), 'v1.0', now(), $4, now(), now()),
           ($7, $8, $3, $4, 'ACTIVE', false, now(), 'v1.0', now(), $4, now(), now()),
           ($9, $10, $3, $4, 'ACTIVE', false, now(), 'v1.0', now(), $4, now(), now()),
           ($11, $12, $3, $13, 'ACTIVE', true, now(), 'v1.0', now(), $13, now(), now())`,
        [
          oldSpecAssignId,
          oldSpecId,
          childId,
          legacyParentId,
          unlinkedSpecAssignId,
          unlinkedSpecId,
          reassignedSpecAssignId,
          reassignedSpecId,
          sqlReassignedSpecAssignId,
          sqlReassignedSpecId,
          newSpecAssignId,
          newSpecId,
          verifiedParentId,
        ],
      );

      const plus5dStart = new Date(Date.now() + 120 * 60 * 60 * 1000);
      const plus5dEnd = new Date(plus5dStart.getTime() + 45 * 60 * 1000);
      const plus4dStart = new Date(Date.now() + 96 * 60 * 60 * 1000);
      const plus4dEnd = new Date(plus4dStart.getTime() + 45 * 60 * 1000);
      const plus3dStart = new Date(Date.now() + 72 * 60 * 60 * 1000);
      const plus3dEnd = new Date(plus3dStart.getTime() + 45 * 60 * 1000);
      const plus2dStart = new Date(Date.now() + 48 * 60 * 60 * 1000);
      const plus2dEnd = new Date(plus2dStart.getTime() + 45 * 60 * 1000);
      const plus1dStart = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const plus1dEnd = new Date(plus1dStart.getTime() + 45 * 60 * 1000);

      // Dates sorted: +1d (reassigned from otherChild via CRM), +2d (sqlReassigned from otherChild), +3d (new post-cutover on childId), +4d (unlinked->first-associated on childId), +5d (established on childId)
      await client.query(
        `insert into appointment (id, organization_id, contact_id, assigned_to_user_id, created_by_user_id, type, start_at, end_at, status, meeting_url, requires_verified_parent, student_user_id, created_at, updated_at)
         values
           ($1, $2, $3, $4, $4, 'FOLLOW_UP', $5, $6, 'SCHEDULED', $7, false, $8, now(), now()),
           ($9, $10, $11, $12, $4, 'FOLLOW_UP', $13, $14, 'SCHEDULED', $15, true, null, now(), now()),
           ($16, $17, $18, $19, $4, 'FOLLOW_UP', $20, $21, 'SCHEDULED', $22, false, $23, now(), now()),
           ($24, $25, $26, $27, $4, 'FOLLOW_UP', $28, $29, 'SCHEDULED', $30, false, $23, now(), now()),
           ($31, $2, $3, $32, $32, 'ASSESSMENT', $33, $34, 'CONFIRMED', $35, true, $8, now(), now())`,
        [
          oldApptId,
          orgId,
          contactId,
          oldSpecId,
          plus5dStart,
          plus5dEnd,
          oldMeetingUrl,
          childId,
          unlinkedApptId,
          orgUnlinkedId,
          unlinkedContactId,
          unlinkedSpecId,
          plus4dStart,
          plus4dEnd,
          unlinkedMeetingUrl,
          sqlReassignedApptId,
          orgSqlReassignedId,
          sqlReassignedContactId,
          sqlReassignedSpecId,
          plus2dStart,
          plus2dEnd,
          sqlReassignedMeetingUrl,
          otherChildId,
          reassignedApptId,
          orgReassignedId,
          reassignedContactId,
          reassignedSpecId,
          plus1dStart,
          plus1dEnd,
          reassignedMeetingUrl,
          newApptId,
          newSpecId,
          plus3dStart,
          plus3dEnd,
          newMeetingUrl,
        ],
      );
    });

    // Real-HTTP explicit first association on unlinkedContactId (null -> childId)
    const linkUnlRes = await adminCtx.request.post(`${origin}/api/admin/crm/contacts/${unlinkedContactId}/link`, {
      headers: { Origin: origin, "Content-Type": "application/json" },
      data: { organizationId: orgUnlinkedId, linkedUserId: childId },
    });
    expect(linkUnlRes.status()).toBe(200);

    // Real-HTTP CRM reassignment on reassignedContactId (otherChildId -> childId): must NOT transfer otherChildId's appointment!
    const reassignRes = await adminCtx.request.post(`${origin}/api/admin/crm/contacts/${reassignedContactId}/link`, {
      headers: { Origin: origin, "Content-Type": "application/json" },
      data: { organizationId: orgReassignedId, linkedUserId: childId },
    });
    expect(reassignRes.status()).toBe(200);

    // Direct SQL mutation on sqlReassignedContactId (otherChildId -> childId): must NOT transfer otherChildId's appointment!
    await withDb(async (client) => {
      await client.query(`update crm_contact set linked_user_id = $1 where id = $2`, [
        childId,
        sqlReassignedContactId,
      ]);
    });

    // 1. Care-team API isolation:
    // - LEGACY_UNREVIEWED sees ONLY pre-cutover assignments & ONLY own-child established appointment & meetingUrl
    const legacyTeamRes = await legacyParentCtx.request.get(`${origin}/api/care/children/${childId}/care-team`);
    expect(legacyTeamRes.status()).toBe(200);
    const legacyTeamJson = (await legacyTeamRes.json()) as {
      careTeam: Array<{
        assignmentId: string;
        specialist: { userId: string };
        nextAppointment: { id: string; meetingUrl: string | null } | null;
      }>;
    };
    expect(legacyTeamJson.careTeam.map((m) => m.assignmentId).sort()).toEqual(
      [
        oldAvsAssignId,
        oldSpecAssignId,
        reassignedSpecAssignId,
        sqlReassignedSpecAssignId,
        unlinkedSpecAssignId,
      ].sort(),
    );
    expect(
      legacyTeamJson.careTeam.find((m) => m.assignmentId === oldSpecAssignId)?.nextAppointment,
    ).toMatchObject({ id: oldApptId, meetingUrl: oldMeetingUrl });
    expect(legacyTeamJson.careTeam.find((m) => m.assignmentId === unlinkedSpecAssignId)?.nextAppointment).toBeNull();
    expect(legacyTeamJson.careTeam.find((m) => m.assignmentId === reassignedSpecAssignId)?.nextAppointment).toBeNull();
    expect(
      legacyTeamJson.careTeam.find((m) => m.assignmentId === sqlReassignedSpecAssignId)?.nextAppointment,
    ).toBeNull();

    // - VERIFIED_BY_STUDENT sees ALL assignments & own/first-associated appointments, and is DENIED otherChild's reassigned appointments!
    const verifiedTeamRes = await verifiedParentCtx.request.get(`${origin}/api/care/children/${childId}/care-team`);
    expect(verifiedTeamRes.status()).toBe(200);
    const verifiedTeamJson = (await verifiedTeamRes.json()) as {
      careTeam: Array<{
        assignmentId: string;
        specialist: { userId: string };
        nextAppointment: { id: string; meetingUrl: string | null } | null;
      }>;
    };
    expect(verifiedTeamJson.careTeam.map((m) => m.assignmentId).sort()).toEqual(
      [
        newAvsAssignId,
        newSpecAssignId,
        oldAvsAssignId,
        oldSpecAssignId,
        reassignedSpecAssignId,
        sqlReassignedSpecAssignId,
        unlinkedSpecAssignId,
      ].sort(),
    );
    expect(
      verifiedTeamJson.careTeam.find((m) => m.assignmentId === oldSpecAssignId)?.nextAppointment?.meetingUrl,
    ).toBe(oldMeetingUrl);
    expect(
      verifiedTeamJson.careTeam.find((m) => m.assignmentId === unlinkedSpecAssignId)?.nextAppointment?.meetingUrl,
    ).toBe(unlinkedMeetingUrl);
    expect(
      verifiedTeamJson.careTeam.find((m) => m.assignmentId === newSpecAssignId)?.nextAppointment?.meetingUrl,
    ).toBe(newMeetingUrl);
    expect(
      verifiedTeamJson.careTeam.find((m) => m.assignmentId === reassignedSpecAssignId)?.nextAppointment,
    ).toBeNull();
    expect(
      verifiedTeamJson.careTeam.find((m) => m.assignmentId === sqlReassignedSpecAssignId)?.nextAppointment,
    ).toBeNull();

    // 2. /fr/parent & /ar/parent UI verification (including meetingUrl visibility) + RTL + overflow check
    const legacyPage = await legacyParentCtx.newPage();
    await legacyPage.goto("/fr/parent", { waitUntil: "load" });
    await expect(legacyPage.getByText(`Lina Eleve ${suffix}`)).toBeVisible();
    await expect(legacyPage.getByText("Lien historique · Vérification requise")).toBeVisible();
    await expect(legacyPage.getByText(`Dr OldSpec ${suffix}`).first()).toBeVisible();
    await expect(legacyPage.locator(`a[href="${oldMeetingUrl}"]`)).toBeVisible();
    await expect(legacyPage.getByText(`Dr NewSpec ${suffix}`)).toHaveCount(0);
    await expect(legacyPage.locator(`a[href="${unlinkedMeetingUrl}"]`)).toHaveCount(0);
    await expect(legacyPage.locator(`a[href="${reassignedMeetingUrl}"]`)).toHaveCount(0);
    await expect(legacyPage.locator(`a[href="${sqlReassignedMeetingUrl}"]`)).toHaveCount(0);
    await expect(legacyPage.locator(`a[href="${newMeetingUrl}"]`)).toHaveCount(0);
    await maybeCapture(legacyPage, "phase03_legacy_parent_fr_desktop.png");
    await assertNoHorizontalOverflow(legacyPage, "/fr/parent");

    await legacyPage.goto("/ar/parent", { waitUntil: "load" });
    await expect(legacyPage.getByText("رابط قديم · وصول محدود")).toBeVisible();
    await expect(legacyPage.getByText(`Dr OldSpec ${suffix}`).first()).toBeVisible();
    await expect(legacyPage.locator(`a[href="${oldMeetingUrl}"]`)).toBeVisible();
    await expect(legacyPage.getByText(`Dr NewSpec ${suffix}`)).toHaveCount(0);
    await expect(legacyPage.locator(`a[href="${unlinkedMeetingUrl}"]`)).toHaveCount(0);
    await expect(legacyPage.locator(`a[href="${reassignedMeetingUrl}"]`)).toHaveCount(0);
    await expect(legacyPage.locator(`a[href="${sqlReassignedMeetingUrl}"]`)).toHaveCount(0);
    await maybeCapture(legacyPage, "phase03_legacy_parent_ar_desktop.png");
    await assertNoHorizontalOverflow(legacyPage, "/ar/parent");

    // 3. /fr/parent/enfants UI isolation
    await legacyPage.goto("/fr/parent/enfants", { waitUntil: "load" });
    await expect(legacyPage.getByText("Lien historique · Accès limité")).toBeVisible();
    await legacyPage.getByRole("button", { name: /Équipe de suivi & AVS/i }).click();
    await expect(legacyPage.getByText(`Ines OldAvs ${suffix}`)).toBeVisible();
    await expect(legacyPage.locator(`a[href="${oldMeetingUrl}"]`)).toBeVisible();
    await expect(legacyPage.getByText(`Karim NewAvs ${suffix}`)).toHaveCount(0);
    await expect(legacyPage.locator(`a[href="${unlinkedMeetingUrl}"]`)).toHaveCount(0);
    await expect(legacyPage.locator(`a[href="${reassignedMeetingUrl}"]`)).toHaveCount(0);
    await expect(legacyPage.locator(`a[href="${sqlReassignedMeetingUrl}"]`)).toHaveCount(0);
    await maybeCapture(legacyPage, "phase03_legacy_enfants_fr_desktop.png");

    await legacyPage.setViewportSize({ width: 375, height: 812 });
    await legacyPage.goto("/fr/parent", { waitUntil: "load" });
    await expect(legacyPage.getByText("Lien historique · Vérification requise")).toBeVisible();
    await maybeCapture(legacyPage, "phase03_legacy_parent_fr_mobile.png");

    // 4. Verified parent sees Dr NewSpec (+3d) + newMeetingUrl on /fr/parent AND first-associated unlinkedMeetingUrl on /fr/parent/enfants,
    // while NEVER seeing otherChild's +1d CRM-reassigned or +2d SQL-reassigned appointments/meetingUrls!
    const verifiedPage = await verifiedParentCtx.newPage();
    await verifiedPage.goto("/fr/parent", { waitUntil: "load" });
    await expect(verifiedPage.getByText("PPS Actif", { exact: true })).toBeVisible();
    await expect(verifiedPage.getByText(`Dr NewSpec ${suffix}`).first()).toBeVisible();
    await expect(verifiedPage.locator(`a[href="${newMeetingUrl}"]`)).toBeVisible();
    await expect(verifiedPage.locator(`a[href="${reassignedMeetingUrl}"]`)).toHaveCount(0);
    await expect(verifiedPage.locator(`a[href="${sqlReassignedMeetingUrl}"]`)).toHaveCount(0);
    await maybeCapture(verifiedPage, "phase03_verified_parent_fr_desktop.png");

    await verifiedPage.goto("/fr/parent/enfants", { waitUntil: "load" });
    await expect(verifiedPage.getByText(`Lina Eleve ${suffix}`)).toBeVisible();
    await verifiedPage.getByRole("button", { name: /Équipe de suivi & AVS/i }).click();
    await expect(verifiedPage.locator(`a[href="${oldMeetingUrl}"]`)).toBeVisible();
    await expect(verifiedPage.locator(`a[href="${unlinkedMeetingUrl}"]`)).toBeVisible();
    await expect(verifiedPage.locator(`a[href="${newMeetingUrl}"]`)).toBeVisible();
    await expect(verifiedPage.locator(`a[href="${reassignedMeetingUrl}"]`)).toHaveCount(0);
    await expect(verifiedPage.locator(`a[href="${sqlReassignedMeetingUrl}"]`)).toHaveCount(0);
    await maybeCapture(verifiedPage, "phase03_verified_enfants_fr_desktop.png");
  } finally {
    await adminCtx.close().catch(() => undefined);
    await legacyParentCtx.close().catch(() => undefined);
    await verifiedParentCtx.close().catch(() => undefined);
    await childCtx.close().catch(() => undefined);
    await otherChildCtx.close().catch(() => undefined);
    await oldAvsCtx.close().catch(() => undefined);
    await newAvsCtx.close().catch(() => undefined);
    await oldApptAssigneeCtx.close().catch(() => undefined);
    await newApptAssigneeCtx.close().catch(() => undefined);
    await unlinkedAssigneeCtx.close().catch(() => undefined);
    await reassignedAssigneeCtx.close().catch(() => undefined);
    await sqlReassignedAssigneeCtx.close().catch(() => undefined);

    await withDb(async (client) => {
      if (createdOrgIds.length > 0) {
        await client.query(`delete from organization where id = any($1::text[])`, [createdOrgIds]).catch(() => undefined);
      }
      if (createdUserIds.length > 0) {
        await client.query(`delete from audit_logs where actor_user_id = any($1) or entity_id = any($1)`, [createdUserIds]);
        await client.query(`delete from appointment where assigned_to_user_id = any($1) or created_by_user_id = any($1) or student_user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from avs_student_assignment where avs_user_id = any($1) or student_user_id = any($1) or created_by = any($1)`, [createdUserIds]);
        await client.query(`delete from specialist_student_assignment where specialist_user_id = any($1) or student_user_id = any($1) or created_by = any($1)`, [createdUserIds]);
        await client.query(`delete from parent_student_link where parent_user_id = any($1) or student_user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from notifications where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from auth_session_assurance where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from session where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from account where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from persona_membership where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from user_profile where user_id = any($1)`, [createdUserIds]);
        await client.query(`delete from "user" where id = any($1::text[])`, [createdUserIds]);
      }
    }).catch(() => undefined);
  }
});

