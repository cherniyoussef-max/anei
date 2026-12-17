import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { Client } from "pg";

const SCREENSHOT_DIR = path.resolve(
  process.cwd(),
  process.env.ANEI_SECURITY_SCREENSHOT_DIR || "test-results/codeql-security",
);

async function assureCurrentTestSession(page: import("@playwright/test").Page) {
  const cookie = (await page.context().cookies()).find((item) => item.name.includes("session_token"));
  if (!cookie) throw new Error("Better Auth session cookie missing in E2E fixture");
  const token = decodeURIComponent(cookie.value).split(".")[0];
  const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error("TEST_DATABASE_URL or DATABASE_URL is required");
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query(
      `insert into auth_session_assurance
        (id, session_id, user_id, method, verified_at, completed_at, expires_at, created_at, updated_at)
       select gen_random_uuid()::text, id, user_id, 'EMAIL', now(), now(), expires_at, now(), now()
       from session where token = $1
       on conflict (session_id) do update set verified_at=now(), completed_at=now(), expires_at=excluded.expires_at, updated_at=now()`,
      [token],
    );
  } finally {
    await client.end();
  }
}

async function login(page: import("@playwright/test").Page, email: string, password: string) {
  await page.goto("/fr/connexion");
  const form = page.locator(".auth-form");
  await expect(form).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
  await form.locator('input[type="email"]').fill(email);
  await form.locator('input[type="password"]').fill(password);
  const [signInResponse] = await Promise.all([
    page.waitForResponse((res) => res.url().includes("/api/auth/sign-in/email") && res.request().method() === "POST"),
    form.locator('button[type="submit"]').click(),
  ]);
  expect(signInResponse.status(), `Sign-in failed for ${email}: ${await signInResponse.text()}`).toBe(200);
  await expect
    .poll(
      async () => {
        const pathNow = new URL(page.url()).pathname;
        if (pathNow === "/fr/verification-channel" || pathNow.startsWith("/fr/admin") || pathNow.startsWith("/fr/dashboard")) {
          return true;
        }
        const cookies = await page.context().cookies();
        return cookies.some((c) => c.name.includes("session_token"));
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  await assureCurrentTestSession(page);
}

test.describe("CodeQL security remediation browser flows", () => {
  test.beforeAll(() => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  });

  test("Admin video uploader validates preview/upload URLs safely at desktop and mobile", async ({ page }) => {
    test.setTimeout(90_000);
    const consoleErrors: string[] = [];
    let dialogTriggered = false;
    let attackerUploadRequested = false;

    page.on("dialog", async (dialog) => {
      dialogTriggered = true;
      await dialog.dismiss();
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    await page.route("**/*attacker.test/**", (route) => {
      attackerUploadRequested = true;
      return route.abort();
    });

    await login(page, "admin@anei.local", "DemoAdmin!!2026");

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr/admin/courses");
    const editorHref =
      (await page.locator('tr, article, .admin-card', { hasText: /Fondamentaux/i }).locator('a[href^="/fr/admin/courses/editor/"]').first().getAttribute("href").catch(() => null)) ??
      (await page.locator('a[href^="/fr/admin/courses/editor/"]').first().getAttribute("href"));
    expect(editorHref).toBeTruthy();

    const lessonsUrl = new URL(editorHref!, page.url());
    lessonsUrl.searchParams.set("section", "lessons");
    await page.goto(lessonsUrl.toString());

    const lessonEditorHref = await page
      .locator(`a[href^="${editorHref}/lessons/"]`)
      .first()
      .getAttribute("href");
    expect(lessonEditorHref).toBeTruthy();
    const lessonStudioUrl = new URL(lessonEditorHref!.split("#")[0]!, page.url());
    await page.goto(lessonStudioUrl.toString());

    const uploaderForm = page.locator("form.admin-course-form").first();
    await expect(uploaderForm).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // 1. Direct URL tab: safe relative media path works; javascript: payload never sets DOM src
    await uploaderForm.getByRole("button", { name: "Lien vidéo" }).click();
    const directUrlInput = uploaderForm.locator('input[placeholder="/demo/video.mp4"]');
    await directUrlInput.fill("/demo/video.mp4");
    await expect(uploaderForm.locator('input[name="videoUrl"]')).toHaveValue("/demo/video.mp4");

    await directUrlInput.fill("javascript:alert(1)");
    expect(await uploaderForm.locator('video[src^="javascript:"]').count()).toBe(0);

    // 2. Spoofed upload endpoint from server response is blocked fail-closed without calling attacker host
    await uploaderForm.getByRole("button", { name: "Fichier vidéo" }).click();
    await page.route("**/api/admin/media/video/upload-url", (route) =>
      route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          assetId: "00000000-0000-4000-8000-000000000123",
          uploadUrl: "https://upload.videodelivery.net.attacker.test/spoof",
          uid: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          provider: "CLOUDFLARE_STREAM",
        }),
      }),
    );

    const replaceVideoButton = uploaderForm.getByRole("button", { name: "Remplacer la vidéo" });
    if (await replaceVideoButton.isVisible().catch(() => false)) {
      await replaceVideoButton.click();
    }

    const fileInput = uploaderForm.locator('input[type="file"][accept*="video/mp4"]');
    await fileInput.setInputFiles({
      name: "demo.mp4",
      mimeType: "video/mp4",
      buffer: Buffer.from("00000018ftypmp42", "utf8"),
    });

    await expect(uploaderForm.getByText(/L’adresse de téléversement est invalide\./)).toBeVisible({ timeout: 15_000 });
    expect(attackerUploadRequested).toBe(false);
    expect(dialogTriggered).toBe(false);

    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "admin-uploader-fr-desktop.png"), fullPage: false });

    // Mobile AR RTL verification (375px)
    await page.setViewportSize({ width: 375, height: 812 });
    const arLessonUrl = new URL(lessonStudioUrl.toString());
    arLessonUrl.pathname = arLessonUrl.pathname.replace("/fr/", "/ar/");
    await page.goto(arLessonUrl.toString());
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    const arUploaderForm = page.locator("form.admin-course-form").first();
    await expect(arUploaderForm).toBeVisible();
    await expect(arUploaderForm.locator('input[name="videoUrl"]')).toBeAttached();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "admin-uploader-ar-mobile.png"), fullPage: false });
  });

  test("Stream lesson player blocks spoofed iframe/video playback URLs and preserves normal playback", async ({ page, browser }, testInfo) => {
    test.setTimeout(90_000);
    let dialogTriggered = false;
    page.on("dialog", async (dialog) => {
      dialogTriggered = true;
      await dialog.dismiss();
    });

    // Provision a temporary cloudflare_stream lesson inside an enrolled course so StreamLessonPlayer mounts
    const resolvedBaseUrl =
      testInfo.project.use.baseURL ||
      process.env.PLAYWRIGHT_BASE_URL ||
      process.env.BASE_URL ||
      "http://localhost:3000";
    const adminContext = await browser.newContext({ baseURL: new URL(resolvedBaseUrl).origin });
    const adminPage = await adminContext.newPage();
    let tempLessonId: string | null = null;

    try {
      await login(adminPage, "admin@anei.local", "DemoAdmin!!2026");
      await adminPage.goto("/fr/admin/courses");
      const targetHref =
        (await adminPage.locator('tr, article, .admin-card', { hasText: "Fondamentaux" }).locator('a[href^="/fr/admin/courses/editor/"]').first().getAttribute("href").catch(() => null)) ??
        (await adminPage.locator('a[href^="/fr/admin/courses/editor/"]').first().getAttribute("href"));
      expect(targetHref).toBeTruthy();
      const courseId = targetHref!.split("/").filter(Boolean).pop()!;

      const createRes = await adminPage.request.post("/api/admin/lessons", {
        headers: { "Content-Type": "application/json" },
        data: {
          courseId,
          position: 99,
          titleFr: "Leçon Stream Sécurité E2E",
          titleAr: "درس البث الآمن",
          descriptionFr: "Test de sécurité du lecteur vidéo",
          descriptionAr: "اختبار أمان مشغل الفيديو",
          durationSeconds: 120,
          videoUrl: "/demo/video.mp4",
          preview: false,
          mediaProvider: "cloudflare_stream",
          mediaRef: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        },
      });
      expect(createRes.status()).toBe(201);
      const createdJson = (await createRes.json()) as { lesson: { id: string } };
      tempLessonId = createdJson.lesson.id;

      await login(page, "learner@anei.local", "DemoLearner!2026");

      // 1. Adversarial playback response with spoofed host & javascript URL must fail closed
      await page.route(`**/api/learning/video/${tempLessonId}/playback`, (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            provider: "cloudflare_stream",
            iframeUrl: "https://cloudflarestream.com.attacker.test/bad/iframe",
            videoUrl: "javascript:alert(1)",
            durationSeconds: 120,
          }),
        }),
      );

      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`/fr/apprendre/fondamentaux-education-inclusive?lesson=${tempLessonId}`);
      await expect(page.getByText("La vidéo est actuellement indisponible.")).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('iframe[src*="attacker.test"]')).toHaveCount(0);
      await expect(page.locator(".course-player-container iframe")).toHaveCount(0);
      await expect(page.locator('video[src^="javascript:"]')).toHaveCount(0);
      expect(dialogTriggered).toBe(false);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, "learner-player-blocked-fr-desktop.png"), fullPage: false });

      // 2. Valid playback flow in Arabic RTL mobile (375px)
      await page.unroute(`**/api/learning/video/${tempLessonId}/playback`);
      await page.route(`**/api/learning/video/${tempLessonId}/playback`, (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            provider: "cloudflare_stream",
            videoUrl: "/demo/video.mp4",
            durationSeconds: 120,
          }),
        }),
      );
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(`/ar/apprendre/fondamentaux-education-inclusive?lesson=${tempLessonId}`);
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.locator(".student-app")).toBeVisible();
      await expect(
        page.locator(".student-app video[src='/demo/video.mp4'], .student-app iframe[src*='cloudflarestream.com']").first(),
      ).toBeVisible({ timeout: 20_000 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, "learner-player-normal-ar-mobile.png"), fullPage: false });
      await page.unroute(`**/api/learning/video/${tempLessonId}/playback`);
    } finally {
      if (tempLessonId) {
        await adminPage.request.delete(`/api/admin/lessons/${tempLessonId}`).catch(() => null);
      }
      await adminContext.close();
    }
  });

  test("Admin live manager and server API reject host-substring bypass URLs", async ({ page }) => {
    test.setTimeout(90_000);
    await login(page, "admin@anei.local", "DemoAdmin!!2026");

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr/admin/live");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "admin-live-fr-desktop.png"), fullPage: false });

    const spoofRes = await page.request.post("/api/admin/live", {
      headers: { "Content-Type": "application/json" },
      data: {
        titleFr: "Test Bypass Live",
        titleAr: "اختبار البث",
        provider: "GOOGLE_MEET",
        externalMeetingUrl: "https://meet.google.com.attacker.test/room",
        embedMode: "PORTAL_LAUNCH",
        scope: "COURSE_SPECIFIC",
        scheduledStartAt: new Date(Date.now() + 86_400_000).toISOString(),
        durationMinutes: 60,
      },
    });
    expect(spoofRes.status()).toBe(400);

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/ar/admin/live");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "admin-live-ar-mobile.png"), fullPage: false });
  });
});
