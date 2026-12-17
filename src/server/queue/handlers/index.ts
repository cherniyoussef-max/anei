import { contactEmailHandler } from "@/server/queue/handlers/contact-email";
import type { OutboxEventType } from "@/server/queue/event-types";
import { whatsappTemplateSendHandler } from "@/server/queue/handlers/whatsapp-template-send";
import { automationTriggerHandler } from "@/server/queue/handlers/automation-trigger";
import { whatsappAiReplyHandler } from "@/server/queue/handlers/whatsapp-ai-reply";
import { crmAutomationExecuteHandler } from "@/server/queue/handlers/crm-automation-execute";
import { practitionerApplicationEmailHandler } from "@/server/queue/handlers/practitioner-application-email";
import { bookingCancellationEmailHandler } from "@/server/queue/handlers/booking-cancellation-email";

/**
 * Fixed handler registry. The worker only ever dispatches through this map —
 * it never reads a handler name from the database. Extending it requires
 * extending the DB event_type CHECK (drizzle/000N_*.sql) and the allowlist in
 * src/server/queue/event-types.ts.
 */
export const outboxHandlers = {
  CONTACT_EMAIL_SEND: contactEmailHandler,
  WHATSAPP_TEMPLATE_SEND: whatsappTemplateSendHandler,
  AUTOMATION_TRIGGER: automationTriggerHandler,
  WHATSAPP_AI_REPLY: whatsappAiReplyHandler,
  CRM_AUTOMATION_EXECUTE: crmAutomationExecuteHandler,
  PRACTITIONER_APPLICATION_EMAIL: practitionerApplicationEmailHandler,
  BOOKING_CANCELLATION_EMAIL: bookingCancellationEmailHandler,
} as const satisfies Record<OutboxEventType, unknown>;