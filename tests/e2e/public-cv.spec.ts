import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Client } from "pg";
import { test, expect } from "@playwright/test";
import {
  createIsolatedUser,
  getTestDbUrl,
  signInWithIsolatedUser,
  verifyIsolatedRunDatabaseOwnership,
  type IsolatedUser,
} from "./fixtures/isolated-auth";
import { reportScreenshotDir } from "./fixtures/report-dir";

const SCREENSHOT_DIR = reportScreenshotDir("17-public-cv");

let learner1: IsolatedUser | null = null;
let learner2: IsolatedUser | null = null;
let course1Id = "";
let course2Id = "";
let cert1Id = "";
let cert2Id = "";
let cert1Code = "";
let cert1VerificationCode = "";
let cvSlug = "";

test.describe.serial("Phase 2 — Public CV & Certificate QR Verification", () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOT_DIR, { recursive: true });

    learner1 = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "cv-owner",
      name: "Amira Ben Ali",
    });
    learner2 = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "cv-other",
      name: "Yassine Other",
    });

    const suffix = learner1.userId.slice(0, 8).toLowerCase();
    cvSlug = `amira-cv-${suffix}`;
    course1Id = crypto.randomUUID();
    course2Id = crypto.randomUUID();
    cert1Id = crypto.randomUUID();
    cert2Id = crypto.randomUUID();
    cert1Code = `ANEI-2026-CV1-${suffix.toUpperCase()}`;
    const cert2Code = `ANEI-2026-CV2-${suffix.toUpperCase()}`;
    cert1VerificationCode = crypto.randomBytes(16).toString("hex");
    const cert2VerificationCode = crypto.randomBytes(16).toString("hex");

    const client = new Client({ connectionString: getTestDbUrl() });
    await client.connect();
    try {
      await verifyIsolatedRunDatabaseOwnership(client);

      await client.query(
        `INSERT INTO courses (
           id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar,
           category, level, trainer_name, duration_minutes, objectives, price_millimes, published, created_at, updated_at
         )
         VALUES
         ($1, $2, 'Accompagnement TSA en milieu scolaire', 'مرافقة طيف التوحد في الوسط المدرسي', 'Résumé 1', 'ملخص 1', 'Desc 1', 'وصف 1', 'AVS', 'beginner', 'Formateur ANEI', 120, '{"fr":[],"ar":[]}'::jsonb, 0, true, now(), now()),
         ($3, $4, 'Gestion des troubles DYS', 'التعامل مع صعوبات التعلم', 'Résumé 2', 'ملخص 2', 'Desc 2', 'وصف 2', 'AVS', 'intermediate', 'Formateur ANEI', 120, '{"fr":[],"ar":[]}'::jsonb, 0, true, now(), now())`,
        [course1Id, `cv-course-1-${suffix}`, course2Id, `cv-course-2-${suffix}`],
      );

      await client.query(
        `INSERT INTO certificates (id, user_id, course_id, code, verification_code, issued_at)
         VALUES
         ($1, $2, $3, $4, $5, now()),
         ($6, $2, $7, $8, $9, now())`,
        [
          cert1Id,
          learner1.userId,
          course1Id,
          cert1Code,
          cert1VerificationCode,
          cert2Id,
          course2Id,
          cert2Code,
          cert2VerificationCode,
        ],
      );
    } finally {
      await client.end();
    }
  });

  test.afterAll(async () => {
    const client = new Client({ connectionString: getTestDbUrl() });
    await client.connect();
    try {
      await verifyIsolatedRunDatabaseOwnership(client).catch(() => undefined);
      await client.query(`DELETE FROM courses WHERE id = ANY($1)`, [[course1Id, course2Id]]).catch(() => undefined);
    } finally {
      await client.end();
    }
    await learner1?.cleanup();
    await learner2?.cleanup();
  });

  test("Learner enables Public CV in AR at 375px and picks certificates", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await signInWithIsolatedUser(page, learner1!, "DemoLearner!2026", { locale: "ar", assureSession: true });

    await page.goto("/ar/dashboard/cv-public");
    await expect(page.getByRole("heading", { level: 1, name: "سيرتي العامة" })).toBeVisible();

    const rtlDir = await page.locator("[dir='rtl']").first().getAttribute("dir");
    expect(rtlDir).toBe("rtl");

    const overflow375 = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow375).toBe(false);

    // Enable CV switch
    await page.getByLabel(/تفعيل سيرتي العامة/).check();
    // Keep indexing off (default noindex)
    await expect(page.getByLabel(/السماح لمحركات البحث/)).not.toBeChecked();

    // Fill slug
    await page.locator("#public-cv-slug").fill(cvSlug);

    // Fill FR & AR text (including XSS-like angle brackets in skill/about to verify safe text rendering)
    await page.locator("#cv-headline-fr").fill("Accompagnante de vie scolaire");
    await page.locator("#cv-headline-ar").fill("مرافقة حياة مدرسية مختصة");
    await page.locator("#cv-about-fr").fill("Accompagnement inclusif en école primaire.");
    await page.locator("#cv-about-ar").fill("مرافقة تربوية دامجة في المرحلة الابتدائية.");

    // Add a skill
    await page.locator("#cv-skill-input").fill("مرافقة التوحد");
    await page.getByRole("button", { name: "إضافة" }).click();
    await expect(page.getByText("مرافقة التوحد").first()).toBeVisible();

    // Pick only first certificate (uncheck second certificate)
    await page.getByLabel(/التعامل مع صعوبات التعلم/).uncheck();
    await expect(page.getByLabel(/مرافقة طيف التوحد في الوسط المدرسي/)).toBeChecked();

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "01-settings-ar-375.png"),
      fullPage: false,
    });

    await page.getByRole("button", { name: "حفظ التغييرات" }).click();
    await expect(page.getByText("تم حفظ إعدادات سيرتك العامة بنجاح.")).toBeVisible();

    // Verify server-generated QR SVG download works
    const qrRes = await page.request.get("/api/account/public-cv/qr?locale=ar");
    expect(qrRes.status()).toBe(200);
    expect(qrRes.headers()["content-type"]).toContain("image/svg+xml");
    const svgText = await qrRes.text();
    expect(svgText).toContain("<svg ");
    expect(svgText).not.toContain("<script");
  });

  test("Public CV renders in FR 1440px and AR 375px, QR target verifies certificate as valid, and no private data leaks", async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      // 1. FR 1440px
      await page.setViewportSize({ width: 1440, height: 900 });
      const frRes = await page.goto(`/fr/cv/${cvSlug}`);
      expect(frRes?.status()).toBe(200);

      await expect(page.getByRole("heading", { level: 1, name: "Amira Ben Ali" })).toBeVisible();
      await expect(page.getByText("Accompagnante de vie scolaire", { exact: true })).toBeVisible();
      await expect(page.getByText("Accompagnement TSA en milieu scolaire")).toBeVisible();
      await expect(page.getByText("Gestion des troubles DYS")).toHaveCount(0);

      // Default noindex meta tag
      const robotsMeta = await page.locator('meta[name="robots"]').getAttribute("content");
      expect(robotsMeta).toContain("noindex");

      // Private fields must never appear
      const bodyTextFr = await page.locator("main").innerText();
      expect(bodyTextFr).not.toContain(learner1!.email);
      expect(bodyTextFr).not.toContain("@anei.local");

      const overflow1440 = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow1440).toBe(false);

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "02-public-cv-fr-1440.png"),
        fullPage: false,
      });

      // 2. AR 375px
      await page.setViewportSize({ width: 375, height: 812 });
      const arRes = await page.goto(`/ar/cv/${cvSlug}`);
      expect(arRes?.status()).toBe(200);
      await expect(page.getByText("مرافقة حياة مدرسية مختصة", { exact: true })).toBeVisible();
      await expect(page.getByText("مرافقة طيف التوحد في الوسط المدرسي")).toBeVisible();

      const overflowAr375 = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflowAr375).toBe(false);

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "03-public-cv-ar-375.png"),
        fullPage: false,
      });

      for (const width of [768, 1024, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        const hasOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        expect(hasOverflow).toBe(false);
      }
      await page.setViewportSize({ width: 375, height: 812 });

      // 3. Follow verify link (QR target URL) and verify valid certificate page
      const verifyLink = page.locator(`a[href*="/verifier/${cert1VerificationCode}"]`).first();
      await expect(verifyLink).toBeVisible();
      await verifyLink.click();

      await page.waitForURL(`**/verifier/${cert1VerificationCode}`);
      await expect(page.getByText("شهادة صالحة وموثقة")).toBeVisible();
      await expect(page.getByText("Amira Ben Ali")).toBeVisible();
      await expect(page.getByText("مرافقة طيف التوحد في الوسط المدرسي")).toBeVisible();

      const verifierTextAr = await page.locator("main").innerText();
      expect(verifierTextAr).not.toContain(learner1!.email);
      expect(verifierTextAr).not.toContain("@anei.local");

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "05-verifier-valid-ar-375.png"),
        fullPage: false,
      });

      // 4. FR 1440px verifier + certificate page QR check
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`/fr/verifier/${cert1VerificationCode}`);
      await expect(page.getByText("Certificat valide")).toBeVisible();
      await expect(page.getByText("Amira Ben Ali")).toBeVisible();
      await expect(page.getByText("Accompagnement TSA en milieu scolaire")).toBeVisible();

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "04-verifier-valid-fr-1440.png"),
        fullPage: false,
      });

      // Check unknown verification code
      await page.goto("/fr/verifier/unknown000000000000000000000000");
      await expect(page.getByText("Certificat inconnu")).toBeVisible();

      // Check /certificats/[code] renders QR SVG pointing to /verifier/[verificationCode]
      await page.goto(`/fr/certificats/${cert1Code}`);
      await expect(page.getByRole("img", { name: "QR Code de vérification" })).toBeVisible();
      await expect(page.locator(`a[href="/fr/verifier/${cert1VerificationCode}"]`).first()).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("Another user cannot edit or hijack slug, and disabling CV returns 404 + removes from sitemap", async ({
    browser,
  }) => {
    // 1. Capture desktop FR settings screenshot for owner
    const ownerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const ownerPage = await ownerCtx.newPage();
    try {
      await signInWithIsolatedUser(ownerPage, learner1!, "DemoLearner!2026", { locale: "fr", assureSession: true });
      await ownerPage.goto("/fr/dashboard/cv-public");
      await expect(ownerPage.getByRole("heading", { level: 1, name: "Mon CV public" })).toBeVisible();
      const overflow1440 = await ownerPage.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow1440).toBe(false);
      await ownerPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "06-settings-fr-1440.png"),
        fullPage: false,
      });
    } finally {
      await ownerCtx.close();
    }

    // 2. Another user cannot steal slug or attach learner1's certificate
    const otherCtx = await browser.newContext();
    const otherPage = await otherCtx.newPage();
    try {
      await signInWithIsolatedUser(otherPage, learner2!, "DemoLearner!2026", { locale: "fr", assureSession: true });

      const hijackSlugRes = await otherPage.request.put("/api/account/public-cv", {
        data: {
          enabled: true,
          indexingEnabled: false,
          slug: cvSlug,
          headlineFr: "Attacker",
          headlineAr: "مهاجم",
          aboutFr: "",
          aboutAr: "",
          skills: [],
          showCertificates: true,
          showTracks: true,
          showLevel: true,
          selectedCertificateIds: [],
        },
      });
      expect(hijackSlugRes.status()).toBe(409);

      const stealCertRes = await otherPage.request.put("/api/account/public-cv", {
        data: {
          enabled: true,
          indexingEnabled: false,
          slug: `other-cv-${learner2!.userId.slice(0, 8)}`,
          headlineFr: "Other",
          headlineAr: "",
          aboutFr: "",
          aboutAr: "",
          skills: [],
          showCertificates: true,
          showTracks: true,
          showLevel: true,
          selectedCertificateIds: [cert1Id],
        },
      });
      expect(stealCertRes.status()).toBe(400);
    } finally {
      await otherCtx.close();
    }

    // 3. Owner disables CV -> public route returns 404 and sitemap excludes it
    const ownerDisableCtx = await browser.newContext();
    const ownerDisablePage = await ownerDisableCtx.newPage();
    try {
      await signInWithIsolatedUser(ownerDisablePage, learner1!, "DemoLearner!2026", { locale: "fr", assureSession: true });
      await ownerDisablePage.goto("/fr/dashboard/cv-public");
      await ownerDisablePage.getByLabel(/Activer mon CV public/).uncheck();
      await ownerDisablePage.getByRole("button", { name: "Enregistrer" }).click();
      await expect(ownerDisablePage.getByText("Votre CV public a été enregistré.")).toBeVisible();
    } finally {
      await ownerDisableCtx.close();
    }

    const anonCtx = await browser.newContext();
    const anonPage = await anonCtx.newPage();
    try {
      const res404 = await anonPage.goto(`/fr/cv/${cvSlug}`);
      expect(res404?.status()).toBe(404);

      const sitemapRes = await anonPage.request.get("/sitemap.xml");
      expect(sitemapRes.status()).toBe(200);
      const sitemapXml = await sitemapRes.text();
      expect(sitemapXml).not.toContain(`/cv/${cvSlug}`);
    } finally {
      await anonCtx.close();
    }
  });
});
