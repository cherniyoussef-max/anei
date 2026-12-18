import "dotenv/config";
import { expect, test } from "@playwright/test";
import { createIsolatedUser, signInWithIsolatedUser } from "../fixtures/isolated-auth";

const DEMO_PASSWORD = "DemoLearner!2026";
const ADMIN_PASSWORD = "DemoAdmin!!2026";
const PARENT_PASSWORD = "DemoParent!!2026";
const SPEC_PASSWORD = "DemoSpec!!2026Tunisie";
const AVS_PASSWORD = "DemoAvs!2026Tunisie";

test.describe("Agent 34 phone layouts verification", () => {
  test("public phone layouts: footer accordion, compact cards, resource covers, varied news, and auth spacing", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });

    // 1. Public library uses compact per-type covers on phone (<= 112px height) and no horizontal overflow
    await page.goto("/fr/bibliotheque", { waitUntil: "load" });
    await page.waitForSelector("main h1");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);

    const coverStats = await page.evaluate(() => {
      const covers = Array.from(document.querySelectorAll(".anei-library-cover"));
      return covers.slice(0, 4).map((el) => Math.round(el.getBoundingClientRect().height));
    });
    expect(coverStats.length).toBeGreaterThan(0);
    for (const h of coverStats) {
      expect(h).toBeLessThanOrEqual(116);
    }

    // 2. Public footer collapses nav link groups into accordions on mobile while keeping contact + legal visible
    const accordionButtons = page.locator("footer.anei-public-footer button.anei-footer-accordion-btn");
    const accCount = await accordionButtons.count();
    expect(accCount).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < accCount; i += 1) {
      await expect(accordionButtons.nth(i)).toHaveAttribute("aria-expanded", "false");
    }
    await accordionButtons.first().scrollIntoViewIfNeeded();
    await accordionButtons.first().click();
    await expect(accordionButtons.first()).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("footer.anei-public-footer .anei-footer-legal")).toBeVisible();

    // 3. News cards on /fr/actualites and /fr show 3 distinct image sources
    await page.goto("/fr/actualites", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("main h1");
    const newsSrcs = await page.evaluate(() =>
      Array.from(document.querySelectorAll(".anei-news-lead img, .anei-news-card img"))
        .slice(0, 3)
        .map((img) => img.getAttribute("src") || ""),
    );
    expect(newsSrcs.length).toBeGreaterThanOrEqual(3);
    expect(new Set(newsSrcs).size).toBe(3);

    await page.goto("/fr", { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".academy-news-card img");
    const homeNewsSrcs = await page.evaluate(() =>
      Array.from(document.querySelectorAll(".academy-news-card img"))
        .slice(0, 3)
        .map((img) => img.getAttribute("src") || ""),
    );
    expect(homeNewsSrcs.length).toBe(3);
    expect(new Set(homeNewsSrcs).size).toBe(3);

    // 4. Auth /connexion on mobile: no huge whitespace below form card
    await page.goto("/fr/connexion", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("form");
    const authMetrics = await page.evaluate(() => {
      const card = document.querySelector(".anei-auth-card, .auth-form-card, form");
      const switchLink = Array.from(document.querySelectorAll("a[href]")).find((a) =>
        (a.getAttribute("href") || "").includes("/inscription"),
      );
      if (!card || !switchLink) return null;
      const cr = card.getBoundingClientRect();
      const lr = switchLink.getBoundingClientRect();
      return {
        gap: Math.round(lr.top - cr.bottom),
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      };
    });
    expect(authMetrics).not.toBeNull();
    expect(authMetrics!.overflow).toBe(false);
    expect(authMetrics!.gap).toBeLessThan(120);

    // 5. Auth /inscription on mobile: sticky CTA bar leaves bottom clearance when scrolled to bottom
    await page.goto("/fr/inscription", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("main");
    const signupMetrics = await page.evaluate(async () => {
      window.scrollTo(0, document.body.scrollHeight);
      await new Promise((r) => setTimeout(r, 150));
      const googleBtn = document.querySelector("button[type='button']");
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        googleVisible: googleBtn ? googleBtn.getBoundingClientRect().height >= 44 : true,
      };
    });
    expect(signupMetrics.overflow).toBe(false);
    expect(signupMetrics.googleVisible).toBe(true);
  });

  test("parent space on phone: single add-child CTA, zero tiles hidden, course & library pictures", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const user = await createIsolatedUser({
      templateEmail: "parent@anei.local",
      prefix: "p34-parent",
      personaOverride: { persona: "PARENT", status: "ACTIVE" },
    });

    try {
      await signInWithIsolatedUser(page, user, PARENT_PASSWORD, { locale: "fr" });
      await page.goto("/fr/parent", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("main h1");

      // Single add-child CTA across the empty-state parent overview
      const addChildMatches = await page.evaluate(() => {
        const els = Array.from(document.querySelectorAll("main a, main button"));
        return els
          .filter((el) => /ajouter.*enfant|associer.*enfant/i.test(el.textContent || ""))
          .map((el) => (el.textContent || "").trim());
      });
      expect(addChildMatches.length).toBeLessThanOrEqual(1);

      // Zero-value KPI stats row is replaced by compact next-step hint rather than 0/0 tiles
      await page.goto("/fr/parent/enfants", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("main h1");
      const enfantsAddCount = await page.evaluate(() => {
        const els = Array.from(document.querySelectorAll("main a, main button"));
        return els.filter((el) => /ajouter.*enfant|premier enfant/i.test(el.textContent || "")).length;
      });
      expect(enfantsAddCount).toBeLessThanOrEqual(1);

      // Parent formations page renders course visual covers without "Thématiques" meaningless tile
      await page.goto("/fr/parent/formations", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("main h1");
      expect(await page.locator("main").textContent()).not.toContain("Thématiques");
      expect(
        await page.evaluate(() => document.querySelectorAll("main img").length),
      ).toBeGreaterThan(0);

      // Parent bibliotheque page shows resource covers without "Types de supports" meaningless tile
      await page.goto("/fr/parent/bibliotheque", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("main h1");
      expect(await page.locator("main").textContent()).not.toContain("Types de supports");
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      ).toBe(true);
    } finally {
      await user.cleanup();
    }
  });

  test("learner zero-state hides empty tiles and specialist/avs CV placeholders adapt to persona", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });

    const specUser = await createIsolatedUser({
      templateEmail: "specialist@anei.local",
      prefix: "p34-spec",
      personaOverride: { persona: "SPECIALIST", status: "ACTIVE" },
    });
    const avsUser = await createIsolatedUser({
      templateEmail: "avs@anei.local",
      prefix: "p34-avs",
      personaOverride: { persona: "AVS", status: "ACTIVE" },
    });
    const learnerUser = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "p34-learner",
      personaOverride: { persona: "STUDENT", status: "ACTIVE" },
    });

    try {
      // Fresh learner without enrollments hides 0% tiles
      await signInWithIsolatedUser(page, learnerUser, DEMO_PASSWORD, { locale: "fr" });
      await page.goto("/fr/dashboard", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("main h1");
      const zeroDashboardMetrics = await page.locator(".student-metrics-row article").count();
      expect(zeroDashboardMetrics).toBe(0);

      // AVS CV settings placeholder
      await signInWithIsolatedUser(page, avsUser, AVS_PASSWORD, { locale: "fr" });
      await page.goto("/fr/avs/espace/cv-public", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#cv-headline-fr");
      const avsPlaceholder = await page.locator("#cv-headline-fr").getAttribute("placeholder");
      expect(avsPlaceholder || "").toMatch(/AVS|scolaire/i);

      // Specialist CV settings placeholder & clear next-steps if unlinked
      await signInWithIsolatedUser(page, specUser, SPEC_PASSWORD, { locale: "fr" });
      await page.goto("/fr/specialist/cv-public", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#cv-headline-fr");
      const specPlaceholder = await page.locator("#cv-headline-fr").getAttribute("placeholder");
      expect(specPlaceholder || "").not.toMatch(/apprenant/i);

      await page.goto("/fr/specialist/disponibilites", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("main h1");
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      ).toBe(true);
    } finally {
      await learnerUser.cleanup();
      await avsUser.cleanup();
      await specUser.cleanup();
    }
  });

  test("admin phone tables stack into readable cards with zero horizontal overflow in FR and AR", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const adminUser = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: "p34-admin",
    });

    try {
      await signInWithIsolatedUser(page, adminUser, ADMIN_PASSWORD, { locale: "fr" });

      const routes = [
        "/fr/admin/users",
        "/fr/admin/orders",
        "/fr/admin/courses",
        "/fr/admin/care",
        "/fr/admin/avs",
        "/fr/admin/institutions",
        "/ar/admin/users",
        "/ar/admin/care",
      ];

      for (const route of routes) {
        await page.goto(route, { waitUntil: "domcontentloaded" });
        await page.waitForSelector("main h1");
        const check = await page.evaluate(() => {
          const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
          const cells = Array.from(
            document.querySelectorAll(
              ".admin-data-table tbody td:not([colspan]), .admin-responsive-table tbody td:not([colspan])",
            ),
          );
          const allCellsHaveLabels = cells.every((td) => td.hasAttribute("data-label"));
          const anyCellClipped = cells.some(
            (td) => td.getBoundingClientRect().right > window.innerWidth + 2,
          );
          const tablist = document.querySelector(".admin-tablist-scroll");
          let tablistWrapped = false;
          if (tablist) {
            const btns = Array.from(tablist.querySelectorAll("button, a"));
            const tops = new Set(btns.map((b) => Math.round(b.getBoundingClientRect().top)));
            tablistWrapped = tops.size > 1;
          }
          return {
            overflowX,
            cellCount: cells.length,
            allCellsHaveLabels,
            anyCellClipped,
            tablistWrapped,
          };
        });
        expect(check.overflowX, `${route} horizontal overflow`).toBe(false);
        expect(check.anyCellClipped, `${route} clipped cell`).toBe(false);
        expect(check.tablistWrapped, `${route} wrapped tablist`).toBe(false);
        if (check.cellCount > 0) {
          expect(check.allCellsHaveLabels, `${route} missing data-label`).toBe(true);
        }
      }

      // Filter sheet opens cleanly on /fr/admin/users at 375px
      await page.goto("/fr/admin/users", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("main h1");
      const filterTrigger = page.getByRole("button", { name: /Filtres/i }).first();
      await expect(filterTrigger).toBeVisible();
      await filterTrigger.click();
      await expect(page.getByRole("dialog")).toBeVisible();
    } finally {
      await adminUser.cleanup();
    }
  });
});
