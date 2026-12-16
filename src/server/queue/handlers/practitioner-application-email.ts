import { desc, eq } from "drizzle-orm";
import { db } from "@/server/db";
import {
  applicationDocument,
  practitionerApplication,
  practitionerApproval,
  practitionerPromotions,
  user,
} from "@/server/db/schema";
import { getPractitionerLevelLabel } from "@/server/practitioner-applications/constants";
import {
  parseOutboxPayload,
  type PractitionerApplicationEmailPayload,
} from "@/server/queue/event-types";
import type { OutboxHandler } from "@/server/queue/handler-types";
import {
  categorizeMailError,
  sendPractitionerApplicationNotificationEmail,
} from "@/server/services/mailer";

export const practitionerApplicationEmailHandler: OutboxHandler<PractitionerApplicationEmailPayload> = {
  eventType: "PRACTITIONER_APPLICATION_EMAIL",
  parsePayload: (raw) => parseOutboxPayload("PRACTITIONER_APPLICATION_EMAIL", raw),
  async handle(_event, payload) {
    const [recipient] = await db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
      })
      .from(user)
      .where(eq(user.id, payload.userId))
      .limit(1);

    if (!recipient?.email) {
      return {
        outcome: "NON_RETRYABLE",
        error: { code: "RECIPIENT_NOT_FOUND", message: "Recipient user is unavailable" },
      };
    }

    const [application] = payload.applicationId
      ? await db
          .select()
          .from(practitionerApplication)
          .where(eq(practitionerApplication.id, payload.applicationId))
          .limit(1)
      : [undefined];

    const [approval] = payload.approvalId
      ? await db
          .select()
          .from(practitionerApproval)
          .where(eq(practitionerApproval.id, payload.approvalId))
          .limit(1)
      : [undefined];

    let interviewScheduledAt: Date | null = null;
    let interviewVideoUrl: string | null = null;
    if (payload.kind === "INTERVIEW_SCHEDULED" && application?.promotionId) {
      const [promo] = await db
        .select({
          interviewScheduledAt: practitionerPromotions.interviewScheduledAt,
          interviewVideoUrl: practitionerPromotions.interviewVideoUrl,
        })
        .from(practitionerPromotions)
        .where(eq(practitionerPromotions.id, application.promotionId))
        .limit(1);
      interviewScheduledAt = promo?.interviewScheduledAt ?? null;
      interviewVideoUrl = promo?.interviewVideoUrl ?? null;
    }

    let docRejectReason: string | null = null;
    if (payload.kind === "DOCUMENT_REJECTED" && application) {
      const [rejectedDoc] = await db
        .select({ reason: applicationDocument.reason })
        .from(applicationDocument)
        .where(eq(applicationDocument.applicationId, application.id))
        .orderBy(desc(applicationDocument.reviewedAt), desc(applicationDocument.updatedAt))
        .limit(1);
      docRejectReason = rejectedDoc?.reason ?? null;
    }

    const target = ((application?.target ?? approval?.target) === "SPECIALIST" ? "SPECIALIST" : "AVS") as
      | "AVS"
      | "SPECIALIST";

    const reason =
      payload.kind === "DOCUMENT_REJECTED"
        ? docRejectReason
        : payload.kind === "SUSPENDED"
          ? approval?.suspensionReason ?? null
          : application?.decisionReason ?? null;

    const levelLabel = application?.decidedLevel
      ? getPractitionerLevelLabel(application.decidedLevel, payload.locale)
      : null;

    try {
      await sendPractitionerApplicationNotificationEmail({
        email: recipient.email,
        name: recipient.name,
        locale: payload.locale,
        kind: payload.kind,
        target,
        levelLabel,
        reason,
        interviewScheduledAt,
        interviewVideoUrl,
        renewalDueAt: approval?.renewalDueAt ?? null,
      });
      return { outcome: "SUCCEEDED" };
    } catch (error) {
      const code = categorizeMailError(error);
      const terminal = code === "SENDER_REJECTED" || code === "AUTH_FAILED" || code === "UNAUTHORIZED_IP";
      return {
        outcome: terminal ? "NON_RETRYABLE" : "RETRYABLE",
        error: { code, message: "SMTP did not accept practitioner application email" },
      };
    }
  },
  async onTerminalFailure() {
    // Recorded in outbox_event status=FAILED.
  },
};
