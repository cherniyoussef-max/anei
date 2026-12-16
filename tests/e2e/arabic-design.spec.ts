import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import {
  createIsolatedUser,
  getTestDbUrl,
  signInWithIsolatedUser,
  verifyIsolatedRunDatabaseOwnership,
  type IsolatedUser,
} from "./fixtures/isolated-auth";

async function grantTeacherPersonaAndDueFlashcards(userId: string): Promise<() => Promise<void>> {
  const client = new Client({ connectionString: getTestDbUrl() });
  const createdCardIds: string[] = [];
  await client.connect();
  try {
    await verifyIsolatedRunDatabaseOwnership(client);
    await client.query(
      `INSERT INTO persona_membership (id, user_id, persona, status, is_primary, created_at, updated_at)
       VALUES (gen_random_uuid()::text, $1, 'TEACHER', 'ACTIVE', false, now(), now())
       ON CONFLICT (user_id, persona) DO UPDATE
       SET status = 'ACTIVE', updated_at = now()`,
      [userId],
    );

    const existingDue = await client.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt
       FROM lesson_flashcards lf
       JOIN lessons l ON l.id = lf.lesson_id
       JOIN enrollments e ON e.course_id = l.course_id
       WHERE e.user_id = $1 AND e.status IN ('active', 'completed') AND lf.is_draft = false`,
      [userId],
    );

    if ((existingDue.rows[0]?.cnt ?? 0) === 0) {
      const lessonRes = await client.query<{ lesson_id: string }>(
        `SELECT l.id AS lesson_id
         FROM lessons l
         JOIN enrollments e ON e.course_id = l.course_id
         WHERE e.user_id = $1 AND e.status IN ('active', 'completed')
         ORDER BY l.position ASC
         LIMIT 1`,
        [userId],
      );
      const lessonId = lessonRes.rows[0]?.lesson_id;
      if (!lessonId) {
        throw new Error(`Expected an enrolled course with at least one lesson for test user ${userId}`);
      }
      for (let i = 1; i <= 5; i += 1) {
        const cardRes = await client.query<{ id: string }>(
          `INSERT INTO lesson_flashcards
            (id, lesson_id, concept_fr, concept_ar, definition_fr, definition_ar, position, is_draft, created_at)
           VALUES
            (gen_random_uuid()::text, $1, $2, $3, $4, $5, $6, false, now())
           RETURNING id`,
          [
            lessonId,
            `Notion E2E ${i}`,
            `مفهوم اختباري ${i}`,
            `Définition E2E ${i}`,
            `تعريف اختباري ${i}`,
            100 + i,
          ],
        );
        if (cardRes.rows[0]?.id) {
          createdCardIds.push(cardRes.rows[0].id);
        }
      }
    }
  } finally {
    await client.end();
  }

  return async () => {
    if (!createdCardIds.length) return;
    const db = new Client({ connectionString: getTestDbUrl() });
    await db.connect();
    try {
      await verifyIsolatedRunDatabaseOwnership(db);
      await db.query(`DELETE FROM lesson_flashcards WHERE id = ANY($1::text[])`, [createdCardIds]);
    } finally {
      await db.end();
    }
  };
}

const VIEWPORTS = [
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "mobile-375", width: 375, height: 844 },
] as const;

async function auditArabicPageSurface(page: Page, route: string, viewportName: string) {
  await page.waitForFunction(() => document.fonts && document.fonts.status === "loaded");
  await page.evaluate(async () => {
    await document.fonts.ready;
  });

  const htmlDir = await page.locator("html").getAttribute("dir");
  const htmlLang = await page.locator("html").getAttribute("lang");
  expect(htmlDir, `${route} (${viewportName}) dir`).toBe("rtl");
  expect(htmlLang, `${route} (${viewportName}) lang`).toBe("ar");

  const audit = await page.evaluate(() => {
    const overflow =
      document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;

    const visibleKbdCtrlK = Array.from(document.querySelectorAll("kbd")).filter((el) => {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && (el.textContent || "").includes("Ctrl K");
    }).length;

    const nonIbmFonts = new Set<string>();
    const minUnitLeaks: string[] = [];
    const checked = new Set<Element>();

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node: Node | null = walker.nextNode();
    while (node) {
      const text = (node.textContent || "").replace(/\s+/g, " ").trim();
      const parent = node.parentElement;
      if (text && parent && !checked.has(parent)) {
        checked.add(parent);
        const tag = parent.tagName.toLowerCase();
        if (tag !== "script" && tag !== "style" && tag !== "noscript") {
          const style = getComputedStyle(parent);
          const rect = parent.getBoundingClientRect();
          const isVisible =
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            parseFloat(style.opacity || "1") > 0 &&
            rect.width > 0 &&
            rect.height > 0 &&
            !parent.closest(".sr-only");

          if (isVisible) {
            const explicitFr = parent.closest('[lang="fr"]');
            if (!explicitFr) {
              const ff = style.fontFamily || "";
              if (!ff.includes("IBM Plex Sans Arabic")) {
                nonIbmFonts.add(`${tag}.${parent.className || ""}: ${ff}`);
              }
            }

            if (
              !parent.closest("code, pre, [lang='fr']") &&
              /(?:^|[\s~0-9·()+\-/])min(?=$|[\s.,؛،:()\-/])/i.test(text)
            ) {
              minUnitLeaks.push(`${tag}: "${text.slice(0, 80)}"`);
            }
          }
        }
      }
      node = walker.nextNode();
    }

    return {
      overflow,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      visibleKbdCtrlK,
      bodyHasCtrlK: (document.body.innerText || "").includes("Ctrl K"),
      nonIbmFonts: Array.from(nonIbmFonts).slice(0, 10),
      minUnitLeaks: minUnitLeaks.slice(0, 10),
    };
  });

  expect(
    audit.overflow,
    `${route} (${viewportName}) horizontal overflow: ${audit.scrollWidth} > ${audit.clientWidth}`,
  ).toBe(false);
  expect(audit.visibleKbdCtrlK, `${route} (${viewportName}) visible <kbd>Ctrl K</kbd>`).toBe(0);
  expect(audit.bodyHasCtrlK, `${route} (${viewportName}) visible "Ctrl K"`).toBe(false);
  expect(
    audit.nonIbmFonts,
    `${route} (${viewportName}) elements not computing to IBM Plex Sans Arabic`,
  ).toEqual([]);
  expect(
    audit.minUnitLeaks,
    `${route} (${viewportName}) untranslated "min" unit in visible Arabic text`,
  ).toEqual([]);
}

test.describe("Arabic RTL Design System & Icon Direction Verification", () => {
  const cleanups: Array<() => Promise<void>> = [];

  test.afterAll(async () => {
    for (const cleanup of cleanups) {
      await cleanup().catch(() => undefined);
    }
  });

  test("Public Arabic routes (/ar, /ar/formations, /ar/connexion) pass font, overflow, unit and Ctrl K checks at 375px and 1440px", async ({
    page,
  }) => {
    for (const route of ["/ar", "/ar/formations", "/ar/connexion"]) {
      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto(route, { waitUntil: "load" });
        await auditArabicPageSurface(page, route, vp.name);
      }
    }
  });

  test("Authenticated Arabic spaces (/ar/dashboard, /ar/teacher) and header account chevron RTL flip", async ({
    page,
  }) => {
    const learnerTeacher: IsolatedUser = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "ar-design-learner",
      copyEnrollments: true,
    });
    cleanups.push(learnerTeacher.cleanup);
    const cleanupCards = await grantTeacherPersonaAndDueFlashcards(learnerTeacher.userId);
    cleanups.push(cleanupCards);

    await signInWithIsolatedUser(
      page,
      learnerTeacher,
      process.env.SEED_LEARNER_PASSWORD || "DemoLearner!2026",
      { locale: "ar" },
    );

    // Verify header account chevron on desktop /ar points left in RTL
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/ar", { waitUntil: "load" });
    const chevronSvg = page.locator("summary.account-chip svg").first();
    await expect(chevronSvg).toBeVisible();

    const chevronMirrored = await chevronSvg.evaluate((svg) => {
      const style = getComputedStyle(svg);
      const rot = style.rotate;
      const transform = style.transform;
      return (
        style.scale.trim().startsWith("-1") ||
        rot === "180deg" ||
        rot.includes("180deg") ||
        (transform !== "none" && transform.includes("-1"))
      );
    });
    expect(chevronMirrored, "Header account chevron in RTL must flip horizontally to point left").toBe(
      true,
    );

    for (const route of ["/ar/dashboard", "/ar/teacher"]) {
      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto(route, { waitUntil: "load" });
        await auditArabicPageSurface(page, route, vp.name);

        if (route === "/ar/dashboard") {
          const dailyReviewBanner = page.locator("#daily-review");
          await expect(dailyReviewBanner).toBeVisible();
          await expect(dailyReviewBanner).not.toContainText("مكتمل");
          await expect(dailyReviewBanner).toContainText(/~\s*\d+\s*د/);
          await expect(dailyReviewBanner).toContainText(/بطاق(?:ة|تان|ات)\s+مفهوم مستحقة/);
        }
      }
    }
  });

  test("Admin console (/ar/admin) passes IBM Plex Sans Arabic, overflow, Ctrl K and unit checks at 375px and 1440px", async ({
    page,
  }) => {
    const adminUser: IsolatedUser = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: "ar-design-admin",
    });
    cleanups.push(adminUser.cleanup);

    await signInWithIsolatedUser(
      page,
      adminUser,
      process.env.SEED_ADMIN_PASSWORD || "DemoAdmin!!2026",
      { locale: "ar" },
    );

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/ar/admin", { waitUntil: "load" });
      await auditArabicPageSurface(page, "/ar/admin", vp.name);
    }
  });
});
