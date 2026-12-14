import { and, count, desc, eq, gte, inArray, lte, ne, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { env } from "@/server/env";
import {
  admission,
  appointment,
  assessment,
  crmAutomationRule,
  crmAutomationRun,
  crmBroadcast,
  crmBroadcastRecipient,
  crmContact,
  crmContactActivity,
  crmPipeline,
  crmPipelineStage,
  crmTag,
  whatsappMessage,
  whatsappTemplate,
} from "@/server/db/schema";
import { computeDailyBroadcastWindowKey, type CrmReportWindow } from "@/modules/crm/domain/permissions";
import { normalizeWhatsAppPhoneSql } from "@/modules/crm/domain/phone-sql";

export type CrmAutomationRuleListItem = {
  id: string;
  organizationId: string;
  name: string;
  triggerEventType: string;
  conditionStageId: string | null;
  conditionStageName: string | null;
  conditionTagId: string | null;
  conditionTagName: string | null;
  actionType: string;
  templateId: string | null;
  templateName: string | null;
  templateLanguage: string | null;
  templateStatus: string | null;
  parameterMode: string;
  targetTagId: string | null;
  targetTagName: string | null;
  status: string;
  pausedAt: Date | null;
  lastTriggeredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export async function listCrmAutomationRules(organizationId: string): Promise<CrmAutomationRuleListItem[]> {
  const rows = await db
    .select({
      rule: crmAutomationRule,
      templateName: whatsappTemplate.name,
      templateStatus: whatsappTemplate.status,
      conditionStageName: crmPipelineStage.name,
    })
    .from(crmAutomationRule)
    .leftJoin(whatsappTemplate, eq(whatsappTemplate.id, crmAutomationRule.templateId))
    .leftJoin(crmPipelineStage, eq(crmPipelineStage.id, crmAutomationRule.conditionStageId))
    .where(eq(crmAutomationRule.organizationId, organizationId))
    .orderBy(desc(crmAutomationRule.createdAt));

  const tagIds = Array.from(
    new Set(
      rows.flatMap((r) => [r.rule.conditionTagId, r.rule.targetTagId].filter((v): v is string => Boolean(v))),
    ),
  );
  const tagMap = new Map<string, string>();
  if (tagIds.length) {
    const tags = await db
      .select({ id: crmTag.id, name: crmTag.name })
      .from(crmTag)
      .where(and(eq(crmTag.organizationId, organizationId), inArray(crmTag.id, tagIds)));
    for (const tag of tags) tagMap.set(tag.id, tag.name);
  }

  return rows.map(({ rule, templateName, templateStatus, conditionStageName }) => ({
    id: rule.id,
    organizationId: rule.organizationId,
    name: rule.name,
    triggerEventType: rule.triggerEventType,
    conditionStageId: rule.conditionStageId,
    conditionStageName: conditionStageName ?? null,
    conditionTagId: rule.conditionTagId,
    conditionTagName: rule.conditionTagId ? (tagMap.get(rule.conditionTagId) ?? null) : null,
    actionType: rule.actionType,
    templateId: rule.templateId,
    templateName: templateName ?? null,
    templateLanguage: rule.templateLanguage,
    templateStatus: templateStatus ?? null,
    parameterMode: rule.parameterMode,
    targetTagId: rule.targetTagId,
    targetTagName: rule.targetTagId ? (tagMap.get(rule.targetTagId) ?? null) : null,
    status: rule.status,
    pausedAt: rule.pausedAt,
    lastTriggeredAt: rule.lastTriggeredAt,
    createdAt: rule.createdAt,
    updatedAt: rule.updatedAt,
  }));
}

export async function listCrmAutomationRuns(organizationId: string, ruleId?: string, limit = 40) {
  const safeLimit = Math.min(Math.max(1, limit), 100);
  return db
    .select({
      id: crmAutomationRun.id,
      ruleId: crmAutomationRun.ruleId,
      ruleName: crmAutomationRule.name,
      contactId: crmAutomationRun.contactId,
      contactFirstName: crmContact.firstName,
      contactLastName: crmContact.lastName,
      triggerEventType: crmAutomationRun.triggerEventType,
      triggerEventKey: crmAutomationRun.triggerEventKey,
      status: crmAutomationRun.status,
      skipReason: crmAutomationRun.skipReason,
      whatsappMessageId: crmAutomationRun.whatsappMessageId,
      lastErrorCode: crmAutomationRun.lastErrorCode,
      lastErrorMessage: crmAutomationRun.lastErrorMessage,
      processedAt: crmAutomationRun.processedAt,
      createdAt: crmAutomationRun.createdAt,
    })
    .from(crmAutomationRun)
    .innerJoin(crmAutomationRule, eq(crmAutomationRule.id, crmAutomationRun.ruleId))
    .innerJoin(crmContact, eq(crmContact.id, crmAutomationRun.contactId))
    .where(
      and(
        eq(crmAutomationRun.organizationId, organizationId),
        ruleId ? eq(crmAutomationRun.ruleId, ruleId) : undefined,
      ),
    )
    .orderBy(desc(crmAutomationRun.createdAt))
    .limit(safeLimit);
}

export async function getCrmAutomationRuleDetail(organizationId: string, ruleId: string) {
  const rules = await listCrmAutomationRules(organizationId);
  const rule = rules.find((r) => r.id === ruleId);
  if (!rule) return null;
  const runs = await listCrmAutomationRuns(organizationId, ruleId, 50);
  return { rule, runs };
}

export async function listCrmBroadcasts(organizationId: string, limit = 30, now = new Date()) {
  const safeLimit = Math.min(Math.max(1, limit), 100);
  const broadcasts = await db
    .select()
    .from(crmBroadcast)
    .where(eq(crmBroadcast.organizationId, organizationId))
    .orderBy(desc(crmBroadcast.createdAt))
    .limit(safeLimit);

  const ids = broadcasts.map((b) => b.id);
  const countsMap = new Map<
    string,
    { queued: number; sent: number; delivered: number; read: number; failed: number; skipped: number }
  >();

  if (ids.length) {
    const aggRows = await db
      .select({
        broadcastId: crmBroadcastRecipient.broadcastId,
        queued: sql<number>`count(*) filter (where ${crmBroadcastRecipient.status} = 'QUEUED')::int`,
        sent: sql<number>`count(*) filter (where ${crmBroadcastRecipient.status} = 'SENT')::int`,
        delivered: sql<number>`count(*) filter (where ${crmBroadcastRecipient.status} = 'DELIVERED')::int`,
        read: sql<number>`count(*) filter (where ${crmBroadcastRecipient.status} = 'READ')::int`,
        failed: sql<number>`count(*) filter (where ${crmBroadcastRecipient.status} = 'FAILED')::int`,
        skipped: sql<number>`count(*) filter (where ${crmBroadcastRecipient.status} = 'SKIPPED')::int`,
      })
      .from(crmBroadcastRecipient)
      .where(and(eq(crmBroadcastRecipient.organizationId, organizationId), inArray(crmBroadcastRecipient.broadcastId, ids)))
      .groupBy(crmBroadcastRecipient.broadcastId);

    for (const row of aggRows) {
      countsMap.set(row.broadcastId, {
        queued: Number(row.queued),
        sent: Number(row.sent),
        delivered: Number(row.delivered),
        read: Number(row.read),
        failed: Number(row.failed),
        skipped: Number(row.skipped),
      });
    }
  }

  const timeZone = env.CRM_BROADCAST_TIMEZONE;
  const dailyLimit = env.CRM_BROADCAST_DAILY_ORG_LIMIT;
  const dailyWindowKey = computeDailyBroadcastWindowKey(now, timeZone);
  const [usageRow] = await db
    .select({ used: sql<number>`coalesce(sum(${crmBroadcast.totalTargeted}), 0)::int` })
    .from(crmBroadcast)
    .where(
      and(
        eq(crmBroadcast.organizationId, organizationId),
        eq(crmBroadcast.dailyWindowKey, dailyWindowKey),
        ne(crmBroadcast.status, "CANCELLED"),
      ),
    );
  const usedToday = Number(usageRow?.used ?? 0);

  return {
    broadcasts: broadcasts.map((b) => ({
      ...b,
      deliveryCounts: countsMap.get(b.id) ?? {
        queued: 0,
        sent: 0,
        delivered: 0,
        read: 0,
        failed: 0,
        skipped: 0,
      },
    })),
    quota: {
      dailyLimit,
      usedToday,
      remainingToday: Math.max(0, dailyLimit - usedToday),
      dailyWindowKey,
      timeZone,
    },
  };
}

export async function getCrmBroadcastDetail(organizationId: string, broadcastId: string) {
  const [broadcast] = await db
    .select()
    .from(crmBroadcast)
    .where(and(eq(crmBroadcast.id, broadcastId), eq(crmBroadcast.organizationId, organizationId)))
    .limit(1);
  if (!broadcast) return null;

  const recipients = await db
    .select({
      id: crmBroadcastRecipient.id,
      contactId: crmBroadcastRecipient.contactId,
      firstName: crmContact.firstName,
      lastName: crmContact.lastName,
      normalizedPhone: crmBroadcastRecipient.normalizedPhone,
      whatsappMessageId: crmBroadcastRecipient.whatsappMessageId,
      status: crmBroadcastRecipient.status,
      skipOrErrorCode: crmBroadcastRecipient.skipOrErrorCode,
      skipOrErrorMessage: crmBroadcastRecipient.skipOrErrorMessage,
      updatedAt: crmBroadcastRecipient.updatedAt,
    })
    .from(crmBroadcastRecipient)
    .innerJoin(crmContact, eq(crmContact.id, crmBroadcastRecipient.contactId))
    .where(
      and(
        eq(crmBroadcastRecipient.organizationId, organizationId),
        eq(crmBroadcastRecipient.broadcastId, broadcastId),
      ),
    )
    .orderBy(desc(crmBroadcastRecipient.updatedAt))
    .limit(200);

  return { broadcast, recipients };
}

export type CrmPipelineReport = {
  organizationId: string;
  window: CrmReportWindow;
  windowStartIso: string | null;
  windowEndIso: string;
  contacts: {
    activeTotal: number;
    archivedTotal: number;
    whatsappOptInActive: number;
    whatsappOptInUnbound: number;
    whatsappSuppressedOrOptOutActive: number;
    activeWithoutStage: number;
    createdInWindow: number;
  };
  stages: Array<{
    pipelineId: string;
    pipelineName: string;
    stageId: string;
    stageName: string;
    position: number;
    activeContactCount: number;
  }>;
  stageTransitionsInWindow: number;
  assessmentsInWindow: {
    draft: number;
    completed: number;
  };
  admissionsInWindow: {
    pending: number;
    accepted: number;
    rejected: number;
  };
  appointmentsInWindow: {
    scheduled: number;
    confirmed: number;
    completed: number;
    cancelled: number;
    noShow: number;
  };
  messagingInWindow: {
    outboundQueued: number;
    outboundSent: number;
    outboundDelivered: number;
    outboundRead: number;
    outboundFailed: number;
    inboundReceived: number;
    broadcastsCreated: number;
    automationRunsSucceeded: number;
    automationRunsSkipped: number;
    automationRunsFailed: number;
  };
};

function computeWindowBounds(window: CrmReportWindow, now: Date): { start: Date | null; end: Date } {
  const end = now;
  if (window === "all") return { start: null, end };
  const days = window === "7d" ? 7 : window === "30d" ? 30 : 90;
  return { start: new Date(now.getTime() - days * 86_400_000), end };
}

/**
 * Computes organization-scoped CRM pipeline & channel reporting directly in
 * PostgreSQL (`COUNT(*) FILTER` / `GROUP BY`), loading zero bulk datasets
 * into Node. Every count strictly filters by `organizationId` and explicit
 * `[start, end]` window timestamps.
 */
export async function getCrmPipelineReport(
  organizationId: string,
  window: CrmReportWindow = "30d",
  now = new Date(),
): Promise<CrmPipelineReport> {
  const { start, end } = computeWindowBounds(window, now);
  const normPhoneSql = normalizeWhatsAppPhoneSql(crmContact.phone);
  const phoneBoundConsentSql = sql`(${crmContact.whatsappOptInPhone} is not null and (${normPhoneSql}) is not null and ${crmContact.whatsappOptInPhone} = (${normPhoneSql}))`;

  const [
    contactRows,
    stageRows,
    stageTransitionRows,
    assessmentRows,
    admissionRows,
    appointmentRows,
    messageRows,
    broadcastCountRows,
    automationRunRows,
  ] = await Promise.all([
    db
      .select({
        activeTotal: sql<number>`count(*) filter (where ${crmContact.status} = 'ACTIVE')::int`,
        archivedTotal: sql<number>`count(*) filter (where ${crmContact.status} = 'ARCHIVED')::int`,
        whatsappOptInActive: sql<number>`count(*) filter (where ${crmContact.status} = 'ACTIVE' and ${crmContact.whatsappOptIn} = true and ${crmContact.whatsappSuppressed} = false and ${crmContact.whatsappOptOutAt} is null and ${phoneBoundConsentSql})::int`,
        whatsappOptInUnbound: sql<number>`count(*) filter (where ${crmContact.status} = 'ACTIVE' and ${crmContact.whatsappOptIn} = true and ${crmContact.whatsappSuppressed} = false and ${crmContact.whatsappOptOutAt} is null and not (${phoneBoundConsentSql}))::int`,
        whatsappSuppressedOrOptOutActive: sql<number>`count(*) filter (where ${crmContact.status} = 'ACTIVE' and (${crmContact.whatsappSuppressed} = true or ${crmContact.whatsappOptOutAt} is not null))::int`,
        activeWithoutStage: sql<number>`count(*) filter (where ${crmContact.status} = 'ACTIVE' and ${crmContact.currentStageId} is null)::int`,
        createdInWindow: start
          ? sql<number>`count(*) filter (where ${crmContact.createdAt} >= ${start} and ${crmContact.createdAt} <= ${end})::int`
          : sql<number>`count(*)::int`,
      })
      .from(crmContact)
      .where(eq(crmContact.organizationId, organizationId)),

    db
      .select({
        pipelineId: crmPipeline.id,
        pipelineName: crmPipeline.name,
        stageId: crmPipelineStage.id,
        stageName: crmPipelineStage.name,
        position: crmPipelineStage.position,
        activeContactCount: sql<number>`count(${crmContact.id}) filter (where ${crmContact.status} = 'ACTIVE')::int`,
      })
      .from(crmPipelineStage)
      .innerJoin(crmPipeline, eq(crmPipeline.id, crmPipelineStage.pipelineId))
      .leftJoin(crmContact, eq(crmContact.currentStageId, crmPipelineStage.id))
      .where(eq(crmPipelineStage.organizationId, organizationId))
      .groupBy(crmPipeline.id, crmPipeline.name, crmPipelineStage.id, crmPipelineStage.name, crmPipelineStage.position)
      .orderBy(crmPipeline.name, crmPipelineStage.position),

    db
      .select({ value: count() })
      .from(crmContactActivity)
      .innerJoin(crmContact, eq(crmContact.id, crmContactActivity.contactId))
      .where(
        and(
          eq(crmContact.organizationId, organizationId),
          eq(crmContactActivity.type, "STAGE_CHANGED"),
          start ? gte(crmContactActivity.createdAt, start) : undefined,
          lte(crmContactActivity.createdAt, end),
        ),
      ),

    db
      .select({
        draft: sql<number>`count(*) filter (where ${assessment.status} = 'DRAFT')::int`,
        completed: sql<number>`count(*) filter (where ${assessment.status} = 'COMPLETED')::int`,
      })
      .from(assessment)
      .where(
        and(
          eq(assessment.organizationId, organizationId),
          start ? gte(assessment.createdAt, start) : undefined,
          lte(assessment.createdAt, end),
        ),
      ),

    db
      .select({
        pending: sql<number>`count(*) filter (where ${admission.decision} = 'PENDING')::int`,
        accepted: sql<number>`count(*) filter (where ${admission.decision} = 'ACCEPTED')::int`,
        rejected: sql<number>`count(*) filter (where ${admission.decision} = 'REJECTED')::int`,
      })
      .from(admission)
      .where(
        and(
          eq(admission.organizationId, organizationId),
          start ? gte(admission.createdAt, start) : undefined,
          lte(admission.createdAt, end),
        ),
      ),

    db
      .select({
        scheduled: sql<number>`count(*) filter (where ${appointment.status} = 'SCHEDULED')::int`,
        confirmed: sql<number>`count(*) filter (where ${appointment.status} = 'CONFIRMED')::int`,
        completed: sql<number>`count(*) filter (where ${appointment.status} = 'COMPLETED')::int`,
        cancelled: sql<number>`count(*) filter (where ${appointment.status} = 'CANCELLED')::int`,
        noShow: sql<number>`count(*) filter (where ${appointment.status} = 'NO_SHOW')::int`,
      })
      .from(appointment)
      .where(
        and(
          eq(appointment.organizationId, organizationId),
          start ? gte(appointment.createdAt, start) : undefined,
          lte(appointment.createdAt, end),
        ),
      ),

    db
      .select({
        outboundQueued: sql<number>`count(*) filter (where ${whatsappMessage.direction} = 'OUTBOUND' and ${whatsappMessage.status} = 'QUEUED')::int`,
        outboundSent: sql<number>`count(*) filter (where ${whatsappMessage.direction} = 'OUTBOUND' and ${whatsappMessage.status} = 'SENT')::int`,
        outboundDelivered: sql<number>`count(*) filter (where ${whatsappMessage.direction} = 'OUTBOUND' and ${whatsappMessage.status} = 'DELIVERED')::int`,
        outboundRead: sql<number>`count(*) filter (where ${whatsappMessage.direction} = 'OUTBOUND' and ${whatsappMessage.status} = 'READ')::int`,
        outboundFailed: sql<number>`count(*) filter (where ${whatsappMessage.direction} = 'OUTBOUND' and ${whatsappMessage.status} = 'FAILED')::int`,
        inboundReceived: sql<number>`count(*) filter (where ${whatsappMessage.direction} = 'INBOUND')::int`,
      })
      .from(whatsappMessage)
      .where(
        and(
          eq(whatsappMessage.organizationId, organizationId),
          start ? gte(whatsappMessage.createdAt, start) : undefined,
          lte(whatsappMessage.createdAt, end),
        ),
      ),

    db
      .select({ value: count() })
      .from(crmBroadcast)
      .where(
        and(
          eq(crmBroadcast.organizationId, organizationId),
          ne(crmBroadcast.status, "CANCELLED"),
          start ? gte(crmBroadcast.createdAt, start) : undefined,
          lte(crmBroadcast.createdAt, end),
        ),
      ),

    db
      .select({
        succeeded: sql<number>`count(*) filter (where ${crmAutomationRun.status} = 'SUCCEEDED')::int`,
        skipped: sql<number>`count(*) filter (where ${crmAutomationRun.status} = 'SKIPPED')::int`,
        failed: sql<number>`count(*) filter (where ${crmAutomationRun.status} = 'FAILED')::int`,
      })
      .from(crmAutomationRun)
      .where(
        and(
          eq(crmAutomationRun.organizationId, organizationId),
          start ? gte(crmAutomationRun.createdAt, start) : undefined,
          lte(crmAutomationRun.createdAt, end),
        ),
      ),
  ]);

  const c = contactRows[0];
  const assess = assessmentRows[0];
  const adm = admissionRows[0];
  const appt = appointmentRows[0];
  const msg = messageRows[0];
  const arun = automationRunRows[0];

  return {
    organizationId,
    window,
    windowStartIso: start ? start.toISOString() : null,
    windowEndIso: end.toISOString(),
    contacts: {
      activeTotal: Number(c?.activeTotal ?? 0),
      archivedTotal: Number(c?.archivedTotal ?? 0),
      whatsappOptInActive: Number(c?.whatsappOptInActive ?? 0),
      whatsappOptInUnbound: Number(c?.whatsappOptInUnbound ?? 0),
      whatsappSuppressedOrOptOutActive: Number(c?.whatsappSuppressedOrOptOutActive ?? 0),
      activeWithoutStage: Number(c?.activeWithoutStage ?? 0),
      createdInWindow: Number(c?.createdInWindow ?? 0),
    },
    stages: stageRows.map((row) => ({
      pipelineId: row.pipelineId,
      pipelineName: row.pipelineName,
      stageId: row.stageId,
      stageName: row.stageName,
      position: row.position,
      activeContactCount: Number(row.activeContactCount),
    })),
    stageTransitionsInWindow: Number(stageTransitionRows[0]?.value ?? 0),
    assessmentsInWindow: {
      draft: Number(assess?.draft ?? 0),
      completed: Number(assess?.completed ?? 0),
    },
    admissionsInWindow: {
      pending: Number(adm?.pending ?? 0),
      accepted: Number(adm?.accepted ?? 0),
      rejected: Number(adm?.rejected ?? 0),
    },
    appointmentsInWindow: {
      scheduled: Number(appt?.scheduled ?? 0),
      confirmed: Number(appt?.confirmed ?? 0),
      completed: Number(appt?.completed ?? 0),
      cancelled: Number(appt?.cancelled ?? 0),
      noShow: Number(appt?.noShow ?? 0),
    },
    messagingInWindow: {
      outboundQueued: Number(msg?.outboundQueued ?? 0),
      outboundSent: Number(msg?.outboundSent ?? 0),
      outboundDelivered: Number(msg?.outboundDelivered ?? 0),
      outboundRead: Number(msg?.outboundRead ?? 0),
      outboundFailed: Number(msg?.outboundFailed ?? 0),
      inboundReceived: Number(msg?.inboundReceived ?? 0),
      broadcastsCreated: Number(broadcastCountRows[0]?.value ?? 0),
      automationRunsSucceeded: Number(arun?.succeeded ?? 0),
      automationRunsSkipped: Number(arun?.skipped ?? 0),
      automationRunsFailed: Number(arun?.failed ?? 0),
    },
  };
}
