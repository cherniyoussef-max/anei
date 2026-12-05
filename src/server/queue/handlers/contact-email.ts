import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { contactMessages } from "@/server/db/schema";
import { parseOutboxPayload, type ContactEmailPayload } from "@/server/queue/event-types";
import type { OutboxHandler } from "@/server/queue/handler-types";
import { categorizeMailError, sendContactAcknowledgmentEmail, sendContactInquiryNotification } from "@/server/services/mailer";

export const contactEmailHandler: OutboxHandler<ContactEmailPayload> = {
  eventType: "CONTACT_EMAIL_SEND",
  parsePayload: (raw) => parseOutboxPayload("CONTACT_EMAIL_SEND", raw),
  async handle(event, payload) {
    if (event.aggregateType !== "contactMessage" || event.aggregateId !== payload.messageId || event.organizationId) {
      return { outcome: "NON_RETRYABLE", error: { code: "INVALID_CONTACT_EVENT", message: "Contact event does not match its aggregate" } };
    }
    const [message] = await db.select({
      id: contactMessages.id, email: contactMessages.email, name: contactMessages.name,
      subject: contactMessages.subject, message: contactMessages.message,
    }).from(contactMessages).where(eq(contactMessages.id, payload.messageId)).limit(1);
    if (!message) return { outcome: "NON_RETRYABLE", error: { code: "CONTACT_NOT_FOUND", message: "Contact message is unavailable" } };

    try {
      if (payload.kind === "notification") await sendContactInquiryNotification({ ...message, locale: payload.locale });
      else await sendContactAcknowledgmentEmail({ id: message.id, email: message.email, locale: payload.locale });
      return { outcome: "SUCCEEDED" };
    } catch (error) {
      const code = categorizeMailError(error);
      const terminal = code === "SENDER_REJECTED" || code === "AUTH_FAILED" || code === "UNAUTHORIZED_IP";
      return { outcome: terminal ? "NON_RETRYABLE" : "RETRYABLE", error: { code, message: "SMTP did not accept the contact email" } };
    }
  },
  async onTerminalFailure() {
    // The outbox itself records the failure for the admin inbox.
  },
};
