// Phase 3 CRM authorization vocabulary. CRM capability is derived from the
// same organization role hierarchy Phase 2 introduced
// (src/modules/relationships/domain/permissions.ts) — this module does not
// invent a parallel role system, it only names which organization roles may
// perform which CRM operation. See docs/premium/ROADMAP.md Phase 3 §L.

import { organizationRoleAtLeast, type OrganizationRole } from "@/modules/relationships/domain/permissions";

export const crmContactStatuses = ["ACTIVE", "ARCHIVED"] as const;
export type CrmContactStatus = (typeof crmContactStatuses)[number];

export const crmContactActivityTypes = [
  "CONTACT_CREATED",
  "CONTACT_UPDATED",
  "CONTACT_ARCHIVED",
  "CONTACT_RESTORED",
  "USER_LINKED",
  "USER_UNLINKED",
  "ASSIGNEE_CHANGED",
  "TAG_ATTACHED",
  "TAG_DETACHED",
  "NOTE_ADDED",
  "STAGE_CHANGED",
  // Phase 4: admission funnel activity (appointments, assessments, decisions).
  "APPOINTMENT_CREATED",
  "APPOINTMENT_RESCHEDULED",
  "APPOINTMENT_CANCELLED",
  "APPOINTMENT_COMPLETED",
  "ASSESSMENT_CREATED",
  "ASSESSMENT_COMPLETED",
  "ADMISSION_ACCEPTED",
  "ADMISSION_REJECTED",
  // Phase 5: WhatsApp communication timeline events (bounded — delivery/read
  // stay in message history only to avoid timeline noise).
  "WHATSAPP_TEMPLATE_SENT",
  "WHATSAPP_MESSAGE_RECEIVED",
  "WHATSAPP_FAILED",
  // AI auto-reply (dev/staging only, src/server/queue/handlers/whatsapp-ai-reply.ts).
  "WHATSAPP_AI_REPLY_SENT",
  // Learner self-registration onboarding (src/server/services/crm-onboarding.ts).
  "CONTACT_AUTO_PROVISIONED",
  // Phase 6: account invitation / phone verification / user-linking timeline
  // events (bounded — OTP send/verify attempts stay in invitation history
  // only, to avoid CRM timeline noise).
  "ACCOUNT_INVITATION_SENT",
  "PHONE_VERIFIED",
  "ACCOUNT_LINKED",
  "ACCOUNT_INVITATION_REVOKED",
] as const;
export type CrmContactActivityType = (typeof crmContactActivityTypes)[number];

/** VIEWER: read-only. STAFF and above: operational contact/note/tag/stage mutations. */
export function canManageCrmContacts(role: OrganizationRole): boolean {
  return organizationRoleAtLeast(role, "STAFF");
}

/** MANAGER and above: pipeline/stage configuration (creating pipelines, stages). */
export function canManageCrmPipelines(role: OrganizationRole): boolean {
  return organizationRoleAtLeast(role, "MANAGER");
}

// --- Phase 12: Advanced CRM (Automations, Broadcasts, Reporting) ----------------------

export const crmAutomationTriggerEventTypes = [
  "CONTACT_CREATED",
  "STAGE_CHANGED",
  "TAG_ATTACHED",
  "APPOINTMENT_CREATED",
  "ASSESSMENT_COMPLETED",
  "ADMISSION_ACCEPTED",
  "ADMISSION_REJECTED",
] as const;
export type CrmAutomationTriggerEventType = (typeof crmAutomationTriggerEventTypes)[number];

export const crmAutomationActionTypes = ["SEND_WHATSAPP_TEMPLATE", "ATTACH_TAG"] as const;
export type CrmAutomationActionType = (typeof crmAutomationActionTypes)[number];

export const crmAutomationRuleStatuses = ["DRAFT", "ACTIVE", "PAUSED"] as const;
export type CrmAutomationRuleStatus = (typeof crmAutomationRuleStatuses)[number];

export const crmAutomationRunStatuses = ["QUEUED", "SUCCEEDED", "SKIPPED", "FAILED"] as const;
export type CrmAutomationRunStatus = (typeof crmAutomationRunStatuses)[number];

export const crmTemplateParameterModes = ["NONE", "CONTACT_FIRST_NAME", "CONTACT_FULL_NAME"] as const;
export type CrmTemplateParameterMode = (typeof crmTemplateParameterModes)[number];

export const crmBroadcastStatuses = ["QUEUED", "PROCESSING", "COMPLETED", "PARTIAL_FAILURE", "CANCELLED"] as const;
export type CrmBroadcastStatus = (typeof crmBroadcastStatuses)[number];

export const crmBroadcastRecipientStatuses = ["QUEUED", "SENT", "DELIVERED", "READ", "FAILED", "SKIPPED"] as const;
export type CrmBroadcastRecipientStatus = (typeof crmBroadcastRecipientStatuses)[number];

export const crmReportWindows = ["7d", "30d", "90d", "all"] as const;
export type CrmReportWindow = (typeof crmReportWindows)[number];

/**
 * VIEWER and unauthorized roles are denied all Advanced CRM access (reads, previews,
 * automations, broadcasts, reporting). STAFF+ may read, configure automations,
 * and enqueue rate-limited broadcasts (docs/premium/ROADMAP.md Phase 12).
 */
import { normalizeWhatsAppPhone } from "@/server/whatsapp/phone";

export const whatsappPreDispatchSkipCodes = [
  "CONSENT_REVOKED",
  "DESTINATION_PHONE_CHANGED",
  "CONTACT_MISSING",
] as const;
export type WhatsAppPreDispatchSkipCode = (typeof whatsappPreDispatchSkipCodes)[number];

export function isWhatsAppPreDispatchSkipCode(code: string | null | undefined): boolean {
  return Boolean(code && (whatsappPreDispatchSkipCodes as readonly string[]).includes(code));
}

export function canAccessCrmAdvanced(role: OrganizationRole): boolean {
  return organizationRoleAtLeast(role, "STAFF");
}

export function canManageCrmAutomations(role: OrganizationRole): boolean {
  return organizationRoleAtLeast(role, "STAFF");
}

export function canManageCrmBroadcasts(role: OrganizationRole): boolean {
  return organizationRoleAtLeast(role, "STAFF");
}

export function isContactWhatsAppConsentEligible(contact: {
  status: string;
  phone?: string | null;
  whatsappOptIn: boolean;
  whatsappOptInPhone?: string | null;
  whatsappOptOutAt: Date | null;
  whatsappSuppressed: boolean;
}): boolean {
  const currentPhone = normalizeWhatsAppPhone(contact.phone);
  const consentedPhone = normalizeWhatsAppPhone(contact.whatsappOptInPhone);
  return (
    contact.status === "ACTIVE" &&
    contact.whatsappOptIn === true &&
    contact.whatsappOptOutAt === null &&
    contact.whatsappSuppressed === false &&
    currentPhone !== null &&
    consentedPhone !== null &&
    currentPhone === consentedPhone
  );
}

export function isTemplateParameterModeCompatible(
  mode: CrmTemplateParameterMode,
  parameterCount: number,
): boolean {
  if (parameterCount === 0) return mode === "NONE";
  if (parameterCount === 1) return mode === "CONTACT_FIRST_NAME" || mode === "CONTACT_FULL_NAME";
  return false;
}

export function resolveContactTemplateParameters(
  mode: CrmTemplateParameterMode,
  parameterCount: number,
  contact: { firstName: string; lastName: string },
): string[] | null {
  if (!isTemplateParameterModeCompatible(mode, parameterCount)) return null;
  if (mode === "NONE") return [];
  const first = contact.firstName.trim();
  const full = `${contact.firstName.trim()} ${contact.lastName.trim()}`.trim();
  if (mode === "CONTACT_FIRST_NAME") return first ? [first] : null;
  return full ? [full] : null;
}

/**
 * Computes deterministic calendar-day window key (`YYYY-MM-DD`) in the
 * configured IANA timezone so daily broadcast quotas reset predictably at
 * local midnight in that timezone.
 */
export function computeDailyBroadcastWindowKey(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}
