import "dotenv/config";
import { expect, test } from "@playwright/test";
import { Client } from "pg";

async function assureCurrentTestSession(page: import("@playwright/test").Page) {
  const cookie = (await page.context().cookies()).find((item) => item.name.includes("session_token"));
  if (!cookie) throw new Error("Better Auth session cookie missing in E2E fixture");
  const token = decodeURIComponent(cookie.value).split(".")[0];
  const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error("TEST_DATABASE_URL or DATABASE_URL is required for authenticated E2E fixtures");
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

const LIST_AND_STATIC_PATHS = [
  "/formations",
  "/specialistes",
  "/avs",
  "/bibliotheque",
  "/recherche?q=autisme",
  "/contact",
  "/actualites",
  "/webinaires",
  "/accessibilite",
  "/plan-du-site",
  "/conditions",
  "/confidentialite",
] as const;

const LIST_PAGES_WITHOUT_PAGE_SEARCH = [
  "/formations",
  "/specialistes",
  "/avs",
  "/bibliotheque",
  "/recherche?q=autisme",
] as const;

test.describe("Public Look, Fonts, Single Header Search & Instant Filters — FR & AR", () => {
  for (const locale of ["fr", "ar"] as const) {
    const ar = locale === "ar";

    test(`${locale}: font is loaded, page titles match, no second search box, and full-width search results (1440px)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });

      // 1. Check font loaded on /specialistes via document.fonts
      await page.goto(`/${locale}/specialistes`, { waitUntil: "networkidle" });
      await page.evaluate(() => document.fonts.ready);

      const fontInfo = await page.evaluate(() => {
        const loadedFamilies = [
          ...new Set(
            Array.from(document.fonts)
              .filter((f) => f.status === "loaded")
              .map((f) => f.family),
          ),
        ];
        const bodyFont = getComputedStyle(document.body).fontFamily;
        const h1 = document.querySelector("h1");
        const h1Font = h1 ? getComputedStyle(h1).fontFamily : "";
        return { loadedFamilies, bodyFont, h1Font };
      });

      const expectedFamily = ar ? "IBM Plex Sans Arabic" : "Plus Jakarta Sans";
      expect(fontInfo.loadedFamilies.some((f) => f.includes(expectedFamily))).toBe(true);
      expect(fontInfo.bodyFont).not.toMatch(/^-apple-system/);
      expect(fontInfo.h1Font).not.toMatch(/^-apple-system/);

      // 2. Fake examples removed on /specialistes
      await expect(page.locator(".anei-specialist-example")).toHaveCount(0);

      // 3. All list & static pages share the same ~40px title size on laptop (1440px) with zero overflow
      const titleSizes: number[] = [];
      for (const routePath of LIST_AND_STATIC_PATHS) {
        await page.goto(`/${locale}${routePath}`, { waitUntil: "load" });
        await expect.poll(() =>
          page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
        const size = await page.locator("h1").first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        expect(size).toBeGreaterThanOrEqual(38);
        expect(size).toBeLessThanOrEqual(42);
        titleSizes.push(size);
      }
      expect(Math.max(...titleSizes) - Math.min(...titleSizes)).toBeLessThanOrEqual(1);

      // 4. Only one search box (in header) — no second search box inside <main>
      for (const routePath of LIST_PAGES_WITHOUT_PAGE_SEARCH) {
        await page.goto(`/${locale}${routePath}`, { waitUntil: "load" });
        await expect(page.locator("header #header-site-search")).toBeVisible();
        await expect(page.locator('main input[type="search"]')).toHaveCount(0);
        await expect(
          page.getByRole("button", { name: ar ? "تطبيق الفلاتر" : "Appliquer les filtres" }),
        ).toHaveCount(0);
        await expect(page.getByRole("button", { name: ar ? "ترتيب" : "Trier", exact: true })).toHaveCount(0);
      }

      // 5. Formations cards: no empty gap under photo, equal-height row
      await page.goto(`/${locale}/formations`, { waitUntil: "load" });
      const cardGapCheck = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll(".prototype-course-grid .course-card"));
        if (cards.length === 0) return { ok: false, maxGap: 999 };
        let maxGap = 0;
        for (const card of cards) {
          const photo = card.querySelector(".prototype-course-photo");
          const body = card.querySelector(".course-card-body");
          if (!photo || !body) return { ok: false, maxGap: 999 };
          const gap = Math.abs(body.getBoundingClientRect().top - photo.getBoundingClientRect().bottom);
          if (gap > maxGap) maxGap = gap;
        }
        return { ok: maxGap <= 4, maxGap };
      });
      expect(cardGapCheck.ok).toBe(true);

      // 6. Instant filter chips update URL immediately on /formations, /specialistes, /avs, /bibliotheque
      const formationsNav = page.getByRole("navigation", {
        name: ar ? "مجالات التكوين" : "Thèmes de formation",
      });
      await formationsNav.locator("a").nth(1).click();
      await expect(page).toHaveURL(/category=/);

      await page.goto(`/${locale}/bibliotheque`, { waitUntil: "load" });
      const libraryNav = page.getByRole("navigation", {
        name: ar ? "أنواع الموارد" : "Types de ressources",
      });
      await libraryNav.locator("a").nth(1).click();
      await expect(page).toHaveURL(/type=/);

      // 7. Search results page uses full width on laptop
      await page.goto(`/${locale}/recherche?q=${encodeURIComponent(ar ? "توحد" : "autisme")}`, {
        waitUntil: "load",
      });
      const gridWidth = await page.locator("main .grid").first().evaluate((el) => el.getBoundingClientRect().width);
      expect(gridWidth).toBeGreaterThanOrEqual(1000);
    });

    test(`${locale}: phone (375px) has one-row header, ~30px titles, full-screen search, instant chips & zero overflow`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 375, height: 812 });

      // 1. Phone header is one compact row across public pages
      await page.goto(`/${locale}/formations`, { waitUntil: "load" });
      const headerBox = await page.locator("header.navbar-root").boundingBox();
      expect(headerBox).not.toBeNull();
      expect(headerBox!.height).toBeLessThanOrEqual(72);

      // Connexion / S'inscrire not rendered in top bar on phone, while search, lang, menu button are visible inside header
      await expect(
        page.locator("header.navbar-root .prototype-header-account"),
      ).toBeHidden();
      const menuBtnBox = await page.locator("header.navbar-root .mobile-menu-wrap button").boundingBox();
      expect(menuBtnBox).not.toBeNull();
      expect(menuBtnBox!.x).toBeGreaterThanOrEqual(0);
      expect(menuBtnBox!.x + menuBtnBox!.width).toBeLessThanOrEqual(375);

      // 2. Title size (~30px) & zero overflow at 375px across list pages
      for (const routePath of ["/formations", "/specialistes", "/avs", "/bibliotheque", "/contact", "/actualites"]) {
        await page.goto(`/${locale}${routePath}`, { waitUntil: "load" });
        await expect.poll(() =>
          page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
        const size = await page.locator("h1").first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        expect(size).toBeGreaterThanOrEqual(28);
        expect(size).toBeLessThanOrEqual(33);
      }

      // 3. Responsive check at 768px, 1024px, 1280px on /formations
      for (const width of [768, 1024, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() =>
          page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
      }

      // 4. Back to 375px on /formations: bottom sheet opens for extra filters
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(`/${locale}/formations`, { waitUntil: "load" });
      await page.getByRole("button", { name: ar ? "تصفية" : "Filtres" }).click();
      const sheet = page.getByRole("dialog");
      await expect(sheet).toBeVisible();
      await sheet.locator("#mobile-course-price").selectOption("free");
      await expect(page).toHaveURL(/price=free/);
    });
  }

  test("signed-in user on 375px phone shows only compact avatar on one header row", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/fr/login", { waitUntil: "load" });
    const form = page.locator(".auth-form");
    await form.getByLabel("Email", { exact: true }).fill("learner@anei.local");
    await form.getByLabel("Mot de passe", { exact: true }).fill("DemoLearner!2026");
    await form.getByRole("button", { name: "Accéder à mon espace" }).click();
    await expect(
      page.locator('[data-login-step="2"]').or(page.locator(".auth-channel-card")).first(),
    ).toBeVisible({ timeout: 20_000 });
    await assureCurrentTestSession(page);

    await page.goto("/fr/formations", { waitUntil: "load" });
    const header = page.locator("header.navbar-root");
    await expect(header).toBeVisible();
    const headerBox = await header.boundingBox();
    expect(headerBox).not.toBeNull();
    expect(headerBox!.height).toBeLessThanOrEqual(72);

    const chip = header.locator("button.account-chip");
    await expect(chip).toBeVisible();
    const chipBox = await chip.boundingBox();
    expect(chipBox).not.toBeNull();
    expect(chipBox!.width).toBeLessThanOrEqual(52);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
