import { contactEmailHandler } from "@/server/queue/handlers/contact-email";
import type { OutboxEventType } from "@/server/queue/event-types";
import { whatsappTemplateSendHandler } from "@/server/queue/handlers/whatsapp-template-send";
import { automationTriggerHandler } from "@/server/queue/handlers/automation-trigger";
import { whatsappAiReplyHandler } from "@/server/queue/handlers/whatsapp-ai-reply";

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
} as const satisfies Record<OutboxEventType, unknown>;