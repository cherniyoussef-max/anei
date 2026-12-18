import "dotenv/config";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { Client } from "pg";
import { seedAutismData } from "../../scripts/seed-autism-course";
import {
  createIsolatedUser,
  getTestDbUrl,
  signInWithIsolatedUser,
  type IsolatedUser,
} from "./fixtures/isolated-auth";

async function saveOptionalReportShot(page: Page, filename: string) {
  const dir = process.env.ANEI_REPORT_SCREENSHOT_DIR?.trim();
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  const buf = await page.screenshot({ fullPage: false });
  await writeFile(path.join(dir, filename), buf);
}

async function dispatchTouchSwipe(
  page: Page,
  target: Locator,
  deltaX: number,
  deltaY = 0,
  steps = 8,
) {
  const box = await target.boundingBox();
  if (!box) throw new Error("Swipe target has no bounding box");
  const startX = box.x + box.width * 0.5;
  const startY = box.y + box.height * 0.5;

  await page.evaluate(
    async ({ x0, y0, dx, dy, n }) => {
      const el = document.elementFromPoint(x0, y0) as HTMLElement | null;
      if (!el) throw new Error("No element at swipe start coordinates");
      const pointerId = 42;
      const fire = (type: string, x: number, y: number) => {
        el.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId,
            pointerType: "touch",
            isPrimary: true,
            clientX: x,
            clientY: y,
            buttons: type === "pointerup" ? 0 : 1,
          }),
        );
      };
      fire("pointerdown", x0, y0);
      for (let i = 1; i <= n; i += 1) {
        fire("pointermove", x0 + (dx * i) / n, y0 + (dy * i) / n);
      }
      fire("pointerup", x0 + dx, y0 + dy);
    },
    { x0: startX, y0: startY, dx: deltaX, dy: deltaY, n: steps },
  );
}

test.describe.serial("Round 7 Study Flashcards & Daily Review UX", () => {
  let desktopUser: IsolatedUser | null = null;
  let mobileUser: IsolatedUser | null = null;

  test.beforeAll(async () => {
    const dbUrl = getTestDbUrl();
    const client = new Client({ connectionString: dbUrl });
    await client.connect();
    try {
      await client.query("SELECT pg_advisory_lock(994433)");
      const res = await client.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
         FROM lesson_flashcards lf
         JOIN lessons l ON l.id = lf.lesson_id
         JOIN courses c ON c.id = l.course_id
         WHERE c.slug = 'trouble-spectre-autisme-accompagnement-scolaire'`,
      );
      if (Number(res.rows[0]?.cnt ?? "0") === 0) {
        await seedAutismData(dbUrl);
        execFileSync("npx", ["tsx", "--conditions=react-server", "scripts/seed-learning-upgrade.ts"], {
          stdio: "inherit",
          env: { ...process.env, DATABASE_URL: dbUrl },
        });
      }
    } finally {
      await client.query("SELECT pg_advisory_unlock(994433)").catch(() => undefined);
      await client.end();
    }

    desktopUser = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "r7-fc-desk",
      enrollSlugs: ["trouble-spectre-autisme-accompagnement-scolaire"],
    });
    mobileUser = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "r7-fc-mob",
      enrollSlugs: ["trouble-spectre-autisme-accompagnement-scolaire"],
    });
  });

  test.afterAll(async () => {
    await desktopUser?.cleanup();
    await mobileUser?.cleanup();
  });

  test("Desktop 1440px FR: 3:2 card, flip click/Space, grading persists comprises on reload, ⋯ list view, end summary, reduced motion & daily review modal", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Desktop suite runs on chromium project");
    test.setTimeout(90_000);

    await page.setViewportSize({ width: 1440, height: 900 });
    await signInWithIsolatedUser(page, desktopUser!, "DemoLearner!2026");

    // 1. Daily Review Modal & Dashboard block ("Révision du jour", zero "SM-2") while cards are due
    await page.goto("/fr/dashboard");
    const banner = page.locator(".daily-review-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("Révision du jour");
    await expect(banner).not.toContainText("SM-2");

    await banner.getByRole("button", { name: /Démarrer la révision|Lancer une révision/ }).click();
    const modal = page.getByRole("dialog", { name: "Révision du jour" });
    await expect(modal).toBeVisible();
    await expect(modal).toContainText("Révision du jour");
    await expect(modal).not.toContainText("SM-2");
    await expect(modal.locator("[data-recall-flip]")).toBeVisible();
    await modal.locator("[data-recall-flip]").click();
    await expect(modal.getByRole("button", { name: "Je savais", exact: true })).toBeVisible();
    await expect
      .poll(() =>
        modal.locator(".lesson-recall-flipcard-inner").evaluate((el) => {
          const t = getComputedStyle(el).transform;
          return t.startsWith("matrix3d(-1,") || t.startsWith("matrix(-1,");
        }),
      )
      .toBe(true);
    await saveOptionalReportShot(page, "after-fr-1440-daily-review.png");
    await modal.getByRole("button", { name: "Fermer", exact: true }).click();
    await expect(modal).toHaveCount(0);

    await page.goto("/fr/apprendre/trouble-spectre-autisme-accompagnement-scolaire");
    await page.locator('[data-stage-tab="recall"]').click();
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "recall");

    const recall = page.locator("#lesson-recall");
    const flipCard = recall.locator("[data-recall-flip]");
    await expect(flipCard).toBeVisible();

    // 2. Card geometry (~3:2, <=640px wide), no dots, ⋯ menu, quiet quiz link, desktop hint
    await expect(recall.locator(".lesson-recall-dots")).toHaveCount(0);
    await expect(recall.locator("[data-recall-more-menu-trigger]")).toBeVisible();
    await expect(recall.locator(".lesson-recall-hint-desktop")).toBeVisible();
    await expect(recall.locator(".lesson-recall-hint-touch")).toBeHidden();
    await expect(recall.locator(".lesson-recall-quiet-quiz-link")).toBeVisible();

    const cardBox = await flipCard.boundingBox();
    expect(cardBox).not.toBeNull();
    expect(cardBox!.width).toBeLessThanOrEqual(642);
    expect(cardBox!.width / cardBox!.height).toBeGreaterThan(1.3);
    expect(cardBox!.width / cardBox!.height).toBeLessThan(1.7);

    await expect(recall.locator(".lesson-recall-counter")).toContainText("0 / 5 comprises");
    await expect(recall.locator(".lesson-recall-step")).toHaveText("1 / 5");
    await saveOptionalReportShot(page, "after-fr-1440-front.png");

    // 3. Flip by click -> shows Réponse side + À revoir / Je savais
    await flipCard.click();
    await expect(flipCard).toHaveAttribute("aria-pressed", "true");
    await expect(recall.getByText("Réponse", { exact: true })).toBeVisible();
    await expect(recall.getByRole("button", { name: "À revoir", exact: true })).toBeVisible();
    await expect(recall.getByRole("button", { name: "Je savais", exact: true })).toBeVisible();
    await expect
      .poll(() =>
        recall.locator(".lesson-recall-flipcard-inner").evaluate((el) => {
          const t = getComputedStyle(el).transform;
          return t.startsWith("matrix3d(-1,") || t.startsWith("matrix(-1,");
        }),
      )
      .toBe(true);
    await saveOptionalReportShot(page, "after-fr-1440-back.png");

    // Flip back by Space key
    await flipCard.focus();
    await page.keyboard.press("Space");
    await expect(flipCard).toHaveAttribute("aria-pressed", "false");

    // Flip again by Space and grade card 1 as "Je savais" -> moves to card 2 and persists to DB
    await page.keyboard.press("Space");
    await expect(flipCard).toHaveAttribute("aria-pressed", "true");
    const review1Promise = page.waitForResponse(
      (res) => res.url().includes("/api/learning/reviews") && res.request().method() === "POST" && res.status() === 200,
    );
    await recall.getByRole("button", { name: "Je savais", exact: true }).click();
    await review1Promise;
    await expect(recall.locator(".lesson-recall-step")).toHaveText("2 / 5");
    await expect(recall.locator(".lesson-recall-counter")).toContainText("1 / 5 comprises");

    // 4. Reload page -> "1 / 5 comprises" persists!
    await page.reload();
    await page.locator('[data-stage-tab="recall"]').click();
    await expect(recall.locator(".lesson-recall-counter")).toContainText("1 / 5 comprises");

    // 5. List view via ⋯ menu -> answers revealed inline
    await recall.locator("[data-recall-more-menu-trigger]").click();
    await expect(recall.getByRole("menuitem", { name: "Toutes les cartes" })).toBeVisible();
    await expect(recall.getByRole("menuitem", { name: "Plein écran" })).toBeVisible();
    await recall.getByRole("menuitem", { name: "Toutes les cartes" }).click();
    await expect(recall.locator(".lesson-recall-mini-card")).toHaveCount(5);
    await expect(recall.locator(".lesson-recall-mini-answer").first()).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await saveOptionalReportShot(page, "after-fr-1440-listview.png");
    await recall.getByRole("button", { name: "Mode carte" }).click();

    // 6. Complete all 5 cards (4 Je savais, 1 À revoir) -> end-of-deck summary + Continuer vers le quiz
    for (let i = 0; i < 5; i += 1) {
      await flipCard.click();
      await expect(flipCard).toHaveAttribute("aria-pressed", "true");
      const reqPromise = page.waitForResponse(
        (res) => res.url().includes("/api/learning/reviews") && res.request().method() === "POST" && res.status() === 200,
      );
      if (i === 1) {
        await recall.getByRole("button", { name: "À revoir", exact: true }).click();
      } else {
        await recall.getByRole("button", { name: "Je savais", exact: true }).click();
      }
      await reqPromise;
    }

    const summary = recall.locator("[data-recall-summary]");
    await expect(summary).toBeVisible();
    await expect(summary).toContainText("4 sues, 1 à revoir");
    const quizCta = summary.locator("[data-stage-primary-cta]");
    await expect(quizCta).toContainText("Continuer vers le quiz");
    await saveOptionalReportShot(page, "after-fr-1440-summary.png");

    // 7. Reduced motion: instant flip swap
    await page.emulateMedia({ reducedMotion: "reduce" });
    await summary.getByRole("button", { name: "Revoir la série" }).click();
    await expect(flipCard).toBeVisible();
    const transitionDur = await recall
      .locator(".lesson-recall-flipcard-inner")
      .evaluate((el) => Number.parseFloat(getComputedStyle(el).transitionDuration));
    expect(transitionDur).toBeLessThanOrEqual(0.001);
    await flipCard.click();
    await expect(flipCard).toHaveAttribute("aria-pressed", "true");

    // 8. Save failure (429) shows polite inline retry note without blocking instant UI, and retry succeeds
    let shouldFailSave = true;
    await page.route("**/api/learning/reviews", async (route) => {
      if (route.request().method() === "POST" && shouldFailSave) {
        shouldFailSave = false;
        await route.fulfill({
          status: 429,
          contentType: "application/json",
          body: JSON.stringify({ error: "RATE_LIMITED" }),
        });
        return;
      }
      await route.continue();
    });

    await recall.getByRole("button", { name: "Je savais", exact: true }).click();
    await expect(recall.locator(".lesson-recall-step")).toHaveText("2 / 5");
    const saveWarning = recall.locator("[data-recall-save-warning]");
    await expect(saveWarning).toBeVisible();
    await expect(saveWarning).toContainText("Non enregistré, réessayez");

    const retryResPromise = page.waitForResponse(
      (res) => res.url().includes("/api/learning/reviews") && res.request().method() === "POST" && res.status() === 200,
    );
    await saveWarning.locator("[data-recall-save-retry]").click();
    await retryResPromise;
    await expect(saveWarning).toHaveCount(0);
    await page.unroute("**/api/learning/reviews");
  });

  test("Mobile 375px FR & AR RTL + 812x375 landscape: touch hint, ~60% height card, tap flip, swipe grade, RTL bounds & zero overflow", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Mobile suite runs on mobile-chromium project");
    test.setTimeout(90_000);

    await page.setViewportSize({ width: 375, height: 812 });
    await signInWithIsolatedUser(page, mobileUser!, "DemoLearner!2026");

    // FR 375 portrait check
    await page.goto("/fr/apprendre/trouble-spectre-autisme-accompagnement-scolaire");
    await page.locator('[data-stage-tab="recall"]').click();
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "recall");
    const recall = page.locator("#lesson-recall");
    await expect(recall.locator(".lesson-recall-hint-touch")).toBeVisible();
    await expect(recall.locator(".lesson-recall-hint-desktop")).toBeHidden();
    const frCardBox = await recall.locator("[data-recall-flip]").boundingBox();
    expect(frCardBox).not.toBeNull();
    expect(frCardBox!.height).toBeGreaterThanOrEqual(340);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await saveOptionalReportShot(page, "after-fr-375-front.png");
    await recall.locator("[data-recall-flip]").tap();
    await expect(recall.locator("[data-recall-flip]")).toHaveAttribute("aria-pressed", "true");
    await expect
      .poll(() =>
        recall.locator(".lesson-recall-flipcard-inner").evaluate((el) => {
          const t = getComputedStyle(el).transform;
          return t.startsWith("matrix3d(-1,") || t.startsWith("matrix(-1,");
        }),
      )
      .toBe(true);
    await saveOptionalReportShot(page, "after-fr-375-back.png");

    // AR 375 portrait RTL check
    await page.goto("/ar/apprendre/trouble-spectre-autisme-accompagnement-scolaire");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.locator('[data-stage-tab="recall"]').click();
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "recall");
    await expect(recall.locator(".lesson-recall-hint-touch")).toBeVisible();
    await expect(recall.locator(".lesson-recall-step")).toHaveText("1 / 5");
    await saveOptionalReportShot(page, "after-ar-375-front.png");

    // Tap flips card -> shows Arabic Réponse side & buttons
    const arFlip = recall.locator("[data-recall-flip]");
    await arFlip.tap();
    await expect(arFlip).toHaveAttribute("aria-pressed", "true");
    await expect(recall.getByText("الإجابة", { exact: true })).toBeVisible();
    await expect(recall.getByRole("button", { name: "تحتاج مراجعة", exact: true })).toBeVisible();
    await expect(recall.getByRole("button", { name: "كنت أعرفها", exact: true })).toBeVisible();
    await expect
      .poll(() =>
        recall.locator(".lesson-recall-flipcard-inner").evaluate((el) => {
          const t = getComputedStyle(el).transform;
          return t.startsWith("matrix3d(-1,") || t.startsWith("matrix(-1,");
        }),
      )
      .toBe(true);
    await saveOptionalReportShot(page, "after-ar-375-back.png");

    // Swipe left in RTL on flipped card = "كنت أعرفها" (known) -> advances to 2 / 5 & updates counter!
    const swipeGradePromise = page.waitForResponse(
      (res) => res.url().includes("/api/learning/reviews") && res.request().method() === "POST" && res.status() === 200,
    );
    await dispatchTouchSwipe(page, recall.locator("[data-recall-swipe-area]"), -160, 0);
    await swipeGradePromise;
    await expect(recall.locator(".lesson-recall-step")).toHaveText("2 / 5");
    await expect(recall.locator(".lesson-recall-counter")).toContainText("1 / 5 مفهومة");

    // AR Dashboard daily review block at 375x812
    await page.goto("/ar/dashboard");
    await expect(page.locator(".daily-review-banner")).toContainText("مراجعة اليوم");
    await expect(page.locator(".daily-review-banner")).not.toContainText("SM-2");
    await page.locator(".daily-review-banner").getByRole("button").click();
    const arModal = page.getByRole("dialog", { name: "مراجعة اليوم" });
    await expect(arModal).toBeVisible();
    await expect(arModal).toContainText("مراجعة اليوم");
    await expect(arModal).not.toContainText("SM-2");
    const arHeaderTitle = arModal.locator("#daily-review-modal-title");
    await expect(arHeaderTitle).toBeVisible();
    const arHeaderBox = await arHeaderTitle.boundingBox();
    expect(arHeaderBox).not.toBeNull();
    expect(arHeaderBox!.y).toBeGreaterThanOrEqual(0);
    const arModalBox = await arModal.boundingBox();
    expect(arModalBox).not.toBeNull();
    expect(arModalBox!.y).toBeGreaterThanOrEqual(0);
    expect(arModalBox!.y + arModalBox!.height).toBeLessThanOrEqual(812);
    await saveOptionalReportShot(page, "after-ar-375-daily-review.png");
    await arModal.getByRole("button", { name: "إغلاق", exact: true }).click();

    // Landscape 812x375 bounds check: zero clipped controls
    await page.goto("/ar/apprendre/trouble-spectre-autisme-accompagnement-scolaire");
    await page.locator('[data-stage-tab="recall"]').click();
    await expect(page.locator(".lesson-stage-shell")).toHaveAttribute("data-active-stage", "recall");
    await page.setViewportSize({ width: 812, height: 375 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const landscapeClipped = await page.evaluate(() => {
      const vw = window.innerWidth;
      const items = Array.from(document.querySelectorAll<HTMLElement>("#lesson-recall button, #lesson-recall a"));
      return items
        .filter((el) => {
          const st = getComputedStyle(el);
          if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) <= 0.05) return false;
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return false;
          return r.left < -2 || r.right > vw + 2;
        })
        .map((el) => el.textContent?.trim() || el.tagName);
    });
    expect(landscapeClipped).toEqual([]);
  });
});
