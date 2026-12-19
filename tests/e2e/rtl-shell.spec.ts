import { expect, test, type Locator, type Page } from "@playwright/test";
import { createIsolatedUser, signInWithIsolatedUser } from "./fixtures/isolated-auth";

const MOBILE_VIEWPORT = { width: 375, height: 812 } as const;
const DESKTOP_VIEWPORT = { width: 1280, height: 800 } as const;

async function expectRtlDocumentAndNoOverflow(page: Page) {
  const layout = await page.evaluate(() => ({
    dir: document.documentElement.getAttribute("dir"),
    lang: document.documentElement.getAttribute("lang"),
    computedDir: getComputedStyle(document.documentElement).direction,
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));

  expect(layout.dir).toBe("rtl");
  expect(layout.lang).toBe("ar");
  expect(layout.computedDir).toBe("rtl");
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.innerWidth);
}

async function isHorizontallyMirrored(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => {
    const style = getComputedStyle(el);
    const scale = style.scale?.trim() ?? "";
    if (scale && scale !== "none") {
      const firstToken = parseFloat(scale.split(/\s+/)[0] ?? "1");
      if (!Number.isNaN(firstToken) && firstToken < 0) {
        return true;
      }
    }
    const transform = style.transform;
    if (transform && transform !== "none") {
      const matrix = new DOMMatrixReadOnly(transform);
      if (matrix.a < 0) {
        return true;
      }
    }
    return false;
  });
}

async function expectHorizontalRtlOrder(locator: Locator, minItems = 2) {
  const count = await locator.count();
  expect(count).toBeGreaterThanOrEqual(minItems);
  const xs: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const item = locator.nth(i);
    if (await item.isVisible()) {
      const box = await item.boundingBox();
      if (box) xs.push(box.x);
    }
  }
  expect(xs.length).toBeGreaterThanOrEqual(minItems);
  for (let i = 1; i < xs.length; i += 1) {
    expect(xs[i - 1]).toBeGreaterThan(xs[i]);
  }
}

test.describe("RTL bidirectional shell guarantees (375px Arabic + nav mirroring)", () => {
  test("home page at 375px in AR has RTL root, no horizontal overflow, mirrored carousel icons, and mirrored main nav order", async ({
    page,
  }) => {
    await page.setViewportSize(MOBILE_VIEWPORT);
    await page.goto("/ar", { waitUntil: "domcontentloaded" });

    await expectRtlDocumentAndNoOverflow(page);

    // Home carousel prev/next icons are horizontally mirrored in RTL and prev appears on the inline-start (right) edge.
    const prevBtn = page.locator(".prototype-slide-previous");
    const nextBtn = page.locator(".prototype-slide-next");
    await expect(prevBtn).toBeVisible();
    await expect(nextBtn).toBeVisible();
    expect(await isHorizontallyMirrored(prevBtn.locator("svg").first())).toBe(true);
    expect(await isHorizontallyMirrored(nextBtn.locator("svg").first())).toBe(true);

    const prevBox = await prevBtn.boundingBox();
    const nextBox = await nextBtn.boundingBox();
    expect(prevBox).not.toBeNull();
    expect(nextBox).not.toBeNull();
    if (prevBox && nextBox) {
      expect(prevBox.x).toBeGreaterThan(nextBox.x);
    }

    // Main mobile drawer menu shows LTR-reversed visual order inside RTL shell (nav items keep LTR reading flow on right-aligned start edge).
    const menuTrigger = page.getByRole("button", { name: /القائمة|Menu/i }).first();
    await expect(menuTrigger).toBeVisible();
    await menuTrigger.click();
    const drawerDialog = page.locator('[role="dialog"]').first();
    await expect(drawerDialog).toBeVisible();
    const drawerChevrons = drawerDialog.locator("nav svg.rtl\\:-scale-x-100");
    if ((await drawerChevrons.count()) > 0) {
      expect(await isHorizontallyMirrored(drawerChevrons.first())).toBe(true);
    }

    // Verify top-level main nav order is physically mirrored in RTL (التنقل الرئيسي).
    await page.setViewportSize(DESKTOP_VIEWPORT);
    await page.goto("/ar", { waitUntil: "domcontentloaded" });
    await expectRtlDocumentAndNoOverflow(page);
    await expectHorizontalRtlOrder(page.locator('nav[aria-label="التنقل الرئيسي"] a'), 4);
  });

  test("courses list at 375px in AR has RTL root, no horizontal overflow, and mirrored directional icons", async ({
    page,
  }) => {
    await page.setViewportSize(MOBILE_VIEWPORT);
    await page.goto("/ar/formations", { waitUntil: "domcontentloaded" });

    await expectRtlDocumentAndNoOverflow(page);

    const directionalSvgs = page.locator("main svg.rtl\\:-scale-x-100");
    // The course list streams in behind its loading skeleton; wait for it instead of counting the skeleton.
    await expect(directionalSvgs.first()).toBeVisible({ timeout: 15_000 });
    expect(await isHorizontallyMirrored(directionalSvgs.first())).toBe(true);
  });

  test("learner dashboard at 375px in AR has RTL root, no horizontal overflow, and mirrored mobile nav order", async ({
    page,
  }) => {
    const learner = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "bidi-learner",
      name: "Bidi Learner",
      copyEnrollments: true,
    });

    await page.setViewportSize(MOBILE_VIEWPORT);
    await signInWithIsolatedUser(page, learner, "DemoLearner!2026", { locale: "ar" });
    await page.goto("/ar/dashboard", { waitUntil: "domcontentloaded" });

    await expectRtlDocumentAndNoOverflow(page);
    await expectHorizontalRtlOrder(page.locator(".student-mobile-nav a"), 3);

    const directionalSvgs = page.locator("main svg.rtl\\:-scale-x-100");
    // The dashboard streams its cards in; wait for them instead of counting the skeleton.
    await expect(directionalSvgs.first()).toBeVisible({ timeout: 15_000 });
    expect(await isHorizontallyMirrored(directionalSvgs.first())).toBe(true);
  });

  test("admin home at 375px in AR has RTL root, no horizontal overflow, and mirrored breadcrumb chevron", async ({
    page,
  }) => {
    const admin = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: "bidi-admin",
      name: "Bidi Admin",
      copyEnrollments: false,
    });

    await page.setViewportSize(MOBILE_VIEWPORT);
    await signInWithIsolatedUser(page, admin, "DemoAdmin!!2026", { locale: "ar" });
    await page.goto("/ar/admin", { waitUntil: "domcontentloaded" });

    await expectRtlDocumentAndNoOverflow(page);

    const breadcrumbNav = page.locator('nav[aria-label="مسار التنقل"]');
    await expect(breadcrumbNav).toBeVisible();
    const breadcrumbChevrons = breadcrumbNav.locator("svg");
    expect(await breadcrumbChevrons.count()).toBeGreaterThan(0);
    expect(await isHorizontallyMirrored(breadcrumbChevrons.first())).toBe(true);
  });
});
