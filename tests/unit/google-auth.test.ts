import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { googleAuthErrorMessage } from "../../src/lib/auth-errors";
import { safeAppRedirect } from "../../src/lib/security/safe-redirect";
import { enforceNewUserDefaults } from "../../src/server/auth/policy";
import { isGoogleAuthConfigured } from "../../src/server/auth/google-config";

test("Google provider is enabled only with the feature flag and both credentials", () => {
  assert.equal(isGoogleAuthConfigured({ enabled: true, clientId: "id", clientSecret: "secret" }), true);
  assert.equal(isGoogleAuthConfigured({ enabled: false, clientId: "id", clientSecret: "secret" }), false);
  assert.equal(isGoogleAuthConfigured({ enabled: true, clientId: "id" }), false);
  assert.equal(isGoogleAuthConfigured({ enabled: true, clientSecret: "secret" }), false);
  assert.equal(isGoogleAuthConfigured({ enabled: true, clientId: " ", clientSecret: "secret" }), false);
});

test("new Google users always receive USER regardless of provider input", () => {
  assert.equal(enforceNewUserDefaults({ email: "new@example.com" }).role, "USER");
  assert.equal(enforceNewUserDefaults({ email: "new@example.com", role: "ADMIN" }).role, "USER");
  assert.equal(enforceNewUserDefaults({ email: "new@example.com", role: "SUPER_ADMIN" }).role, "USER");
});

test("Google account creation uses safe learner defaults", () => {
  assert.deepEqual(
    enforceNewUserDefaults({ email: "new@example.com" }),
    { email: "new@example.com", role: "USER", locale: "fr", profileType: "learner" },
  );
});

test("registration with an explicit, valid profileType passes it through unchanged", () => {
  for (const profileType of ["learner", "teacher", "avs", "parent", "specialist", "institution"]) {
    assert.equal(enforceNewUserDefaults({ email: "new@example.com", profileType }).profileType, profileType);
  }
});

test("registration with a malformed/unsupported/empty profileType is rejected (throws) before any user row is created — never silently mapped to STUDENT", () => {
  for (const profileType of ["hacker", "", "ADMIN", "TEACHER", "teacher ", "teacher; DROP TABLE", 0, null, {}, ["teacher"]]) {
    assert.throws(() => enforceNewUserDefaults({ email: "new@example.com", profileType }), `expected "${JSON.stringify(profileType)}" to be rejected`);
  }
});

test("French and Arabic Google callbacks remain locale scoped", () => {
  assert.equal(safeAppRedirect(undefined, "fr"), "/fr/dashboard");
  assert.equal(safeAppRedirect(undefined, "ar"), "/ar/dashboard");
});

test("malicious Google callback destinations are rejected", () => {
  for (const value of [
    "https://attacker.invalid/fr/dashboard",
    "//attacker.invalid/fr/dashboard",
    "/fr/\\attacker.invalid",
    "/ar/dashboard",
  ]) {
    assert.equal(safeAppRedirect(value, "fr"), "/fr/dashboard");
  }
});

test("OAuth errors are localized without exposing raw provider details", () => {
  assert.match(googleAuthErrorMessage("fr", "oauth_callback_error") ?? "", /Google/);
  assert.match(googleAuthErrorMessage("ar", "account_not_linked") ?? "", /Google/);
  assert.equal(googleAuthErrorMessage("fr", null), null);
});

test("Google provider and account-linking policies are conditional", async () => {
  const source = await readFile("src/server/auth/index.ts", "utf8");
  assert.match(source, /socialProviders: googleAuthConfigured/);
  assert.match(source, /plugins: \[\]/);
  assert.match(source, /allowDifferentEmails: false/);
  assert.match(source, /requireLocalEmailVerified: true/);
  assert.match(source, /encryptOAuthTokens: true/);
});

test("client authentication keeps OAuth fallback and non-aggressive One Tap", async () => {
  const [form, client, oneTapSource] = await Promise.all([
    readFile("src/components/interactive/AuthForm.tsx", "utf8"),
    readFile("src/lib/auth-client.ts", "utf8"),
    readFile("src/components/auth/GoogleOneTap.tsx", "utf8"),
  ]);
  assert.match(form, /signIn\.social/);
  assert.match(form, /provider: "google"/);
  assert.match(form, /data-testid="google-sign-in"/);
  assert.match(client, /autoSelect: false/);
  assert.match(client, /maxAttempts: 1/);
  assert.match(oneTapSource, /anei-google-one-tap-dismissed/);
});

test("Google secret is never referenced from client-side modules", async () => {
  const files = [
    "src/lib/auth-client.ts",
    "src/components/interactive/AuthForm.tsx",
    "src/components/auth/GoogleOneTap.tsx",
    "src/components/auth/LoginWizard.tsx",
    "src/components/auth/RegisterWizard.tsx",
    "src/components/auth/CompleteProfileForm.tsx",
    "src/components/auth/VerificationChannelForm.tsx",
  ];
  for (const file of files) {
    assert.equal((await readFile(file, "utf8")).includes("GOOGLE_CLIENT_SECRET"), false, file);
  }
});

test("onboardingPathFor preserves validated next across PROFILE_INCOMPLETE and ASSURANCE_REQUIRED", async () => {
  const { onboardingPathFor } = await import("../../src/server/auth/onboarding");
  assert.equal(
    onboardingPathFor("fr", { state: "PROFILE_INCOMPLETE" } as never, "/fr/formations"),
    "/fr/complete-profile?next=%2Ffr%2Fformations",
  );
  assert.equal(
    onboardingPathFor("ar", { state: "ASSURANCE_REQUIRED" } as never, "/ar/dashboard"),
    "/ar/verification-channel?next=%2Far%2Fdashboard",
  );
  assert.equal(
    onboardingPathFor("fr", { state: "PROFILE_INCOMPLETE" } as never, "https://evil.example/fr/admin"),
    "/fr/complete-profile",
  );
  assert.equal(
    onboardingPathFor("fr", { state: "ASSURANCE_REQUIRED" } as never, "/ar/admin"),
    "/fr/verification-channel",
  );
});

test("Google login and signup share the same pipeline, OTP UI, and role-selection experience", async () => {
  const [postLogin, loginWizard, registerWizard, completeProfile] = await Promise.all([
    readFile("src/app/api/auth/post-login/route.ts", "utf8"),
    readFile("src/components/auth/LoginWizard.tsx", "utf8"),
    readFile("src/components/auth/RegisterWizard.tsx", "utf8"),
    readFile("src/components/auth/CompleteProfileForm.tsx", "utf8"),
  ]);

  assert.match(postLogin, /recordUserLoginAnalytics/);
  assert.match(postLogin, /PROFILE_INCOMPLETE/);
  assert.match(postLogin, /complete-profile/);
  assert.match(postLogin, /persona/);
  assert.match(postLogin, /ref/);

  assert.match(loginWizard, /VerificationChannelForm/);
  assert.match(loginWizard, /googleAuthErrorMessage/);
  assert.match(loginWizard, /\/api\/auth\/post-login/);

  assert.match(registerWizard, /googleAuthErrorMessage/);
  assert.match(registerWizard, /\/api\/auth\/post-login/);
  assert.match(registerWizard, /persona/);

  assert.match(completeProfile, /RegisterRoleSelectionStep/);
  assert.match(completeProfile, /AuthWizardProgress/);
  assert.match(completeProfile, /anei-auth-stage-layout/);
});
