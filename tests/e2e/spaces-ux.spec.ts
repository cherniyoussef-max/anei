import "dotenv/config";
import { expect, test, type Page } from "@playwright/test";
import { createIsolatedUser, signInWithIsolatedUser, type IsolatedUser } from "./fixtures/isolated-auth";

type Locale = "fr" | "ar";

async function assertCleanViewport(page: Page, locale: Locale, route: string) {
  const res = await page.goto(`/${locale}${route}`, { waitUntil: "domcontentloaded" });
  expect(res?.status() ?? 500, `Expected < 400 on /${locale}${route}`).toBeLessThan(400);
  await page.waitForLoadState("load");
  await page.evaluate(async () => {
    if (document.fonts) {
      await document.fonts.ready;
    }
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });

  if (locale === "ar") {
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  } else {
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  }

  await expect(page.locator("body")).not.toContainText("Application error");
  await expect(page.locator("body")).not.toContainText("Votre espace n'a pas pu être chargé");
  await expect(page.locator("body")).not.toContainText("Une erreur est survenue");

  const metrics = await page.evaluate(() => {
    const vw = window.innerWidth;
    const sw = document.documentElement.scrollWidth;
    const isVisible = (el: Element) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      let cur: Element | null = el;
      while (cur && cur !== document.documentElement) {
        const s = getComputedStyle(cur);
        if (
          s.visibility === "hidden" ||
          s.display === "none" ||
          Number(s.opacity) <= 0.05 ||
          s.pointerEvents === "none"
        ) {
          return false;
        }
        cur = cur.parentElement;
      }
      return true;
    };
    const isInsideHorizontalScrollContainer = (el: Element) => {
      let cur: Element | null = el.parentElement;
      while (cur && cur !== document.documentElement) {
        const s = getComputedStyle(cur);
        if ((s.overflowX === "auto" || s.overflowX === "scroll") && cur.scrollWidth > cur.clientWidth + 2) {
          return true;
        }
        cur = cur.parentElement;
      }
      return false;
    };
    const offscreen = Array.from(
      document.querySelectorAll("main a[href], main button, main input, main select, main textarea"),
    )
      .filter(isVisible)
      .filter((el) => !isInsideHorizontalScrollContainer(el))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.right > vw + 2 || r.left < -2;
      })
      .map((el) => {
        const r = el.getBoundingClientRect();
        return `${el.tagName}:${(el.textContent || "").trim().slice(0, 30)} (${Math.round(r.left)}..${Math.round(r.right)})`;
      });

    const zeroStatCards = Array.from(document.querySelectorAll("[data-testid='space-stat-card']")).filter((card) => {
      const valText = card.querySelector("[data-testid='space-stat-value']")?.textContent?.trim();
      return valText === "0" || valText === "0%";
    }).length;

    return { vw, sw, overflowX: sw > vw + 1, offscreen, zeroStatCards };
  });

  expect(metrics.overflowX, `Horizontal overflow on /${locale}${route} (scrollWidth=${metrics.sw}, vw=${metrics.vw})`).toBe(false);
  expect(metrics.offscreen, `Offscreen controls on /${locale}${route}`).toEqual([]);
  expect(metrics.zeroStatCards, `Zero-value stat cards rendered on /${locale}${route}`).toBe(0);
}

async function assertHomeFirstScreenAndStats(page: Page, locale: Locale, route: string) {
  await assertCleanViewport(page, locale, route);

  const nextStep = page.locator("[data-testid='next-step-card']").first();
  await expect(nextStep, `Expected [data-testid="next-step-card"] on /${locale}${route}`).toBeVisible();
  const box = await nextStep.boundingBox();
  expect(box, `Missing boundingBox for next-step-card on /${locale}${route}`).not.toBeNull();
  const viewportHeight = page.viewportSize()?.height ?? 667;
  expect(box!.y, `next-step-card should start within first screen on /${locale}${route}`).toBeLessThan(viewportHeight);

  // Either at least one non-zero stat card or the unified calm empty-hint banner must be visible
  const statCardsCount = await page.locator("[data-testid='space-stat-card']").count();
  const emptyHintCount = await page.locator("[data-testid='space-stats-empty-hint']").count();
  if (statCardsCount === 0 && emptyHintCount === 0) {
    // Allow routes where stats section is hidden only when empty (e.g. student home without enrollments yet)
    if (!route.startsWith("/dashboard")) {
      throw new Error(`Expected space-stat-card or space-stats-empty-hint on /${locale}${route}`);
    }
  }
}

test.describe("All 6 ANEI persona spaces UX audit (FR 1440 & AR 375)", () => {
  test("Learner space home and subpages pass FR desktop + AR mobile UX invariants", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile-chromium", "Explicitly tests 1440 and 375 viewports.");
    test.setTimeout(120_000);
    const student = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "ux-student",
      copyEnrollments: true,
      personaOverride: { persona: "STUDENT", status: "ACTIVE" },
    });

    try {
      await signInWithIsolatedUser(page, student, "DemoLearner!2026");

      await page.setViewportSize({ width: 1440, height: 900 });
      await assertHomeFirstScreenAndStats(page, "fr", "/dashboard");
      await assertCleanViewport(page, "fr", "/dashboard/formations");
      await assertCleanViewport(page, "fr", "/learning/live");

      await page.setViewportSize({ width: 375, height: 667 });
      await assertHomeFirstScreenAndStats(page, "ar", "/dashboard");
      for (const route of [
        "/dashboard/formations",
        "/learning/live",
        "/dashboard/ressources",
        "/dashboard/certificats",
        "/dashboard/profil",
      ]) {
        await assertCleanViewport(page, "ar", route);
      }
    } finally {
      await student.cleanup();
    }
  });

  test("Parent space home, subpages, and messages pass FR desktop + AR mobile UX invariants", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile-chromium", "Explicitly tests 1440 and 375 viewports.");
    test.setTimeout(120_000);
    const parent = await createIsolatedUser({
      templateEmail: "parent@anei.local",
      prefix: "ux-parent",
    });

    try {
      await signInWithIsolatedUser(page, parent, "DemoParent!!2026");

      await page.setViewportSize({ width: 1440, height: 900 });
      await assertHomeFirstScreenAndStats(page, "fr", "/parent");
      await assertCleanViewport(page, "fr", "/parent/messages");

      await page.setViewportSize({ width: 375, height: 667 });
      await assertHomeFirstScreenAndStats(page, "ar", "/parent");
      for (const route of [
        "/parent/enfants",
        "/parent/formations",
        "/parent/bibliotheque",
        "/parent/specialistes",
        "/parent/messages",
        "/mes-rendez-vous",
      ]) {
        await assertCleanViewport(page, "ar", route);
      }
    } finally {
      await parent.cleanup();
    }
  });

  test("AVS and Specialist spaces (including availability and messages) pass FR desktop + AR mobile UX invariants", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name === "mobile-chromium", "Explicitly tests 1440 and 375 viewports.");
    test.setTimeout(150_000);
    const users: IsolatedUser[] = [];

    try {
      const avs = await createIsolatedUser({ templateEmail: "avs@anei.local", prefix: "ux-avs" });
      users.push(avs);
      await signInWithIsolatedUser(page, avs, "DemoAvs!2026Tunisie");

      await page.setViewportSize({ width: 1440, height: 900 });
      await assertHomeFirstScreenAndStats(page, "fr", "/avs/espace");
      await assertCleanViewport(page, "fr", "/avs/espace/disponibilites");

      await page.setViewportSize({ width: 375, height: 667 });
      await assertHomeFirstScreenAndStats(page, "ar", "/avs/espace");
      await assertCleanViewport(page, "ar", "/avs/espace/disponibilites");
      await assertCleanViewport(page, "ar", "/avs");

      await page.context().clearCookies();

      const specialist = await createIsolatedUser({
        templateEmail: "specialist@anei.local",
        prefix: "ux-specialist",
      });
      users.push(specialist);
      await signInWithIsolatedUser(page, specialist, "DemoSpec!!2026Tunisie");

      await page.setViewportSize({ width: 1440, height: 900 });
      await assertHomeFirstScreenAndStats(page, "fr", "/specialist");
      await assertCleanViewport(page, "fr", "/specialist/messages");

      await page.setViewportSize({ width: 375, height: 667 });
      await assertHomeFirstScreenAndStats(page, "ar", "/specialist");
      for (const route of [
        "/specialist/patients",
        "/specialist/demandes",
        "/specialist/consultations",
        "/specialist/disponibilites",
        "/specialist/interventions",
        "/specialist/messages",
      ]) {
        await assertCleanViewport(page, "ar", route);
      }
    } finally {
      await Promise.all(users.map((u) => u.cleanup()));
    }
  });

  test("Teacher and Organization spaces (including classroom, AI assistant, and partnership) pass FR desktop + AR mobile UX invariants", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name === "mobile-chromium", "Explicitly tests 1440 and 375 viewports.");
    test.setTimeout(150_000);
    const users: IsolatedUser[] = [];

    try {
      const teacher = await createIsolatedUser({
        templateEmail: "teacher@anei.local",
        prefix: "ux-teacher",
      });
      users.push(teacher);
      await signInWithIsolatedUser(page, teacher, "DemoProf!!2026Tunisie");

      await page.setViewportSize({ width: 1440, height: 900 });
      await assertHomeFirstScreenAndStats(page, "fr", "/teacher");
      await assertCleanViewport(page, "fr", "/teacher/classe-inclusive");

      await page.setViewportSize({ width: 375, height: 667 });
      await assertHomeFirstScreenAndStats(page, "ar", "/teacher");
      for (const route of ["/teacher/cohortes", "/teacher/classe-inclusive", "/teacher/assistant"]) {
        await assertCleanViewport(page, "ar", route);
      }

      await page.context().clearCookies();

      const org = await createIsolatedUser({
        templateEmail: "organization@anei.local",
        prefix: "ux-org",
      });
      users.push(org);
      await signInWithIsolatedUser(page, org, "DemoInst!!2026Tunisie");

      await page.setViewportSize({ width: 1440, height: 900 });
      await assertHomeFirstScreenAndStats(page, "fr", "/organization");
      await assertCleanViewport(page, "fr", "/organization/partenariat");

      await page.setViewportSize({ width: 375, height: 667 });
      await assertHomeFirstScreenAndStats(page, "ar", "/organization");
      await assertCleanViewport(page, "ar", "/organization/partenariat");
    } finally {
      await Promise.all(users.map((u) => u.cleanup()));
    }
  });
});
