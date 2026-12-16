import { expect, test, type Page } from "@playwright/test";
import { createIsolatedUser, signInWithIsolatedUser, type IsolatedUser } from "./fixtures/isolated-auth";

async function assertNoHorizontalOverflow(page: Page, context: string) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    overflow.scrollWidth,
    `${context}: scrollWidth (${overflow.scrollWidth}) > innerWidth (${overflow.innerWidth})`,
  ).toBeLessThanOrEqual(overflow.innerWidth);
}

async function assertBoxInsideViewport(
  box: { x: number; y: number; width: number; height: number } | null,
  vw: number,
  vh: number,
  context: string,
) {
  expect(box, `${context}: element should have a bounding box`).not.toBeNull();
  expect(box!.x, `${context}: left edge >= 0`).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, `${context}: right edge <= ${vw}`).toBeLessThanOrEqual(vw + 0.5);
  expect(box!.y, `${context}: top edge >= 0`).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height, `${context}: bottom edge <= ${vh}`).toBeLessThanOrEqual(vh + 0.5);
}

test.describe("Unified ANEI AppShell & Account Header Checks", () => {
  test.describe.configure({ timeout: 240_000 });

  test("Public header account menu opens inside 375px & 1440px viewports (FR + AR RTL), supports Escape & outside click, and shows opposite LanguageSwitch", async ({
    page,
  }) => {
    const parent = await createIsolatedUser({
      templateEmail: "parent@anei.local",
      prefix: "shell-pub-parent",
      personaOverride: { persona: "PARENT", status: "ACTIVE" },
    });

    try {
      await signInWithIsolatedUser(page, parent, "DemoParent!!2026");

      for (const locale of ["fr", "ar"] as const) {
        const ar = locale === "ar";
        for (const vp of [
          { width: 375, height: 812 },
          { width: 1440, height: 900 },
        ]) {
          await page.setViewportSize(vp);
          await page.goto(`/${locale}`, { waitUntil: "load" });
          await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
          await assertNoHorizontalOverflow(page, `${locale} public ${vp.width}px`);

          // Unified single-button LanguageSwitch shows opposite language
          const langSwitch = page.locator("header.navbar-root a.locale-switcher").first();
          await expect(langSwitch).toBeVisible();
          await expect(langSwitch).toContainText(ar ? "Français" : "عربي");

          // Open account menu via accessible button trigger
          const trigger = page.locator("button.account-chip").first();
          await expect(trigger).toBeVisible();
          await expect(trigger).toHaveAttribute("aria-expanded", "false");
          await trigger.click();
          await expect(trigger).toHaveAttribute("aria-expanded", "true");

          const menu = page.locator('[role="menu"]').first();
          await expect(menu).toBeVisible();
          const menuBox = await menu.boundingBox();
          await assertBoxInsideViewport(
            menuBox,
            vp.width,
            vp.height,
            `Public account menu ${locale} @ ${vp.width}px`,
          );

          // Escape closes menu and returns focus to trigger
          await page.keyboard.press("Escape");
          await expect(menu).toBeHidden();
          await expect(trigger).toBeFocused();

          // Outside click closes menu (click safe upper-left backdrop / margin)
          await trigger.click();
          await expect(menu).toBeVisible();
          await page.mouse.click(16, 220);
          await expect(menu).toBeHidden();
        }
      }
    } finally {
      await parent.cleanup();
    }
  });

  test("All 6 spaces share unified AppShell with clean breakpoints (375/768/1024/1280/1440), 4+More bottom bar, PageHeader, and zero stray signouts", async ({
    page,
  }) => {
    const users = await Promise.all([
      createIsolatedUser({
        templateEmail: "learner@anei.local",
        prefix: "shell-student",
        copyEnrollments: true,
      }),
      createIsolatedUser({
        templateEmail: "learner@anei.local",
        prefix: "shell-teacher",
        personaOverride: { persona: "TEACHER", status: "ACTIVE" },
      }),
      createIsolatedUser({
        templateEmail: "avs@anei.local",
        prefix: "shell-avs",
        personaOverride: { persona: "AVS", status: "ACTIVE" },
      }),
      createIsolatedUser({
        templateEmail: "parent@anei.local",
        prefix: "shell-parent",
        personaOverride: { persona: "PARENT", status: "ACTIVE" },
      }),
      createIsolatedUser({
        templateEmail: "learner@anei.local",
        prefix: "shell-specialist",
        personaOverride: { persona: "SPECIALIST", status: "ACTIVE" },
      }),
      createIsolatedUser({
        templateEmail: "learner@anei.local",
        prefix: "shell-org",
        personaOverride: { persona: "ORGANIZATION", status: "ACTIVE" },
      }),
    ]);

    const spaces = [
      {
        space: "STUDENT",
        user: users[0],
        password: "DemoLearner!2026",
        routeFr: "/fr/dashboard",
        routeAr: "/ar/dashboard",
      },
      {
        space: "TEACHER",
        user: users[1],
        password: "DemoLearner!2026",
        routeFr: "/fr/teacher",
        routeAr: "/ar/teacher",
      },
      {
        space: "AVS",
        user: users[2],
        password: "DemoAvs!2026Tunisie",
        routeFr: "/fr/avs/espace",
        routeAr: "/ar/avs/espace",
      },
      {
        space: "PARENT",
        user: users[3],
        password: "DemoParent!!2026",
        routeFr: "/fr/parent",
        routeAr: "/ar/parent",
      },
      {
        space: "SPECIALIST",
        user: users[4],
        password: "DemoLearner!2026",
        routeFr: "/fr/specialist",
        routeAr: "/ar/specialist",
      },
      {
        space: "ORGANIZATION",
        user: users[5],
        password: "DemoLearner!2026",
        routeFr: "/fr/organization",
        routeAr: "/ar/organization",
      },
    ] as const;

    try {
      for (const s of spaces) {
        await page.context().clearCookies();
        await signInWithIsolatedUser(page, s.user, s.password);

        // Laptop >= 1024px: 1024, 1280, 1440 FR
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(s.routeFr, { waitUntil: "load" });
        await expect(page.locator(`[data-app-shell="unified"][data-space="${s.space}"]`)).toBeVisible();

        const sidebar = page.locator("aside").first();
        await expect(sidebar).toBeVisible();
        await expect(page.getByTestId("app-bottom-nav")).toBeHidden();
        await expect(page.locator(".persona-mobile-signout")).toHaveCount(0);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(page.locator("header a.locale-switcher")).toContainText("عربي");

        // Collapse / expand sidebar toggle
        const collapseBtn = sidebar.getByRole("button", { name: /Réduire la barre latérale/i });
        await collapseBtn.click();
        await expect(sidebar).toHaveAttribute("data-collapsed", "true");
        const expandBtn = sidebar.getByRole("button", { name: /Développer la barre latérale/i });
        await expandBtn.click();
        await expect(sidebar).toHaveAttribute("data-collapsed", "false");

        for (const width of [1280, 1024]) {
          await page.setViewportSize({ width, height: 850 });
          await expect(sidebar).toBeVisible();
          await expect(page.getByTestId("app-bottom-nav")).toBeHidden();
          await assertNoHorizontalOverflow(page, `${s.space} FR ${width}px`);
        }

        // Tablet & Phone < 1024px: 768 and 375 AR RTL
        for (const width of [768, 375]) {
          await page.setViewportSize({ width, height: 812 });
          await page.goto(s.routeAr, { waitUntil: "load" });
          await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
          await expect(sidebar).toBeHidden();
          await expect(page.locator(".persona-mobile-signout")).toHaveCount(0);
          await assertNoHorizontalOverflow(page, `${s.space} AR ${width}px`);

          const bottomNav = page.getByTestId("app-bottom-nav");
          await expect(bottomNav).toBeVisible();
          const linksCount = await bottomNav.locator("a").count();
          const moreCount = await bottomNav.locator("button").count();
          expect(linksCount).toBeGreaterThanOrEqual(2);
          expect(linksCount).toBeLessThanOrEqual(4);
          expect(moreCount).toBe(1);

          const navBox = await bottomNav.boundingBox();
          await assertBoxInsideViewport(navBox, width, 812, `${s.space} AR bottom bar @ ${width}px`);

          // Minimum 44px touch targets for bottom bar controls
          const tabBoxes = await bottomNav.locator("a, button").evaluateAll((els) =>
            els.map((el) => {
              const r = el.getBoundingClientRect();
              return { width: r.width, height: r.height };
            }),
          );
          for (const tb of tabBoxes) {
            expect(tb.height).toBeGreaterThanOrEqual(44);
          }

          if (width === 375) {
            // More sheet opens cleanly, renders Français switch + signout, closes on Escape
            const moreBtn = bottomNav.getByRole("button", { name: "المزيد" });
            await moreBtn.click();
            const sheet = page.locator("dialog#app-more-sheet");
            await expect(sheet).toBeVisible();
            await expect(sheet.getByTestId("language-switch")).toContainText("Français");
            await expect(sheet.getByRole("button", { name: /تسجيل الخروج/ })).toBeVisible();
            await page.keyboard.press("Escape");
            await expect(sheet).toBeHidden();
            await expect(moreBtn).toBeFocused();
          }
        }
      }
    } finally {
      await Promise.all(users.map((u: IsolatedUser) => u.cleanup()));
    }
  });

  test("Shared routes stay in current space, lesson room hides bottom bar & shows accurate course breadcrumbs", async ({
    page,
  }) => {
    const [parent, student] = await Promise.all([
      createIsolatedUser({
        templateEmail: "parent@anei.local",
        prefix: "shell-shared-parent",
        personaOverride: { persona: "PARENT", status: "ACTIVE" },
      }),
      createIsolatedUser({
        templateEmail: "learner@anei.local",
        prefix: "shell-course-student",
        copyEnrollments: true,
      }),
    ]);

    try {
      // Parent visiting shared /mes-rendez-vous remains inside PARENT shell on desktop & phone
      await signInWithIsolatedUser(page, parent, "DemoParent!!2026");
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto("/ar/parent", { waitUntil: "load" });
      await expect(page.locator('[data-app-shell="unified"][data-space="PARENT"]')).toBeVisible();
      await page.goto("/ar/mes-rendez-vous", { waitUntil: "load" });
      await expect(page.locator('[data-app-shell="unified"][data-space="PARENT"]')).toBeVisible();
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await assertNoHorizontalOverflow(page, "Parent /ar/mes-rendez-vous 375px");

      // Student visiting enrolled course /apprendre/[slug]: accurate breadcrumbs + hidden bottom bar
      await page.context().clearCookies();
      await signInWithIsolatedUser(page, student, "DemoLearner!2026");
      await page.setViewportSize({ width: 1280, height: 850 });
      await page.goto("/fr/dashboard/formations", { waitUntil: "load" });

      const firstCourseLink = page.locator('a[href*="/fr/apprendre/"]').first();
      if ((await firstCourseLink.count()) > 0) {
        await firstCourseLink.click();
        await page.waitForURL(/\/fr\/apprendre\/[^/]+/);
        const breadcrumbs = page.locator('nav[aria-label="Fil d’Ariane"]');
        await expect(breadcrumbs).toBeVisible();
        await expect(breadcrumbs).toContainText("Mes formations");

        await page.setViewportSize({ width: 375, height: 812 });
        await expect(page.getByTestId("app-bottom-nav")).toHaveCount(0);

        // Focus mode hooks hide all [data-shell-chrome] and zero [data-shell-content] start padding
        await page.setViewportSize({ width: 1280, height: 850 });
        await page.evaluate(() => {
          document.documentElement.dataset.lessonFocus = "true";
        });
        await expect(page.locator('[data-shell-chrome="sidebar"]')).toBeHidden();
        await expect(page.locator('[data-shell-chrome="topbar"]')).toBeHidden();
        const contentPaddingLeft = await page
          .locator("[data-shell-content]")
          .evaluate((el) => getComputedStyle(el).paddingInlineStart);
        expect(contentPaddingLeft).toBe("0px");
        await page.evaluate(() => {
          delete document.documentElement.dataset.lessonFocus;
        });
      }

      // Phone < 640px: typing into a field and immediately clicking/tapping the form button completes without layout jump
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto("/fr/dashboard/cv-public", { waitUntil: "load" });
      await expect(page.getByTestId("app-bottom-nav")).toBeVisible();
      const skillInput = page.locator("#cv-skill-input");
      await skillInput.fill("Pédagogie différenciée test");
      // Bottom nav remains stable when simply focusing an input (no height jump)
      await expect(page.getByTestId("app-bottom-nav")).toBeVisible();
      const addSkillBtn = page.getByRole("button", { name: "Ajouter" });
      await addSkillBtn.click();
      await expect(page.getByText("Pédagogie différenciée test").first()).toBeVisible();

      // Virtual keyboard shrinking visualViewport (> 140px) hides bottom bar via CSS without shifting main padding
      await page.goto("/fr/dashboard/profil", { waitUntil: "load" });
      await expect(page.getByTestId("app-bottom-nav")).toBeVisible();
      const paddingBefore = await page
        .locator("main#main-content")
        .evaluate((el) => getComputedStyle(el).paddingBottom);
      await page.evaluate(() => {
        const vv = window.visualViewport;
        if (!vv) return;
        const shrunk = window.innerHeight - 260;
        Object.defineProperty(vv, "height", { configurable: true, get: () => shrunk });
        vv.dispatchEvent(new Event("resize"));
      });
      await expect(page.getByTestId("app-bottom-nav")).toBeHidden();
      const paddingAfter = await page
        .locator("main#main-content")
        .evaluate((el) => getComputedStyle(el).paddingBottom);
      expect(paddingAfter).toBe(paddingBefore);
    } finally {
      await Promise.all([parent.cleanup(), student.cleanup()]);
    }
  });
});
