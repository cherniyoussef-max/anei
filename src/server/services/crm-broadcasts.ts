import crypto from "node:crypto";
import { and, asc, eq, inArray, ne, sql, type SQL } from "drizzle-orm";
import { db } from "@/server/db";
import { env } from "@/server/env";
import {
  auditLogs,
  crmBroadcast,
  crmBroadcastRecipient,
  crmContact,
  crmContactTag,
  crmPipelineStage,
  crmTag,
  whatsappAccount,
  whatsappMessage,
  whatsappTemplate,
} from "@/server/db/schema";
import {
  canManageCrmBroadcasts,
  computeDailyBroadcastWindowKey,
  isTemplateParameterModeCompatible,
  resolveContactTemplateParameters,
  type CrmTemplateParameterMode,
} from "@/modules/crm/domain/permissions";
import type { OrganizationRole } from "@/modules/relationships/domain/permissions";
import { enqueueOutboxEvent, type DbClient } from "@/server/queue/outbox";
import { normalizeWhatsAppPhone } from "@/server/whatsapp/phone";

export type BroadcastSegmentFilter = {
  stageId?: string;
  tagId?: string;
};

export type BroadcastEligibleRecipient = {
  contactId: string;
  firstName: string;
  lastName: string;
  normalizedPhone: string;
};

export type BroadcastAudienceEvaluation =
  | { kind: "invalid_filter"; field: "stageId" | "tagId" }
  | {
      kind: "ok";
      totalInSegment: number;
      eligible: BroadcastEligibleRecipient[];
      skippedNoConsent: number;
      skippedSuppressedOrOptOut: number;
      skippedInvalidPhone: number;
      skippedDuplicatePhone: number;
    };

export type BroadcastPreviewResult =
  | { kind: "forbidden" }
  | { kind: "invalid_filter"; field: "stageId" | "tagId" }
  | { kind: "no_account" }
  | { kind: "invalid_template" }
  | { kind: "invalid_parameters" }
  | {
      kind: "ok";
      totalInSegment: number;
      eligibleCount: number;
      skippedNoConsent: number;
      skippedSuppressedOrOptOut: number;
      skippedInvalidPhone: number;
      skippedDuplicatePhone: number;
      dailyLimit: number;
      usedToday: number;
      remainingToday: number;
      dailyWindowKey: string;
      timeZone: string;
      sampleRecipients: Array<{ contactId: string; firstName: string; lastName: string; phone: string }>;
    };

export type BroadcastEnqueueResult =
  | { kind: "ok"; id: string; created: boolean; totalTargeted: number; dailyWindowKey: string }
  | { kind: "forbidden" }
  | { kind: "invalid_filter"; field: "stageId" | "tagId" }
  | { kind: "no_account" }
  | { kind: "invalid_template" }
  | { kind: "invalid_parameters" }
  | { kind: "empty_audience" }
  | {
      kind: "daily_limit_exceeded";
      limit: number;
      usedToday: number;
      requested: number;
      remaining: number;
      dailyWindowKey: string;
    };

function getBroadcastConfig(overrides?: { now?: Date; dailyLimit?: number; timeZone?: string }) {
  const now = overrides?.now ?? new Date();
  const timeZone = overrides?.timeZone ?? env.CRM_BROADCAST_TIMEZONE;
  const dailyLimit = overrides?.dailyLimit ?? env.CRM_BROADCAST_DAILY_ORG_LIMIT;
  const dailyWindowKey = computeDailyBroadcastWindowKey(now, timeZone);
  return { now, timeZone, dailyLimit, dailyWindowKey };
}

/**
 * Evaluates a strict server-side segment filter inside `organizationId` and
 * returns deduplicated, consented, active, valid-phone contacts along with
 * exact skip counts. Cross-org stage/tag ids fail closed.
 */
export async function evaluateBroadcastAudience(
  client: DbClient,
  organizationId: string,
  segmentFilter: BroadcastSegmentFilter,
): Promise<BroadcastAudienceEvaluation> {
  if (segmentFilter.stageId) {
    const [stage] = await client
      .select({ id: crmPipelineStage.id })
      .from(crmPipelineStage)
      .where(and(eq(crmPipelineStage.id, segmentFilter.stageId), eq(crmPipelineStage.organizationId, organizationId)))
      .limit(1);
    if (!stage) return { kind: "invalid_filter", field: "stageId" };
  }

  if (segmentFilter.tagId) {
    const [tag] = await client
      .select({ id: crmTag.id })
      .from(crmTag)
      .where(and(eq(crmTag.id, segmentFilter.tagId), eq(crmTag.organizationId, organizationId)))
      .limit(1);
    if (!tag) return { kind: "invalid_filter", field: "tagId" };
  }

  const conditions: SQL[] = [eq(crmContact.organizationId, organizationId), eq(crmContact.status, "ACTIVE")];
  if (segmentFilter.stageId) {
    conditions.push(eq(crmContact.currentStageId, segmentFilter.stageId));
  }
  if (segmentFilter.tagId) {
    const taggedRows = await client
      .select({ contactId: crmContactTag.contactId })
      .from(crmContactTag)
      .where(eq(crmContactTag.tagId, segmentFilter.tagId));
    const taggedIds = taggedRows.map((row) => row.contactId);
    if (!taggedIds.length) {
      return {
        kind: "ok",
        totalInSegment: 0,
        eligible: [],
        skippedNoConsent: 0,
        skippedSuppressedOrOptOut: 0,
        skippedInvalidPhone: 0,
        skippedDuplicatePhone: 0,
      };
    }
    conditions.push(inArray(crmContact.id, taggedIds));
  }

  const contacts = await client
    .select({
      id: crmContact.id,
      firstName: crmContact.firstName,
      lastName: crmContact.lastName,
      phone: crmContact.phone,
      whatsappOptIn: crmContact.whatsappOptIn,
      whatsappOptOutAt: crmContact.whatsappOptOutAt,
      whatsappSuppressed: crmContact.whatsappSuppressed,
    })
    .from(crmContact)
    .where(and(...conditions))
    .orderBy(asc(crmContact.createdAt), asc(crmContact.id));

  const seenPhones = new Set<string>();
  const eligible: BroadcastEligibleRecipient[] = [];
  let skippedNoConsent = 0;
  let skippedSuppressedOrOptOut = 0;
  let skippedInvalidPhone = 0;
  let skippedDuplicatePhone = 0;

  for (const contact of contacts) {
    if (contact.whatsappSuppressed || contact.whatsappOptOutAt !== null) {
      skippedSuppressedOrOptOut += 1;
      continue;
    }
    if (!contact.whatsappOptIn) {
      skippedNoConsent += 1;
      continue;
    }
    const normalizedPhone = normalizeWhatsAppPhone(contact.phone);
    if (!normalizedPhone) {
      skippedInvalidPhone += 1;
      continue;
    }
    if (seenPhones.has(normalizedPhone)) {
      skippedDuplicatePhone += 1;
      continue;
    }
    seenPhones.add(normalizedPhone);
    eligible.push({
      contactId: contact.id,
      firstName: contact.firstName,
      lastName: contact.lastName,
      normalizedPhone,
    });
  }

  return {
    kind: "ok",
    totalInSegment: contacts.length,
    eligible,
    skippedNoConsent,
    skippedSuppressedOrOptOut,
    skippedInvalidPhone,
    skippedDuplicatePhone,
  };
}

async function getUsedTodayInWindow(
  client: DbClient,
  organizationId: string,
  dailyWindowKey: string,
): Promise<number> {
  const [row] = await client
    .select({ used: sql<number>`coalesce(sum(${crmBroadcast.totalTargeted}), 0)::int` })
    .from(crmBroadcast)
    .where(
      and(
        eq(crmBroadcast.organizationId, organizationId),
        eq(crmBroadcast.dailyWindowKey, dailyWindowKey),
        ne(crmBroadcast.status, "CANCELLED"),
      ),
    );
  return Number(row?.used ?? 0);
}

type PreparedBroadcastRecipient = BroadcastEligibleRecipient & {
  bodyParameters: string[];
};

function prepareBroadcastRecipients(
  eligible: BroadcastEligibleRecipient[],
  parameterMode: CrmTemplateParameterMode,
  parameterCount: number,
): { kind: "ok"; prepared: PreparedBroadcastRecipient[] } | { kind: "invalid_parameters" } {
  const prepared: PreparedBroadcastRecipient[] = [];
  for (const recipient of eligible) {
    const bodyParameters = resolveContactTemplateParameters(parameterMode, parameterCount, recipient);
    if (!bodyParameters) {
      return { kind: "invalid_parameters" };
    }
    prepared.push({ ...recipient, bodyParameters });
  }
  return { kind: "ok", prepared };
}

/**
 * Dry-run broadcast preview: evaluates eligible contacts, skip breakdown,
 * template approval + parameter compatibility (including per-recipient values),
 * and remaining daily quota. Makes zero mutations and zero provider calls.
 */
export async function previewCrmBroadcast(
  actorRole: OrganizationRole,
  organizationId: string,
  input: {
    templateId: string;
    language: string;
    parameterMode: CrmTemplateParameterMode;
    segmentFilter: BroadcastSegmentFilter;
  },
  overrides?: { now?: Date; dailyLimit?: number; timeZone?: string },
): Promise<BroadcastPreviewResult> {
  if (!canManageCrmBroadcasts(actorRole)) return { kind: "forbidden" };

  const [account] = await db
    .select({ id: whatsappAccount.id, status: whatsappAccount.status, provider: whatsappAccount.provider })
    .from(whatsappAccount)
    .where(eq(whatsappAccount.organizationId, organizationId))
    .limit(1);
  if (!account || account.provider !== "meta" || account.status !== "ACTIVE") {
    return { kind: "no_account" };
  }

  const [template] = await db
    .select()
    .from(whatsappTemplate)
    .where(and(eq(whatsappTemplate.id, input.templateId), eq(whatsappTemplate.organizationId, organizationId)))
    .limit(1);
  if (!template || template.status !== "APPROVED" || template.language !== input.language) {
    return { kind: "invalid_template" };
  }
  if (!isTemplateParameterModeCompatible(input.parameterMode, template.parameterCount)) {
    return { kind: "invalid_parameters" };
  }

  const audience = await evaluateBroadcastAudience(db, organizationId, input.segmentFilter);
  if (audience.kind !== "ok") return audience;

  const prep = prepareBroadcastRecipients(audience.eligible, input.parameterMode, template.parameterCount);
  if (prep.kind !== "ok") return { kind: "invalid_parameters" };

  const { dailyLimit, timeZone, dailyWindowKey } = getBroadcastConfig(overrides);
  const usedToday = await getUsedTodayInWindow(db, organizationId, dailyWindowKey);

  return {
    kind: "ok",
    totalInSegment: audience.totalInSegment,
    eligibleCount: prep.prepared.length,
    skippedNoConsent: audience.skippedNoConsent,
    skippedSuppressedOrOptOut: audience.skippedSuppressedOrOptOut,
    skippedInvalidPhone: audience.skippedInvalidPhone,
    skippedDuplicatePhone: audience.skippedDuplicatePhone,
    dailyLimit,
    usedToday,
    remainingToday: Math.max(0, dailyLimit - usedToday),
    dailyWindowKey,
    timeZone,
    sampleRecipients: prep.prepared.slice(0, 20).map((item) => ({
      contactId: item.contactId,
      firstName: item.firstName,
      lastName: item.lastName,
      phone: `+${item.normalizedPhone}`,
    })),
  };
}

/**
 * Concurrency-safe, idempotent broadcast creation + outbox queuing.
 * Acquires a transaction-scoped advisory lock per (organizationId, localRequestId)
 * before checking idempotency, then acquires the per (organizationId, dailyWindowKey)
 * advisory lock (strict order: req -> day) before counting today's volume,
 * preflight-resolving every recipient's parameters, and inserting records.
 * Never inserts partial rows on invalid parameters and never invokes Meta synchronously.
 */
export async function createAndQueueCrmBroadcast(
  actorUserId: string,
  actorRole: OrganizationRole,
  organizationId: string,
  input: {
    name: string;
    templateId: string;
    language: string;
    parameterMode: CrmTemplateParameterMode;
    segmentFilter: BroadcastSegmentFilter;
    requestId?: string;
  },
  overrides?: { now?: Date; dailyLimit?: number; timeZone?: string },
): Promise<BroadcastEnqueueResult> {
  if (!canManageCrmBroadcasts(actorRole)) return { kind: "forbidden" };

  const cfg = getBroadcastConfig(overrides);
  const localRequestId = input.requestId?.trim().slice(0, 128) || null;

  return db.transaction(async (tx) => {
    if (localRequestId) {
      const reqLockKey = `crm-broadcast-req:${organizationId}:${localRequestId}`;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${reqLockKey}))`);

      const [existing] = await tx
        .select({
          id: crmBroadcast.id,
          totalTargeted: crmBroadcast.totalTargeted,
          dailyWindowKey: crmBroadcast.dailyWindowKey,
        })
        .from(crmBroadcast)
        .where(and(eq(crmBroadcast.organizationId, organizationId), eq(crmBroadcast.localRequestId, localRequestId)))
        .limit(1);
      if (existing) {
        return {
          kind: "ok",
          id: existing.id,
          created: false,
          totalTargeted: existing.totalTargeted,
          dailyWindowKey: existing.dailyWindowKey,
        };
      }
    }

    const [account] = await tx
      .select()
      .from(whatsappAccount)
      .where(eq(whatsappAccount.organizationId, organizationId))
      .limit(1);
    if (!account || account.provider !== "meta" || account.status !== "ACTIVE") {
      return { kind: "no_account" };
    }

    const [template] = await tx
      .select()
      .from(whatsappTemplate)
      .where(and(eq(whatsappTemplate.id, input.templateId), eq(whatsappTemplate.organizationId, organizationId)))
      .limit(1);
    if (!template || template.status !== "APPROVED" || template.language !== input.language) {
      return { kind: "invalid_template" };
    }
    if (!isTemplateParameterModeCompatible(input.parameterMode, template.parameterCount)) {
      return { kind: "invalid_parameters" };
    }

    // Serialize all broadcast quota checks & inserts per org + configured day window.
    const lockKey = `crm-broadcast:${organizationId}:${cfg.dailyWindowKey}`;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const audience = await evaluateBroadcastAudience(tx, organizationId, input.segmentFilter);
    if (audience.kind !== "ok") return audience;
    if (audience.eligible.length === 0) return { kind: "empty_audience" };

    // Preflight all recipient parameters BEFORE inserting any campaign, message, recipient, or outbox row.
    const prep = prepareBroadcastRecipients(audience.eligible, input.parameterMode, template.parameterCount);
    if (prep.kind !== "ok") {
      return { kind: "invalid_parameters" };
    }

    const usedToday = await getUsedTodayInWindow(tx, organizationId, cfg.dailyWindowKey);
    if (usedToday + prep.prepared.length > cfg.dailyLimit) {
      return {
        kind: "daily_limit_exceeded",
        limit: cfg.dailyLimit,
        usedToday,
        requested: prep.prepared.length,
        remaining: Math.max(0, cfg.dailyLimit - usedToday),
        dailyWindowKey: cfg.dailyWindowKey,
      };
    }

    const broadcastId = crypto.randomUUID();
    await tx.insert(crmBroadcast).values({
      id: broadcastId,
      organizationId,
      name: input.name,
      templateId: template.id,
      templateName: template.name,
      templateLanguage: template.language,
      parameterMode: input.parameterMode,
      segmentFilter: input.segmentFilter,
      status: "QUEUED",
      totalTargeted: prep.prepared.length,
      skippedNoConsent: audience.skippedNoConsent,
      skippedSuppressedOrOptOut: audience.skippedSuppressedOrOptOut,
      skippedInvalidPhone: audience.skippedInvalidPhone,
      skippedDuplicatePhone: audience.skippedDuplicatePhone,
      dailyWindowKey: cfg.dailyWindowKey,
      localRequestId,
      createdByUserId: actorUserId,
      queuedAt: cfg.now,
    });

    for (const recipient of prep.prepared) {
      const messageId = crypto.randomUUID();
      await tx.insert(whatsappMessage).values({
        id: messageId,
        organizationId,
        accountId: account.id,
        contactId: recipient.contactId,
        direction: "OUTBOUND",
        messageType: "TEMPLATE",
        status: "QUEUED",
        localRequestId: `crm-bcast:${broadcastId}:${recipient.contactId}`,
        toPhone: recipient.normalizedPhone,
        templateName: template.name,
        templateLanguage: template.language,
        bodyParameters: recipient.bodyParameters,
        bodyParametersEncrypted: null,
        createdByUserId: actorUserId,
      });

      await tx.insert(crmBroadcastRecipient).values({
        organizationId,
        broadcastId,
        contactId: recipient.contactId,
        normalizedPhone: recipient.normalizedPhone,
        whatsappMessageId: messageId,
        status: "QUEUED",
      });

      await enqueueOutboxEvent(tx, {
        organizationId,
        aggregateType: "whatsappMessage",
        aggregateId: messageId,
        eventType: "WHATSAPP_TEMPLATE_SEND",
        payload: { messageId },
        idempotencyKey: `whatsapp-message:${messageId}`,
      });
    }

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "crm.broadcast.queue",
      entityType: "crm_broadcast",
      entityId: broadcastId,
      metadata: {
        organizationId,
        templateId: template.id,
        totalTargeted: prep.prepared.length,
        dailyWindowKey: cfg.dailyWindowKey,
      },
    });

    return {
      kind: "ok",
      id: broadcastId,
      created: true,
      totalTargeted: prep.prepared.length,
      dailyWindowKey: cfg.dailyWindowKey,
    };
  });
}

const broadcastStatusRank: Record<string, number> = {
  QUEUED: 0,
  SENT: 1,
  DELIVERED: 2,
  READ: 3,
  FAILED: 4,
  SKIPPED: 4,
};

/**
 * Updates `crm_broadcast_recipient` monotonically when its `whatsapp_message`
 * advances via worker delivery or Meta status webhook, and recomputes the
 * parent `crm_broadcast.status` from persisted recipient states.
 */
export async function syncBroadcastRecipientStatusForMessage(
  tx: DbClient,
  organizationId: string,
  whatsappMessageId: string,
  nextStatus: "SENT" | "DELIVERED" | "READ" | "FAILED" | "SKIPPED",
  error?: { code?: string | null; message?: string | null },
): Promise<void> {
  const [recipient] = await tx
    .select({
      id: crmBroadcastRecipient.id,
      broadcastId: crmBroadcastRecipient.broadcastId,
      status: crmBroadcastRecipient.status,
    })
    .from(crmBroadcastRecipient)
    .where(
      and(
        eq(crmBroadcastRecipient.organizationId, organizationId),
        eq(crmBroadcastRecipient.whatsappMessageId, whatsappMessageId),
      ),
    )
    .limit(1);

  if (!recipient) return;

  const curRank = broadcastStatusRank[recipient.status] ?? 0;
  const nextRank = broadcastStatusRank[nextStatus] ?? 0;
  if (nextRank <= curRank) return;

  await tx
    .update(crmBroadcastRecipient)
    .set({
      status: nextStatus,
      skipOrErrorCode: error?.code ? error.code.slice(0, 64) : null,
      skipOrErrorMessage: error?.message ? error.message.slice(0, 500) : null,
      updatedAt: new Date(),
    })
    .where(eq(crmBroadcastRecipient.id, recipient.id));

  const [counts] = await tx
    .select({
      total: sql<number>`count(*)::int`,
      queued: sql<number>`count(*) filter (where ${crmBroadcastRecipient.status} = 'QUEUED')::int`,
      succeeded: sql<number>`count(*) filter (where ${crmBroadcastRecipient.status} in ('SENT','DELIVERED','READ'))::int`,
      failedOrSkipped: sql<number>`count(*) filter (where ${crmBroadcastRecipient.status} in ('FAILED','SKIPPED'))::int`,
    })
    .from(crmBroadcastRecipient)
    .where(eq(crmBroadcastRecipient.broadcastId, recipient.broadcastId));

  const total = Number(counts?.total ?? 0);
  const queued = Number(counts?.queued ?? 0);
  const failedOrSkipped = Number(counts?.failedOrSkipped ?? 0);
  const now = new Date();

  let broadcastStatus: "QUEUED" | "PROCESSING" | "COMPLETED" | "PARTIAL_FAILURE" = "PROCESSING";
  if (queued === total) {
    broadcastStatus = "QUEUED";
  } else if (queued > 0) {
    broadcastStatus = "PROCESSING";
  } else if (failedOrSkipped > 0) {
    broadcastStatus = "PARTIAL_FAILURE";
  } else {
    broadcastStatus = "COMPLETED";
  }

  await tx
    .update(crmBroadcast)
    .set({
      status: broadcastStatus,
      completedAt: queued === 0 ? now : null,
      updatedAt: now,
    })
    .where(eq(crmBroadcast.id, recipient.broadcastId));
}
