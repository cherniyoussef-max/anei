import "dotenv/config";
import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { Client } from "pg";
import {
  createIsolatedUser,
  getTestDbUrl,
  isolateRateLimitFingerprint,
  verifyIsolatedRunDatabaseOwnership,
  type IsolatedUser,
} from "./fixtures/isolated-auth";

let oauthLikeUser: IsolatedUser | null = null;
let assuredCredentialsUser: IsolatedUser | null = null;

test.describe.serial("Google OAuth & Normal Auth Unified Pipeline", () => {
  test.beforeAll(async () => {
    oauthLikeUser = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "google-pipeline-avs",
      name: "Salma Ben Ali",
    });

    const db = new Client({ connectionString: getTestDbUrl() });
    await db.connect();
    try {
      await verifyIsolatedRunDatabaseOwnership(db);
      // Convert isolated user into a fresh un-onboarded Google OAuth-equivalent state
      await db.query(`DELETE FROM persona_membership WHERE user_id = $1`, [oauthLikeUser.userId]);
      await db.query(`DELETE FROM user_profile WHERE user_id = $1`, [oauthLikeUser.userId]);
      await db.query(`DELETE FROM user_onboarding_analytics WHERE user_id = $1`, [oauthLikeUser.userId]);
      await db.query(`DELETE FROM auth_event WHERE user_id = $1`, [oauthLikeUser.userId]);
      await db.query(
        `UPDATE "user" SET phone = NULL, profile_type = 'learner', email_verified = true WHERE id = $1`,
        [oauthLikeUser.userId],
      );
      await db.query(
        `INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at)
         VALUES ($1, $2, 'google', $3, now(), now())`,
        [randomUUID(), `google-sub-${randomUUID()}`, oauthLikeUser.userId],
      );
    } finally {
      await db.end();
    }

    assuredCredentialsUser = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "normal-login-parity",
      name: "Yassine Normal",
    });
  });

  test.afterAll(async () => {
    const db = new Client({ connectionString: getTestDbUrl() });
    await db.connect();
    try {
      await verifyIsolatedRunDatabaseOwnership(db);
      for (const u of [oauthLikeUser, assuredCredentialsUser]) {
        if (!u) continue;
        await db.query(`DELETE FROM crm_contact WHERE created_by_user_id = $1 OR linked_user_id = $1`, [u.userId]).catch(() => undefined);
      }
    } finally {
      await db.end();
    }
    await oauthLikeUser?.cleanup();
    await assuredCredentialsUser?.cleanup();
  });

  test("post-login preserves persona + next, completes unified CompleteProfileForm for AVS, persists analytics, and opens unified OTP UI", async ({
    page,
  }) => {
    await isolateRateLimitFingerprint(page);
    const validPrefixes = ["2", "4", "5", "7", "9"];
    const prefix = validPrefixes[Math.floor(Math.random() * validPrefixes.length)];
    const uniquePhone = `${prefix}${String(Math.floor(1000000 + Math.random() * 8999999)).slice(0, 7)}`;
    const user = oauthLikeUser!;

    // Establish authenticated session (simulating Better Auth session created by Google callback)
    const signInRes = await page.request.post("/api/auth/sign-in/email", {
      data: { email: user.email, password: "DemoLearner!2026" },
    });
    expect(signInRes.status()).toBe(200);

    // Hit /api/auth/post-login exactly as Google Sign-Up callbackURL does with persona=AVS&next=/fr/formations
    await page.goto("/api/auth/post-login?locale=fr&intent=register&persona=AVS&next=%2Ffr%2Fformations");
    await expect.poll(() => {
      const url = new URL(page.url());
      return `${url.pathname}${url.search}`;
    }).toBe("/fr/complete-profile?persona=AVS&next=%2Ffr%2Fformations");

    // Verify CompleteProfileForm renders the exact RegisterWizard stage + progress + role summary
    await expect(page.locator(".anei-auth-registration")).toBeVisible();
    await expect(page.locator(".anei-auth-stage-layout")).toBeVisible();
    await expect(page.locator('.anei-auth-steps li[aria-current="step"]')).toContainText("Coordonnées");
    await expect(page.locator("form.anei-auth-stage-form").getByText(user.email)).toBeVisible();

    // "Changer de profil" opens the unified photo-card RegisterRoleSelectionStep (Step 1)
    await page.locator(".anei-auth-change-profile").click();
    await expect(page.locator('.anei-auth-steps li[aria-current="step"]')).toContainText("Profil");
    const avsCard = page.locator('label.anei-auth-role[data-role="AVS"]');
    await expect(avsCard).toBeVisible();
    await avsCard.click();
    await page.locator(".anei-auth-primary").first().click();

    await expect(page.locator('.anei-auth-steps li[aria-current="step"]')).toContainText("Coordonnées");

    // Verify Step 2 on Mobile 375px has zero horizontal overflow
    await page.setViewportSize({ width: 375, height: 812 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });

    // Fill Step 2 personal & location fields
    await page.locator("#complete-first-name").fill("Salma");
    await page.locator("#complete-last-name").fill("Ben Ali");
    await page.locator("#complete-phone").fill(uniquePhone);
    await page.locator("#complete-governorate").selectOption("Tunis");
    await page.locator("#complete-city").selectOption("Carthage");
    await page.locator('form.anei-auth-stage-form button[type="submit"]').click();

    // Step 3 AVS specific details
    await expect(page.locator('.anei-auth-steps li[aria-current="step"]')).toContainText("Détails");
    await page.locator("#complete-avs-qual").fill("Licence éducation spécialisée");
    await page.locator("#complete-avs-exp").fill("4");
    await page.locator('form.anei-auth-stage-form button[type="submit"]').click();

    // Step 4 Confirmation & consents
    await expect(page.locator('.anei-auth-steps li[aria-current="step"]')).toContainText("Confirmation");
    const checkboxes = page.locator('form.anei-auth-stage-form input[type="checkbox"]');
    await expect(checkboxes).toHaveCount(2);
    await checkboxes.nth(0).check();
    await checkboxes.nth(1).check();
    await page.locator('form.anei-auth-stage-form button[type="submit"]').click();

    // Transitions straight into Verification Channel with next preserved
    await expect
      .poll(() => {
        const url = new URL(page.url());
        return `${url.pathname}${url.search}`;
      }, { timeout: 20_000 })
      .toBe("/fr/verification-channel?next=%2Ffr%2Fformations");

    // Verify AuthShell reflects authenticated state (Changer de compte, no "Nouveau sur ANEI")
    await expect(page.locator('button:has-text("Changer de compte"):visible')).toBeVisible();
    await expect(page.getByText("Nouveau sur ANEI ?")).toHaveCount(0);

    // Verify unified single-channel card renders cleanly without ellipsis truncation + zero overflow on desktop & mobile
    const emailChannelCard = page.locator(".auth-channel-card").first();
    await expect(emailChannelCard).toBeVisible();
    await expect(emailChannelCard).toHaveClass(/is-selected/);
    await expect(emailChannelCard).toContainText("@anei.local");
    await expect(emailChannelCard).not.toContainText("...");
    await expect(page.getByRole("button", { name: /Utiliser un autre compte/i })).toBeVisible();

    await page.setViewportSize({ width: 375, height: 812 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Check Arabic RTL parity on verification-channel
    await page.goto("/ar/verification-channel?next=%2Far%2Fformations");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator(".auth-channel-card").first()).toBeVisible();
    await expect(page.getByText("استخدام حساب آخر")).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });

    // Verify database state matches credentials onboarding structure cleanly
    const db = new Client({ connectionString: getTestDbUrl() });
    await db.connect();
    try {
      await verifyIsolatedRunDatabaseOwnership(db);
      const { rows: userRows } = await db.query(
        `SELECT profile_type FROM "user" WHERE id = $1`,
        [user.userId],
      );
      expect(userRows[0].profile_type).toBe("avs");

      const { rows: profileRows } = await db.query(
        `SELECT requested_persona, governorate, city, onboarding_completed_at FROM user_profile WHERE user_id = $1`,
        [user.userId],
      );
      expect(profileRows[0].requested_persona).toBe("AVS");
      expect(profileRows[0].governorate).toBe("Tunis");
      expect(profileRows[0].city).toBe("Carthage");
      expect(profileRows[0].onboarding_completed_at).not.toBeNull();

      const { rows: pmRows } = await db.query(
        `SELECT persona, status, is_primary FROM persona_membership WHERE user_id = $1 AND is_primary = true`,
        [user.userId],
      );
      expect(pmRows[0].persona).toBe("AVS");
      expect(pmRows[0].status).toBe("PENDING_REVIEW");

      const { rows: analyticsRows } = await db.query(
        `SELECT category, governorate, city, login_count, last_login_at FROM user_onboarding_analytics WHERE user_id = $1`,
        [user.userId],
      );
      expect(analyticsRows.length).toBe(1);
      expect(analyticsRows[0].category).toBe("AVS");
      expect(analyticsRows[0].governorate).toBe("Tunis");
      expect(Number(analyticsRows[0].login_count)).toBeGreaterThanOrEqual(1);
      expect(analyticsRows[0].last_login_at).not.toBeNull();

      const { rows: eventRows } = await db.query(
        `SELECT event_type FROM auth_event WHERE user_id = $1 AND event_type = 'GOOGLE_LOGIN_SUCCEEDED'`,
        [user.userId],
      );
      expect(eventRows.length).toBeGreaterThanOrEqual(1);
    } finally {
      await db.end();
    }
  });

  test("normal email login Step 2 uses the exact same VerificationChannelForm OTP interface as Google login", async ({
    page,
  }) => {
    const user = assuredCredentialsUser!;
    await page.goto("/fr/connexion?next=%2Ffr%2Fformations");
    await page.locator("#login-email-input").fill(user.email);
    await page.locator("#login-password-input").fill("DemoLearner!2026");
    await page.locator('form.auth-form button[type="submit"]').click();

    await expect(page.locator('[data-login-step="2"]')).toBeVisible({ timeout: 20_000 });
    const channelCard = page.locator(".auth-channel-card").first();
    await expect(channelCard).toBeVisible();
    await expect(channelCard).toHaveClass(/is-selected/);
    await expect(page.getByRole("button", { name: /Utiliser un autre compte/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Envoyer le code de vérification/ })).toBeVisible();
  });
});
