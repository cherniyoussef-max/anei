import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  canAccessCrmAdvanced,
  canManageCrmAutomations,
  canManageCrmBroadcasts,
  computeDailyBroadcastWindowKey,
  isContactWhatsAppConsentEligible,
  isTemplateParameterModeCompatible,
  isWhatsAppPreDispatchSkipCode,
  resolveContactTemplateParameters,
} from "../../src/modules/crm/domain/permissions";
import { parseOutboxPayload } from "../../src/server/queue/event-types";

const repoRoot = process.cwd();

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(repoRoot, relPath), "utf8");
}

test("Phase 12 role helpers grant STAFF+ and strictly deny VIEWER", () => {
  assert.equal(canAccessCrmAdvanced("OWNER"), true);
  assert.equal(canAccessCrmAdvanced("MANAGER"), true);
  assert.equal(canAccessCrmAdvanced("STAFF"), true);
  assert.equal(canAccessCrmAdvanced("VIEWER"), false);

  assert.equal(canManageCrmAutomations("STAFF"), true);
  assert.equal(canManageCrmAutomations("VIEWER"), false);

  assert.equal(canManageCrmBroadcasts("STAFF"), true);
  assert.equal(canManageCrmBroadcasts("VIEWER"), false);
});

test("isContactWhatsAppConsentEligible requires ACTIVE + opt-in + matching canonical phone + not opted out + not suppressed", () => {
  assert.equal(
    isContactWhatsAppConsentEligible({
      status: "ACTIVE",
      phone: "+216 25 200 001",
      whatsappOptIn: true,
      whatsappOptInPhone: "21625200001",
      whatsappOptOutAt: null,
      whatsappSuppressed: false,
    }),
    true,
  );
  // Formatting-only variation normalizes identically -> still eligible.
  assert.equal(
    isContactWhatsAppConsentEligible({
      status: "ACTIVE",
      phone: "25 200 001",
      whatsappOptIn: true,
      whatsappOptInPhone: "21625200001",
      whatsappOptOutAt: null,
      whatsappSuppressed: false,
    }),
    true,
  );
  // Unbound legacy record (null whatsappOptInPhone) or changed phone fails closed.
  assert.equal(
    isContactWhatsAppConsentEligible({
      status: "ACTIVE",
      phone: "+216 25 200 001",
      whatsappOptIn: true,
      whatsappOptInPhone: null,
      whatsappOptOutAt: null,
      whatsappSuppressed: false,
    }),
    false,
  );
  assert.equal(
    isContactWhatsAppConsentEligible({
      status: "ACTIVE",
      phone: "+216 25 200 099",
      whatsappOptIn: true,
      whatsappOptInPhone: "21625200001",
      whatsappOptOutAt: null,
      whatsappSuppressed: false,
    }),
    false,
  );
  assert.equal(
    isContactWhatsAppConsentEligible({
      status: "ARCHIVED",
      phone: "+216 25 200 001",
      whatsappOptIn: true,
      whatsappOptInPhone: "21625200001",
      whatsappOptOutAt: null,
      whatsappSuppressed: false,
    }),
    false,
  );
  assert.equal(
    isContactWhatsAppConsentEligible({
      status: "ACTIVE",
      phone: "+216 25 200 001",
      whatsappOptIn: false,
      whatsappOptInPhone: null,
      whatsappOptOutAt: null,
      whatsappSuppressed: false,
    }),
    false,
  );
  assert.equal(
    isContactWhatsAppConsentEligible({
      status: "ACTIVE",
      phone: "+216 25 200 001",
      whatsappOptIn: true,
      whatsappOptInPhone: "21625200001",
      whatsappOptOutAt: new Date("2026-01-01T00:00:00Z"),
      whatsappSuppressed: false,
    }),
    false,
  );
  assert.equal(
    isContactWhatsAppConsentEligible({
      status: "ACTIVE",
      phone: "+216 25 200 001",
      whatsappOptIn: true,
      whatsappOptInPhone: "21625200001",
      whatsappOptOutAt: null,
      whatsappSuppressed: true,
    }),
    false,
  );
  assert.equal(isWhatsAppPreDispatchSkipCode("CONSENT_REVOKED"), true);
  assert.equal(isWhatsAppPreDispatchSkipCode("DESTINATION_PHONE_CHANGED"), true);
  assert.equal(isWhatsAppPreDispatchSkipCode("CONTACT_MISSING"), true);
  assert.equal(isWhatsAppPreDispatchSkipCode("REJECTED"), false);
});

test("template parameter compatibility and resolution reject arbitrary multi-param templates", () => {
  assert.equal(isTemplateParameterModeCompatible("NONE", 0), true);
  assert.equal(isTemplateParameterModeCompatible("CONTACT_FIRST_NAME", 0), false);
  assert.equal(isTemplateParameterModeCompatible("CONTACT_FIRST_NAME", 1), true);
  assert.equal(isTemplateParameterModeCompatible("CONTACT_FULL_NAME", 1), true);
  assert.equal(isTemplateParameterModeCompatible("NONE", 1), false);
  assert.equal(isTemplateParameterModeCompatible("CONTACT_FIRST_NAME", 2), false);

  assert.deepEqual(
    resolveContactTemplateParameters("NONE", 0, { firstName: "Amira", lastName: "Ben Ali" }),
    [],
  );
  assert.deepEqual(
    resolveContactTemplateParameters("CONTACT_FIRST_NAME", 1, { firstName: " Amira ", lastName: "Ben Ali" }),
    ["Amira"],
  );
  assert.deepEqual(
    resolveContactTemplateParameters("CONTACT_FULL_NAME", 1, { firstName: "Amira", lastName: "Ben Ali" }),
    ["Amira Ben Ali"],
  );
  assert.equal(
    resolveContactTemplateParameters("CONTACT_FIRST_NAME", 1, { firstName: "   ", lastName: "Ben Ali" }),
    null,
  );
});

test("computeDailyBroadcastWindowKey respects configured IANA timezone midnight rollover", () => {
  // Africa/Tunis is UTC+1 year-round: 2026-06-01T22:30:00Z is 2026-06-01 23:30 in Tunis,
  // while 2026-06-01T23:30:00Z is already 2026-06-02 00:30 in Tunis.
  assert.equal(
    computeDailyBroadcastWindowKey(new Date("2026-06-01T22:30:00.000Z"), "Africa/Tunis"),
    "2026-06-01",
  );
  assert.equal(
    computeDailyBroadcastWindowKey(new Date("2026-06-01T23:30:00.000Z"), "Africa/Tunis"),
    "2026-06-02",
  );
  assert.equal(
    computeDailyBroadcastWindowKey(new Date("2026-06-01T23:30:00.000Z"), "UTC"),
    "2026-06-01",
  );
});

test("parseOutboxPayload validates CRM_AUTOMATION_EXECUTE strictly", () => {
  const validId = "11111111-1111-4111-8111-111111111111";
  assert.deepEqual(parseOutboxPayload("CRM_AUTOMATION_EXECUTE", { automationRunId: validId }), {
    automationRunId: validId,
  });
  assert.equal(
    parseOutboxPayload("CRM_AUTOMATION_EXECUTE", { automationRunId: validId, extra: true }),
    null,
  );
  assert.equal(parseOutboxPayload("CRM_AUTOMATION_EXECUTE", { automationRunId: "not-a-uuid" }), null);
});

test("Phase 12 dispatch and loop guards are statically wired across handlers and services", () => {
  const sendHandler = readRepoFile("src/server/queue/handlers/whatsapp-template-send.ts");
  assert.match(sendHandler, /TEMPLATE_NOT_APPROVED/);
  assert.match(sendHandler, /CONSENT_REVOKED/);
  assert.match(sendHandler, /isContactWhatsAppConsentEligible/);

  const automationsSvc = readRepoFile("src/server/services/crm-automations.ts");
  assert.match(automationsSvc, /originAutomationRunId/);
  assert.match(automationsSvc, /CRM_AUTOMATION_EXECUTE/);

  const broadcastsSvc = readRepoFile("src/server/services/crm-broadcasts.ts");
  assert.match(broadcastsSvc, /pg_advisory_xact_lock/);
  assert.match(broadcastsSvc, /daily_limit_exceeded/);
  assert.doesNotMatch(broadcastsSvc, /\binArray\b/);
  assert.doesNotMatch(broadcastsSvc, /\btaggedRows\b/);
  assert.match(broadcastsSvc, /crm_contact_tag/);
  assert.match(broadcastsSvc, /enqueueOutboxEventsBatch/);
});
