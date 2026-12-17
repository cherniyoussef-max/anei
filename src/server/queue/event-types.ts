import { z } from "zod";

/**
 * Allowlisted outbox event types. Extending this list requires: a DB CHECK
 * update (drizzle/000N_*.sql), a payload schema below, and a handler in
 * src/server/queue/handlers/. Never store an arbitrary/executable handler
 * name in the database — the worker only ever dispatches through this fixed
 * registry (src/server/queue/worker-engine.ts).
 */
export const outboxEventTypes = [
  "WHATSAPP_TEMPLATE_SEND",
  "AUTOMATION_TRIGGER",
  "WHATSAPP_AI_REPLY",
  "CONTACT_EMAIL_SEND",
  "CRM_AUTOMATION_EXECUTE",
  "PRACTITIONER_APPLICATION_EMAIL",
  "BOOKING_CANCELLATION_EMAIL",
] as const;
export type OutboxEventType = (typeof outboxEventTypes)[number];

export function isOutboxEventType(value: string): value is OutboxEventType {
  return (outboxEventTypes as readonly string[]).includes(value);
}

/**
 * WHATSAPP_TEMPLATE_SEND payload: a bare reference to an already-created
 * whatsapp_message row (status QUEUED). The worker reloads every other fact
 * it needs (account, template, parameters) from the database — no PII, no
 * secrets, no large snapshot is duplicated into the outbox row. See
 * src/server/db/schema.ts's whatsappMessage.bodyParameters/
 * bodyParametersEncrypted for where the (possibly encrypted) template
 * parameters actually live.
 */
export const whatsappTemplateSendPayloadSchema = z.object({ messageId: z.string().uuid() }).strict();
export type WhatsAppTemplateSendPayload = z.infer<typeof whatsappTemplateSendPayloadSchema>;

export const automationTriggerPayloadSchema = z.object({ automationExecutionId: z.string() }).strict();
export type AutomationTriggerPayload = z.infer<typeof automationTriggerPayloadSchema>;

export const crmAutomationExecutePayloadSchema = z.object({ automationRunId: z.string().uuid() }).strict();
export type CrmAutomationExecutePayload = z.infer<typeof crmAutomationExecutePayloadSchema>;

/**
 * WHATSAPP_AI_REPLY payload: a bare reference to the INBOUND whatsapp_message
 * row that triggered the reply. The worker reloads the contact, account,
 * and recent message history fresh — no message text/PII is duplicated into
 * the outbox row.
 */
export const whatsappAiReplyPayloadSchema = z.object({ inboundMessageId: z.string().uuid() }).strict();
export type WhatsAppAiReplyPayload = z.infer<typeof whatsappAiReplyPayloadSchema>;

export const contactEmailPayloadSchema = z.object({
  messageId: z.string().uuid(),
  kind: z.enum(["notification", "acknowledgment"]),
  locale: z.enum(["fr", "ar", "en"]),
}).strict();
export type ContactEmailPayload = z.infer<typeof contactEmailPayloadSchema>;

export const practitionerApplicationEmailPayloadSchema = z.object({
  userId: z.string().min(1),
  applicationId: z.string().min(1).optional(),
  approvalId: z.string().min(1).optional(),
  kind: z.enum([
    "SUBMITTED",
    "DOCUMENT_REJECTED",
    "EXAM_ASSIGNED",
    "INTERVIEW_SCHEDULED",
    "APPROVED",
    "REJECTED",
    "SUSPENDED",
    "RENEWAL_REMINDER_30",
    "RENEWAL_REMINDER_7",
    "RENEWAL_REMINDER_0",
    "B3_EXPIRED",
  ]),
  locale: z.enum(["fr", "ar", "en"]),
}).strict();
export type PractitionerApplicationEmailPayload = z.infer<typeof practitionerApplicationEmailPayloadSchema>;

export const bookingCancellationEmailPayloadSchema = z.object({
  bookingId: z.string().min(1),
  recipientRole: z.enum(["FAMILY", "PRACTITIONER"]),
  kind: z.enum([
    "CANCELLED_BY_FAMILY",
    "CANCELLED_BY_PRACTITIONER",
    "NO_SHOW",
    "REFUND_COMPLETED",
  ]),
  locale: z.enum(["fr", "ar", "en"]),
}).strict();
export type BookingCancellationEmailPayload = z.infer<typeof bookingCancellationEmailPayloadSchema>;

type OutboxPayloadMap = {
  CONTACT_EMAIL_SEND: ContactEmailPayload;
  WHATSAPP_TEMPLATE_SEND: WhatsAppTemplateSendPayload;
  AUTOMATION_TRIGGER: AutomationTriggerPayload;
  WHATSAPP_AI_REPLY: WhatsAppAiReplyPayload;
  CRM_AUTOMATION_EXECUTE: CrmAutomationExecutePayload;
  PRACTITIONER_APPLICATION_EMAIL: PractitionerApplicationEmailPayload;
  BOOKING_CANCELLATION_EMAIL: BookingCancellationEmailPayload;
};

/** Parses/validates a raw JSONB payload against its event type's versioned schema. Returns null on any mismatch (malformed/version-drifted payloads fail safe, never throw into the worker loop). */
export function parseOutboxPayload<T extends OutboxEventType>(eventType: T, raw: unknown): OutboxPayloadMap[T] | null {
  if (eventType === "WHATSAPP_TEMPLATE_SEND") {
    const parsed = whatsappTemplateSendPayloadSchema.safeParse(raw);
    return (parsed.success ? parsed.data : null) as OutboxPayloadMap[T] | null;
  }
  if (eventType === "WHATSAPP_AI_REPLY") {
    const parsed = whatsappAiReplyPayloadSchema.safeParse(raw);
    return (parsed.success ? parsed.data : null) as OutboxPayloadMap[T] | null;
  }
  if (eventType === "CONTACT_EMAIL_SEND") {
    const parsed = contactEmailPayloadSchema.safeParse(raw);
    return (parsed.success ? parsed.data : null) as OutboxPayloadMap[T] | null;
  }
  if (eventType === "CRM_AUTOMATION_EXECUTE") {
    const parsed = crmAutomationExecutePayloadSchema.safeParse(raw);
    return (parsed.success ? parsed.data : null) as OutboxPayloadMap[T] | null;
  }
  if (eventType === "PRACTITIONER_APPLICATION_EMAIL") {
    const parsed = practitionerApplicationEmailPayloadSchema.safeParse(raw);
    return (parsed.success ? parsed.data : null) as OutboxPayloadMap[T] | null;
  }
  if (eventType === "BOOKING_CANCELLATION_EMAIL") {
    const parsed = bookingCancellationEmailPayloadSchema.safeParse(raw);
    return (parsed.success ? parsed.data : null) as OutboxPayloadMap[T] | null;
  }
  const parsed = automationTriggerPayloadSchema.safeParse(raw);
  return (parsed.success ? parsed.data : null) as OutboxPayloadMap[T] | null;
}
