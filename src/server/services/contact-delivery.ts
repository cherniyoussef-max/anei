import "server-only";
import { and, eq, or, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { outboxEvent } from "@/server/db/schema";
import { runOutboxCycle } from "@/server/queue/worker-engine";
import { logger } from "@/server/security/logger";

export const contactEmailKinds = ["notification", "acknowledgment"] as const;
export type ContactEmailKind = (typeof contactEmailKinds)[number];
export const contactEmailKey = (id: string, kind: ContactEmailKind) => `contact:${id}:${kind}`;

export async function dispatchContactEmail(messageId: string) {
  try {
    await Promise.all(contactEmailKinds.map(kind => runOutboxCycle({
      eventType: "CONTACT_EMAIL_SEND", idempotencyKey: contactEmailKey(messageId, kind), batchSize: 1,
    })));
  } catch {
    logger.error("contact.dispatch_failed", { messageId });
  }
}

export function retryContactEmail(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], id: string) {
  return tx.update(outboxEvent).set({
    status: "PENDING", attempts: 0, availableAt: new Date(), updatedAt: new Date(),
    lastErrorCode: null, lastErrorMessage: null, processedAt: null,
  }).where(and(
    eq(outboxEvent.eventType, "CONTACT_EMAIL_SEND"),
    eq(outboxEvent.aggregateId, id),
    or(eq(outboxEvent.status, "FAILED"), and(eq(outboxEvent.status, "PENDING"), sql`${outboxEvent.attempts} > 0`)),
  )).returning({ id: outboxEvent.id });
}
