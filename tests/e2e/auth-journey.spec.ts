import "dotenv/config";
import { test, expect } from "@playwright/test";
import {
  createIsolatedUser,
  isolateRateLimitFingerprint,
  signInWithIsolatedUser,
  type IsolatedUser,
} from "./fixtures/isolated-auth";

let pendingTeacher: IsolatedUser | null = null;

test.describe.serial("Phase 4 & 5 — Account Creation Journey Redesign", () => {
  test.beforeAll(async () => {
    pendingTeacher = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "pending-teacher",
      name: "Karim Enseignant",
      personaOverride: { persona: "TEACHER", status: "PENDING_REVIEW" },
    });
  });

  test.afterAll(async () => {
    await pendingTeacher?.cleanup();
  });

  test("Verify Email Page displays clean AuthShell progress, masked email, and tips", async ({ page }) => {
    await page.goto("/fr/verify-email?email=test%40exemple.com");

    await expect(page.getByRole("progressbar", { name: "ÉTAPE 2 SUR 2" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Vérifiez votre boîte e-mail" })).toBeVisible();
    await expect(page.getByText("t***@exemple.com", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /Renvoyer l’e-mail de confirmation/ })).toBeVisible();
  });

  test("Phase 5: Verification Channel renders interactive channel card and OTP step", async ({ page }) => {
    await isolateRateLimitFingerprint(page);
    await signInWithIsolatedUser(page, pendingTeacher!, "DemoLearner!2026", { assureSession: false });
    await page.goto("/fr/verification-channel");

    const channelCard = page.locator(".auth-channel-card").first();
    await expect(channelCard).toBeVisible();
    await expect(channelCard).toHaveClass(/is-selected/);
    await expect(page.getByRole("button", { name: /Envoyer le code de vérification/ })).toBeVisible();
  });

  test("Phase 5: Pending Review displays teacher persona card, 4-step timeline, and waiting links", async ({ page }) => {
    await signInWithIsolatedUser(page, pendingTeacher!, "DemoLearner!2026", { assureSession: true });

    await page.goto("/fr/pending-review");
    await expect(page.locator(".pending-review-card")).toBeVisible();
    await expect(page.locator(".pending-status-badge")).toContainText("Examen académique en cours");
    await expect(page.locator(".pending-timeline .timeline-step")).toHaveCount(4);
    await expect(page.locator(".pending-waiting-card")).toBeVisible();
    await expect(page.locator('a[href*="/formations"]')).toBeVisible();
  });
});
