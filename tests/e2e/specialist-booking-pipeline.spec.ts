import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { Client } from "pg";
import { expect, test, type Page } from "@playwright/test";

const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
const databaseUrl = process.env.ANEI_SPECIALIST_TEST_DATABASE_URL;

async function signInAssured(page: Page, db: Client, origin: string, email: string, password: string) {
  const hex = randomUUID().replace(/-/g, "");
  const testIp = `2001:db8:${hex.slice(0, 4)}:${hex.slice(4, 8)}::1`;
  const response = await page.request.post("/api/auth/sign-in/email", {
    headers: { origin, "x-forwarded-for": testIp },
    data: { email, password },
  });
  expect(response.status()).toBe(200);
  const cookie = (await page.context().cookies()).find(item => item.name.includes("session_token"));
  expect(cookie).toBeDefined();
  const token = decodeURIComponent(cookie!.value).split(".")[0];
  await db.query(`INSERT INTO auth_session_assurance (id, session_id, user_id, method, verified_at, completed_at, expires_at, created_at, updated_at)
    SELECT $1, id, user_id, 'EMAIL', now(), now(), expires_at, now(), now() FROM session WHERE token=$2
    ON CONFLICT(session_id) DO NOTHING`, [randomUUID(), token]);
}

async function captureResponsive(page: Page, path: string, name: string) {
  const directory = process.env.ANEI_PIPELINE_QA_SCREENSHOTS;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  for (const locale of ["fr", "ar"]) {
    await page.goto(`/${locale}${path}`);
    await expect(page.locator("h1").first()).toBeVisible();
    for (const width of [375, 768, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 950 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (width === 375 || width === 1440) {
        await page.screenshot({ path: join(directory, `${name}-${locale}-${width}.png`), fullPage: true });
      }
    }
  }
}

test("specialist request persists with accurate payment state and rejects a duplicate", async ({ browser, page, baseURL, request }, testInfo) => {
  test.setTimeout(150_000);
  test.skip(!databaseUrl || !baseURL, "An explicit local test database and local browser URL are required.");
  if (!loopback.has(new URL(databaseUrl!).hostname) || !loopback.has(new URL(baseURL!).hostname)) {
    throw new Error("Specialist booking fixtures require loopback services.");
  }

  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  const id = randomUUID();
  const parentId = randomUUID();
  const practitionerId = randomUUID();
  const avsId = randomUUID();
  const practitionerEmail = `specialist-${practitionerId}@example.test`;
  const slug = `specialist-test-${id}`;
  const email = `specialist-test-${parentId}@example.test`;
  const password = `LocalTest!${randomUUID()}`;
  const origin = new URL(baseURL!).origin;
  try {
    await db.query(
      `INSERT INTO "user" (id,name,email,email_verified,profile_type,created_at,updated_at) VALUES ($1,'Test parent',$2,true,'parent',now(),now())`,
      [parentId, email],
    );
    await db.query(
      `INSERT INTO account (id,account_id,provider_id,user_id,password,created_at,updated_at) VALUES ($1,$2,'credential',$2,$3,now(),now())`,
      [randomUUID(), parentId, await hashPassword(password)],
    );
    await db.query(
      `INSERT INTO "user" (id,name,email,email_verified,profile_type,created_at,updated_at)
       VALUES ($1,'Test spécialiste',$2,true,'specialist',now(),now())`, [practitionerId, practitionerEmail],
    );
    await db.query(
      `INSERT INTO account (id,account_id,provider_id,user_id,password,created_at,updated_at)
       VALUES ($1,$2,'credential',$2,$3,now(),now())`, [randomUUID(), practitionerId, await hashPassword(password)],
    );
    await db.query(
      `INSERT INTO persona_membership (id,user_id,persona,status,is_primary,created_at,updated_at)
       VALUES ($1,$2,'SPECIALIST','ACTIVE',true,now(),now()), ($3,$4,'PARENT','ACTIVE',true,now(),now()), ($5,$2,'AVS','ACTIVE',false,now(),now())`,
      [randomUUID(), practitionerId, randomUUID(), parentId, randomUUID()],
    );
    await db.query(
      `INSERT INTO avs_profiles (id,slug,user_id,display_name,city_fr,city_ar,specialty_fr,specialty_ar, availability_fr,availability_ar,directory_type,category,
        in_person_price_millimes,online_visio_price_millimes,certified,verification_status,created_at,updated_at)
       VALUES ($1,$2,$3,'Test spécialiste','Tunis','تونس','Test orthophonie','تقويم النطق','Sur rendez-vous','بموعد','SPECIALIST','ORTHOPHONISTE',
        42500,38500,true,'CERTIFIED_ACTIVE',now(),now())`,
      [id, slug, practitionerId],
    );

    const anonymous = await request.post("/api/avs/bookings", { headers: { origin }, data: {} });
    expect(anonymous.status()).toBe(401);
    await signInAssured(page, db, origin, email, password);
    await page.goto("/fr/dashboard/etablissement");
    await expect(page).toHaveURL(/\/fr\/parent$/);
    await page.goto("/fr/specialistes?category=ORTHOPHONISTE&certified=true");
    await expect(page.getByRole("heading", { name: "Test spécialiste" })).toBeVisible();

    let inPersonPayload: Record<string, unknown> = {};
    const bookedIds: string[] = [];
    const isPhone = testInfo.project.name === "mobile-chromium";
    for (const online of [false, true]) {
      await page.goto(`/fr/specialistes/${slug}`);
      const dialog = page.getByRole("dialog");
      if (isPhone) {
        const stickyBar = page.getByTestId("booking-sticky-bar");
        await expect(stickyBar).toBeVisible();
        await stickyBar.getByRole("button").click();
        await expect(dialog.getByTestId("booking-step-format")).toBeVisible();
        if (online) {
          await dialog.getByTestId("booking-step-format").getByRole("button", { name: /En ligne \(Visioconférence\)/ }).click();
        }
        await dialog.getByTestId("booking-next-btn").click();
        await expect(dialog.getByTestId("booking-step-day")).toBeVisible();
        await dialog.getByTestId("booking-next-btn").click();
        await expect(dialog.getByTestId("booking-step-time")).toBeVisible();
        if (online) {
          await dialog.getByTestId("booking-step-time").getByRole("button").last().click();
        }
        await dialog.getByTestId("booking-next-btn").click();
      } else {
        const widget = page.locator(".specialist-booking-widget");
        if (online) {
          await widget.getByRole("button", { name: /En ligne \(Visioconférence\)/ }).click();
          await widget.locator(".anei-avs-time-options button").last().click();
        }
        await widget.getByTestId("booking-desktop-cta").click();
      }
      await expect(dialog.getByTestId("booking-step-child")).toBeVisible();
      await dialog.locator("#avs-booking-child-name").fill("Élève exemple");
      await dialog.locator("#avs-booking-child-needs").fill("Demande locale de test pour une consultation.");
      await dialog.getByTestId("booking-next-btn").click();
      await expect(dialog.getByTestId("booking-step-pay")).toBeVisible();
      await dialog.locator("#avs-booking-parent-phone").fill("+216 00000000");
      await expect(dialog.getByText("Frais de plateforme (15%)", { exact: true })).toBeVisible();

      const bookingRespPromise = page.waitForResponse(res => res.url().endsWith("/api/avs/bookings") && res.request().method() === "POST");
      const paymentRespPromise = page.waitForResponse(res => res.url().endsWith("/api/payments/create") && res.request().method() === "POST");
      await dialog.getByTestId("booking-pay-submit").click();
      const result = await bookingRespPromise;
      expect(result.status()).toBe(201);
      if (!online) inPersonPayload = result.request().postDataJSON();
      const booking = (await result.json()).booking;
      bookedIds.push(booking.id);
      expect(booking.paymentStatus).toBe("PENDING_PAYMENT");
      expect(booking.escrow).toBeNull();
      const paymentResp = await paymentRespPromise;
      if (paymentResp.ok()) {
        await page.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 15_000 });
      }
    }

    const duplicate = await page.request.post("/api/avs/bookings", { headers: { origin }, data: inPersonPayload! });
    expect(duplicate.status()).toBe(409);
    const requests = await page.request.get("/api/avs/bookings");
    expect(requests.status()).toBe(200);
    expect((await requests.json()).requests).toHaveLength(2);

    await db.query(`INSERT INTO avs_profiles (id,user_id,display_name,city_fr,city_ar,specialty_fr,specialty_ar,availability_fr,availability_ar,created_at,updated_at)
      VALUES ($1,$2,'Test AVS','Tunis','تونس','Accompagnement','المرافقة','Disponible','متاح',now(),now())`, [avsId, practitionerId]);
    const avsRequest = await page.request.post("/api/avs/bookings", { headers: { origin }, data: { ...inPersonPayload, avsProfileId: avsId, requestedTimeSlot: `${String(inPersonPayload.requestedTimeSlot).slice(0, 5)} - 1h` } });
    expect(avsRequest.status()).toBe(201);
    expect((await avsRequest.json()).booking.paymentStatus).toBe("PAY_ON_SITE");

    const practitioner = await browser.newPage({ baseURL });
    const [inPersonId, onlineId] = bookedIds;
    try {
      await signInAssured(practitioner, db, origin, practitionerEmail, password);
      await practitioner.goto("/fr/specialist/consultations");
      // Specialists are notified only once a booking hold is paid, and unpaid holds cannot be confirmed.
      await expect(practitioner.getByRole("link", { name: /Nouvelle demande de rendez-vous/ })).toHaveCount(0);
      await expect(practitioner.getByText("En attente de confirmation")).toHaveCount(0);
      await expect(practitioner.getByRole("button", { name: "Confirmer ce rendez-vous" })).toHaveCount(0);

      await practitioner.goto("/fr/avs/espace");
      await expect(practitioner.getByRole("link", { name: "Nouvelle demande de rendez-vous" })).toHaveCount(1);

      const rejected = await practitioner.request.patch(`/api/practitioner/bookings/${onlineId}`, { headers: { origin }, data: { action: "CONFIRM" } });
      expect(rejected.status()).toBe(409);
      const rejectedInPerson = await practitioner.request.patch(`/api/practitioner/bookings/${inPersonId}`, { headers: { origin }, data: { action: "CONFIRM" } });
      expect(rejectedInPerson.status()).toBe(409);

      // Complete payment for inPersonId via the active checkout provider (ClicToPay or mock).
      const payCreateResp = await page.request.post("/api/payments/create", {
        headers: { origin },
        data: { itemType: "booking", itemId: inPersonId, locale: "fr" },
      });
      expect(payCreateResp.status()).toBe(200);
      const { checkoutUrl } = (await payCreateResp.json()) as { checkoutUrl: string };
      await page.goto(checkoutUrl);
      if (/\/payment\/merchants\/clictopay\/pay/.test(page.url())) {
        await page.getByTestId("fake-clictopay-pay").click();
      } else {
        await page.getByRole("button", { name: "Confirmer le paiement simulé" }).click();
      }
      await page.waitForURL(/\/fr\/paiement\/succes\?order=/, { timeout: 20_000 });
      await expect(page.getByRole("heading", { name: "Paiement du rendez-vous confirmé" })).toBeVisible();

      await practitioner.goto("/fr/specialist/consultations");
      await expect(practitioner.getByRole("link", { name: "Nouvelle demande de rendez-vous payée" })).toHaveCount(1);
      await expect(practitioner.getByRole("button", { name: "Confirmer ce rendez-vous" })).toHaveCount(1);

      const confirm = () => practitioner.request.patch(`/api/practitioner/bookings/${inPersonId}`, { headers: { origin }, data: { action: "CONFIRM" } });
      expect((await confirm()).status()).toBe(200);
      expect((await confirm()).status()).toBe(200);
      await page.goto("/fr/parent");
      await expect(page.getByRole("link", { name: "Rendez-vous confirmé" })).toHaveCount(1);
      await page.getByRole("link", { name: "Rendez-vous confirmé" }).click();
      await expect(page).toHaveURL(/mes-rendez-vous/);
      await captureResponsive(practitioner, "/specialist/consultations", "specialist");
      await captureResponsive(practitioner, "/avs/espace", "avs");
      await captureResponsive(page, "/mes-rendez-vous", "appointments");
    } finally {
      await practitioner.close();
    }

    const rows = await db.query(
      `SELECT payment_status, platform_fee_millimes, amount_millimes, live_session_id, paid_at
       FROM avs_booking_requests WHERE avs_profile_id=$1 ORDER BY platform_fee_millimes DESC`, [id],
    );
    expect(rows.rows.map((r) => ({ ...r, paid_at: r.paid_at !== null }))).toEqual([
      { payment_status: "HELD_IN_ESCROW", platform_fee_millimes: 6375, amount_millimes: 48875, live_session_id: null, paid_at: true },
      { payment_status: "PENDING_PAYMENT", platform_fee_millimes: 5775, amount_millimes: 44275, live_session_id: null, paid_at: false },
    ]);
  } finally {
    await db.query("DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE user_id=$1)", [parentId]);
    await db.query("DELETE FROM orders WHERE user_id=$1", [parentId]);
    await db.query("DELETE FROM avs_booking_requests WHERE avs_profile_id=ANY($1)", [[id, avsId]]);
    await db.query("DELETE FROM avs_profiles WHERE id=ANY($1)", [[id, avsId]]);
    await db.query('DELETE FROM "user" WHERE id=ANY($1)', [[parentId, practitionerId]]);
    await db.end();
  }
});

test("enrolled learner grades published multi-answer practice through the course page", async ({ page, baseURL }) => {
  test.setTimeout(150_000);
  test.skip(!databaseUrl || !baseURL, "An explicit local test database and local browser URL are required.");
  if (!loopback.has(new URL(databaseUrl!).hostname) || !loopback.has(new URL(baseURL!).hostname)) {
    throw new Error("Learning fixtures require loopback services.");
  }
  const db = new Client({ connectionString: databaseUrl });
  const userId = randomUUID();
  const courseId = randomUUID();
  const lessonId = randomUUID();
  const slug = `practice-${courseId}`;
  const email = `practice-${userId}@example.test`;
  const password = `LocalTest!${randomUUID()}`;
  await db.connect();
  try {
    await db.query(`INSERT INTO "user" (id,name,email,email_verified,created_at,updated_at)
      VALUES ($1,'Apprenant test',$2,true,now(),now())`, [userId, email]);
    await db.query(`INSERT INTO account (id,account_id,provider_id,user_id,password,created_at,updated_at)
      VALUES ($1,$2,'credential',$2,$3,now(),now())`, [randomUUID(), userId, await hashPassword(password)]);
    await db.query(`INSERT INTO persona_membership (id,user_id,persona,status,is_primary,created_at,updated_at)
      VALUES ($1,$2,'STUDENT','ACTIVE',true,now(),now())`, [randomUUID(), userId]);
    await db.query(`INSERT INTO courses (id,slug,title_fr,title_ar,summary_fr,summary_ar,description_fr,description_ar,
      category,trainer_name,duration_minutes,published,objectives,created_at,updated_at)
      VALUES ($1,$2,'Accueillir un élève','استقبال تلميذ','Exemple','مثال','Exemple','مثال','Pédagogie','Formation',5,true,'{"fr":[],"ar":[]}',now(),now())`, [courseId, slug]);
    await db.query(`INSERT INTO lessons (id,course_id,position,title_fr,title_ar,description_fr,description_ar,duration_seconds,media_provider,media_ref,created_at)
      VALUES ($1,$2,1,'Préparer une transition','تهيئة الانتقال','Une routine de classe','روتين القسم',12,'cloudflare_stream',$3,now())`,
      [lessonId, courseId, randomUUID().replaceAll("-", "")]);
    await db.query(`INSERT INTO lesson_quiz_questions (id,lesson_id,prompt_fr,prompt_ar,type,options,correct_option_ids,
      explanation_fr,explanation_ar,position,is_draft,created_at)
      VALUES ($1,$2,'Quels repères proposer ?','ما الإشارات المناسبة؟','MULTIPLE_CHOICE',$3,$4,'La routine rend la transition prévisible.','يساعد الروتين على توقّع الانتقال.',1,false,now()),
      ($5,$2,'Brouillon privé','مسودة خاصة','SINGLE_CHOICE',$3,'["b"]','Brouillon','مسودة',2,true,now())`, [
      randomUUID(), lessonId, JSON.stringify([
        { id: "a", textFr: "Afficher les étapes", textAr: "عرض المراحل" },
        { id: "b", textFr: "Changer les règles au dernier moment", textAr: "تغيير القواعد في آخر لحظة" },
        { id: "c", textFr: "Prévenir avant le changement", textAr: "التنبيه قبل التغيير" },
      ]), JSON.stringify(["a", "c"]), randomUUID(),
    ]);
    const origin = new URL(baseURL!).origin;
    await signInAssured(page, db, origin, email, password);
    await page.goto("/fr/organization/partenariat");
    await expect(page).toHaveURL(/\/fr\/dashboard$/);
    expect((await page.request.get("/api/establishment/profile")).status()).toBe(403);
    expect((await page.request.get("/api/specialist/workspace")).status()).toBe(403);
    const noEnrollment = await page.request.post("/api/learning/quiz-attempt", { headers: { origin }, data: { lessonId, responses: {} } });
    expect(noEnrollment.status()).toBe(403);
    await db.query(`INSERT INTO enrollments (id,user_id,course_id,enrolled_at) VALUES ($1,$2,$3,now())`, [randomUUID(), userId, courseId]);

    const hlsDirectory = process.env.ANEI_TEST_HLS_DIRECTORY;
    if (hlsDirectory) {
      await page.route(`**/api/learning/video/${lessonId}/playback`, route => route.fulfill({
        json: { hlsUrl: "/local-test-hls/master.m3u8" },
      }));
      await page.route("**/local-test-hls/*", async route => {
        const filename = new URL(route.request().url()).pathname.split("/").at(-1) ?? "";
        if (!/^(master|360|720)(\d+)?\.(m3u8|ts)$/.test(filename)) return route.abort();
        await route.fulfill({
          path: join(hlsDirectory, filename),
          contentType: filename.endsWith(".ts") ? "video/mp2t" : "application/vnd.apple.mpegurl",
        });
      });
    }
    await page.goto(`/fr/apprendre/${slug}`);
    if (hlsDirectory) {
      const selector = page.getByLabel("Qualité vidéo");
      await expect(selector.getByRole("option", { name: "360p" })).toHaveCount(1);
      const video = page.locator("video");
      await selector.selectOption({ label: "720p" });
      await video.evaluate(element => {
        if (!(element instanceof HTMLVideoElement)) throw new Error("Video element missing");
        element.muted = true;
        return element.play();
      });
      await expect.poll(() => video.evaluate(element => element instanceof HTMLVideoElement ? element.videoHeight : 0)).toBe(720);
      await selector.selectOption({ label: "360p" });
      await expect.poll(() => video.evaluate(element => element instanceof HTMLVideoElement ? element.videoHeight : 0)).toBe(360);
    }
    await page.getByRole("tab", { name: /Quiz/ }).click();
    await expect(page.getByText("Quels repères proposer ?")).toBeVisible();
    await expect(page.getByText("La routine rend la transition prévisible.")).toHaveCount(0);
    await expect(page.getByText("Brouillon privé")).toHaveCount(0);

    await page.getByRole("checkbox", { name: "Afficher les étapes" }).check();
    await page.getByRole("checkbox", { name: "Prévenir avant le changement" }).check();
    const response = page.waitForResponse(res => res.url().endsWith("/api/learning/quiz-attempt"));
    await page.getByRole("button", { name: /Valider.*réponses/ }).click();
    const result = await response;
    expect(result.status()).toBe(200);
    expect(await result.json()).toMatchObject({ totalQuestions: 1, correctCount: 1, scorePercentage: 100, passed: true });
    await expect(page.getByText("La routine rend la transition prévisible.")).toBeVisible();
    await captureResponsive(page, `/apprendre/${slug}`, "lesson");
    await db.query("UPDATE enrollments SET status='cancelled' WHERE user_id=$1 AND course_id=$2", [userId, courseId]);
    const cancelled = await page.request.post("/api/learning/quiz-attempt", { headers: { origin }, data: { lessonId, responses: {} } });
    expect(cancelled.status()).toBe(403);
    await page.goto(`/fr/apprendre/${slug}`);
    await expect(page.getByText("Quels repères proposer ?")).toHaveCount(0);
  } finally {
    await db.query("DELETE FROM courses WHERE id=$1", [courseId]);
    await db.query('DELETE FROM "user" WHERE id=$1', [userId]);
    await db.end();
  }
});
