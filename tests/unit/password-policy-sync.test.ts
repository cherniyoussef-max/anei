import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  getPasswordPolicyErrorMessage,
  validatePasswordPolicy,
} from "@/lib/auth/password-policy";
import { validatePasswordPolicy as validateCanonicalPasswordPolicy } from "@/lib/auth/canonical-identity";
import { registerWizardSchema } from "@/app/api/auth/register-wizard/route";
import { resetPasswordWithToken } from "@/server/auth/password-recovery";

const ROOT = process.cwd();

test("client and server share MIN_PASSWORD_LENGTH = 15 and identical boundary checks", async () => {
  assert.equal(MIN_PASSWORD_LENGTH, 15);
  assert.equal(MAX_PASSWORD_LENGTH, 128);

  const twelveChar = "AneiTest123!";
  const fourteenChar = "AneiTest12345!";
  const fifteenChar = "AneiSecure2026!";

  assert.equal(twelveChar.length, 12);
  assert.equal(fourteenChar.length, 14);
  assert.equal(fifteenChar.length, 15);

  const client12 = validatePasswordPolicy(twelveChar);
  const client14 = validatePasswordPolicy(fourteenChar);
  const client15 = validatePasswordPolicy(fifteenChar);

  assert.equal(client12.valid, false);
  assert.ok(client12.errors.includes("PASSWORD_TOO_SHORT"));
  assert.equal(client14.valid, false);
  assert.ok(client14.errors.includes("PASSWORD_TOO_SHORT"));
  assert.equal(client15.valid, true);
  assert.deepEqual(client15.errors, []);

  assert.deepEqual(validateCanonicalPasswordPolicy(twelveChar), client12);
  assert.deepEqual(validateCanonicalPasswordPolicy(fifteenChar), client15);

  const basePayload = {
    category: "LEARNER" as const,
    firstName: "Amira",
    lastName: "Ben Salem",
    email: "amira.sync@example.tn",
    phone: "+216 20 123 456",
    governorate: "Tunis",
    city: "Tunis",
    locale: "fr" as const,
  };

  assert.equal(registerWizardSchema.safeParse({ ...basePayload, password: twelveChar }).success, false);
  assert.equal(registerWizardSchema.safeParse({ ...basePayload, password: fourteenChar }).success, false);
  assert.equal(registerWizardSchema.safeParse({ ...basePayload, password: fifteenChar }).success, true);

  const recoveryRes = await resetPasswordWithToken({
    requestId: "test-req-1",
    token: "0123456789abcdef0123456789abcdef",
    newPassword: fourteenChar,
  });
  assert.deepEqual(recoveryRes, { ok: false, error: "PASSWORD_TOO_SHORT" });
});

test("localized password policy messages clearly require 15 characters in FR and AR", () => {
  const frMsg = getPasswordPolicyErrorMessage(["PASSWORD_TOO_SHORT"], "fr");
  const arMsg = getPasswordPolicyErrorMessage(["PASSWORD_TOO_SHORT"], "ar");

  assert.match(frMsg, /\b15\b/);
  assert.match(arMsg, /15/);
  assert.equal(getPasswordPolicyErrorMessage([], "fr", "INVALID_INPUT"), frMsg);
  assert.equal(getPasswordPolicyErrorMessage([], "ar", "INVALID_INPUT"), arMsg);
});

test("auth UI and API password sources reference shared MIN_PASSWORD_LENGTH with no stale 10-char rule", () => {
  const files = [
    "src/components/auth/RegisterWizard.tsx",
    "src/components/account/ProfileForm.tsx",
    "src/components/auth/ResetPasswordWizard.tsx",
    "src/components/interactive/ResetPasswordForm.tsx",
    "src/components/interactive/AuthForm.tsx",
    "src/app/api/auth/register-wizard/route.ts",
    "src/app/api/auth/reset-password/route.ts",
    "src/app/api/auth/password/reset/route.ts",
    "src/server/auth/index.ts",
    "src/server/auth/password-recovery.ts",
  ];

  for (const rel of files) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.match(src, /MIN_PASSWORD_LENGTH/, `${rel} must import/use MIN_PASSWORD_LENGTH`);
    assert.doesNotMatch(src, /minLength=\{10\}/, `${rel} must not use minLength={10}`);
    assert.doesNotMatch(src, /10 caractères/, `${rel} must not advertise 10 caractères`);
    assert.doesNotMatch(src, /10 أحرف/, `${rel} must not advertise 10 أحرف`);
  }
});
