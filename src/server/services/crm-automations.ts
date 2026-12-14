import crypto from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/server/db";
import {
  auditLogs,
  crmAutomationRule,
  crmAutomationRun,
  crmContact,
  crmContactActivity,
  crmContactTag,
  crmPipelineStage,
  crmTag,
  whatsappAccount,
  whatsappMessage,
  whatsappTemplate,
} from "@/server/db/schema";
import {
  canManageCrmAutomations,
  isContactWhatsAppConsentEligible,
  isTemplateParameterModeCompatible,
  isWhatsAppPreDispatchSkipCode,
  resolveContactTemplateParameters,
  type CrmAutomationActionType,
  type CrmAutomationRuleStatus,
  type CrmAutomationTriggerEventType,
  type CrmTemplateParameterMode,
} from "@/modules/crm/domain/permissions";
import type { OrganizationRole } from "@/modules/relationships/domain/permissions";
import { enqueueOutboxEvent, type DbClient } from "@/server/queue/outbox";
import { normalizeWhatsAppPhone } from "@/server/whatsapp/phone";
import type { HandlerOutcome } from "@/server/queue/handler-types";

export type AutomationMutationResult =
  | { kind: "ok"; id: string }
  | { kind: "forbidden" }
  | { kind: "not_found" }
  | { kind: "invalid_condition" }
  | { kind: "invalid_template" }
  | { kind: "invalid_target" }
  | { kind: "invalid_parameters" };

export async function createCrmAutomationRule(
  actorUserId: string,
  actorRole: OrganizationRole,
  organizationId: string,
  data: {
    name: string;
    triggerEventType: CrmAutomationTriggerEventType;
    conditionStageId?: string | null;
    conditionTagId?: string | null;
    actionType: CrmAutomationActionType;
    templateId?: string | null;
    templateLanguage?: string | null;
    parameterMode?: CrmTemplateParameterMode;
    targetTagId?: string | null;
    status?: CrmAutomationRuleStatus;
  },
): Promise<AutomationMutationResult> {
  if (!canManageCrmAutomations(actorRole)) return { kind: "forbidden" };

  return db.transaction(async (tx) => {
    const condOk = await validateRuleConditions(tx, organizationId, {
      triggerEventType: data.triggerEventType,
      conditionStageId: data.conditionStageId ?? null,
      conditionTagId: data.conditionTagId ?? null,
    });
    if (!condOk) return { kind: "invalid_condition" };

    const parameterMode: CrmTemplateParameterMode = data.parameterMode ?? "NONE";
    const status: CrmAutomationRuleStatus = data.status ?? "DRAFT";

    if (data.actionType === "SEND_WHATSAPP_TEMPLATE") {
      if (!data.templateId || !data.templateLanguage) return { kind: "invalid_template" };
      const [tpl] = await tx
        .select()
        .from(whatsappTemplate)
        .where(and(eq(whatsappTemplate.id, data.templateId), eq(whatsappTemplate.organizationId, organizationId)))
        .limit(1);
      if (!tpl || tpl.status !== "APPROVED" || tpl.language !== data.templateLanguage) {
        return { kind: "invalid_template" };
      }
      if (!isTemplateParameterModeCompatible(parameterMode, tpl.parameterCount)) {
        return { kind: "invalid_parameters" };
      }
    } else if (data.actionType === "ATTACH_TAG") {
      if (!data.targetTagId) return { kind: "invalid_target" };
      const [tag] = await tx
        .select({ id: crmTag.id })
        .from(crmTag)
        .where(and(eq(crmTag.id, data.targetTagId), eq(crmTag.organizationId, organizationId)))
        .limit(1);
      if (!tag) return { kind: "invalid_target" };
    }

    const now = new Date();
    const [rule] = await tx
      .insert(crmAutomationRule)
      .values({
        organizationId,
        name: data.name,
        triggerEventType: data.triggerEventType,
        conditionStageId: data.conditionStageId ?? null,
        conditionTagId: data.conditionTagId ?? null,
        actionType: data.actionType,
        templateId: data.actionType === "SEND_WHATSAPP_TEMPLATE" ? data.templateId ?? null : null,
        templateLanguage: data.actionType === "SEND_WHATSAPP_TEMPLATE" ? data.templateLanguage ?? null : null,
        parameterMode: data.actionType === "SEND_WHATSAPP_TEMPLATE" ? parameterMode : "NONE",
        targetTagId: data.actionType === "ATTACH_TAG" ? data.targetTagId ?? null : null,
        status,
        createdByUserId: actorUserId,
        pausedAt: status === "PAUSED" ? now : null,
      })
      .returning({ id: crmAutomationRule.id });

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "crm.automation.create",
      entityType: "crm_automation_rule",
      entityId: rule.id,
      metadata: {
        organizationId,
        triggerEventType: data.triggerEventType,
        actionType: data.actionType,
        status,
      },
    });

    return { kind: "ok", id: rule.id };
  });
}

export async function updateCrmAutomationRule(
  actorUserId: string,
  actorRole: OrganizationRole,
  organizationId: string,
  ruleId: string,
  data: {
    name?: string;
    status?: CrmAutomationRuleStatus;
    conditionStageId?: string | null;
    conditionTagId?: string | null;
    templateId?: string | null;
    templateLanguage?: string | null;
    parameterMode?: CrmTemplateParameterMode;
    targetTagId?: string | null;
  },
): Promise<AutomationMutationResult> {
  if (!canManageCrmAutomations(actorRole)) return { kind: "forbidden" };

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(crmAutomationRule)
      .where(and(eq(crmAutomationRule.id, ruleId), eq(crmAutomationRule.organizationId, organizationId)))
      .limit(1);
    if (!existing) return { kind: "not_found" };

    const nextConditionStageId =
      data.conditionStageId !== undefined ? data.conditionStageId : existing.conditionStageId;
    const nextConditionTagId =
      data.conditionTagId !== undefined ? data.conditionTagId : existing.conditionTagId;
    const condOk = await validateRuleConditions(tx, organizationId, {
      triggerEventType: existing.triggerEventType as CrmAutomationTriggerEventType,
      conditionStageId: nextConditionStageId,
      conditionTagId: nextConditionTagId,
    });
    if (!condOk) return { kind: "invalid_condition" };

    const nextStatus = (data.status ?? existing.status) as CrmAutomationRuleStatus;
    const nextTemplateId = data.templateId !== undefined ? data.templateId : existing.templateId;
    const nextTemplateLanguage =
      data.templateLanguage !== undefined ? data.templateLanguage : existing.templateLanguage;
    const nextParameterMode = (data.parameterMode ?? existing.parameterMode) as CrmTemplateParameterMode;
    const nextTargetTagId = data.targetTagId !== undefined ? data.targetTagId : existing.targetTagId;

    if (existing.actionType === "SEND_WHATSAPP_TEMPLATE") {
      if (!nextTemplateId || !nextTemplateLanguage) return { kind: "invalid_template" };
      const [tpl] = await tx
        .select()
        .from(whatsappTemplate)
        .where(and(eq(whatsappTemplate.id, nextTemplateId), eq(whatsappTemplate.organizationId, organizationId)))
        .limit(1);
      if (!tpl || tpl.language !== nextTemplateLanguage || (nextStatus === "ACTIVE" && tpl.status !== "APPROVED")) {
        return { kind: "invalid_template" };
      }
      if (!isTemplateParameterModeCompatible(nextParameterMode, tpl.parameterCount)) {
        return { kind: "invalid_parameters" };
      }
    } else if (existing.actionType === "ATTACH_TAG") {
      if (!nextTargetTagId) return { kind: "invalid_target" };
      const [tag] = await tx
        .select({ id: crmTag.id })
        .from(crmTag)
        .where(and(eq(crmTag.id, nextTargetTagId), eq(crmTag.organizationId, organizationId)))
        .limit(1);
      if (!tag) return { kind: "invalid_target" };
    }

    const now = new Date();
    await tx
      .update(crmAutomationRule)
      .set({
        name: data.name ?? existing.name,
        conditionStageId: nextConditionStageId,
        conditionTagId: nextConditionTagId,
        templateId: existing.actionType === "SEND_WHATSAPP_TEMPLATE" ? nextTemplateId : null,
        templateLanguage: existing.actionType === "SEND_WHATSAPP_TEMPLATE" ? nextTemplateLanguage : null,
        parameterMode: existing.actionType === "SEND_WHATSAPP_TEMPLATE" ? nextParameterMode : "NONE",
        targetTagId: existing.actionType === "ATTACH_TAG" ? nextTargetTagId : null,
        status: nextStatus,
        pausedAt: nextStatus === "PAUSED" ? now : nextStatus === "ACTIVE" ? null : existing.pausedAt,
        updatedAt: now,
      })
      .where(eq(crmAutomationRule.id, ruleId));

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "crm.automation.update",
      entityType: "crm_automation_rule",
      entityId: ruleId,
      metadata: { organizationId, status: nextStatus },
    });

    return { kind: "ok", id: ruleId };
  });
}

async function validateRuleConditions(
  tx: DbClient,
  organizationId: string,
  input: {
    triggerEventType: CrmAutomationTriggerEventType;
    conditionStageId: string | null;
    conditionTagId: string | null;
  },
): Promise<boolean> {
  if (input.conditionStageId) {
    if (input.triggerEventType !== "STAGE_CHANGED") return false;
    const [stage] = await tx
      .select({ id: crmPipelineStage.id })
      .from(crmPipelineStage)
      .where(and(eq(crmPipelineStage.id, input.conditionStageId), eq(crmPipelineStage.organizationId, organizationId)))
      .limit(1);
    if (!stage) return false;
  }
  if (input.conditionTagId) {
    if (input.triggerEventType !== "TAG_ATTACHED") return false;
    const [tag] = await tx
      .select({ id: crmTag.id })
      .from(crmTag)
      .where(and(eq(crmTag.id, input.conditionTagId), eq(crmTag.organizationId, organizationId)))
      .limit(1);
    if (!tag) return false;
  }
  return true;
}

/**
 * Evaluates and enqueues matching ACTIVE automation rules for a real CRM domain
 * event inside the caller's in-flight database transaction (`tx`).
 *
 * Loop-prevention invariant: mutations caused by an automation run MUST pass
 * `originAutomationRunId`, in which case this function immediately returns []
 * so an automation can never trigger itself or a secondary cascade.
 * Idempotency invariant: `UNIQUE (rule_id, trigger_event_key)` on
 * `crm_automation_run` ensures duplicate trigger deliveries create at most one
 * run and one outbox job.
 */
export async function enqueueMatchingCrmAutomations(
  tx: DbClient,
  input: {
    organizationId: string;
    triggerEventType: CrmAutomationTriggerEventType;
    contactId: string;
    sourceEventKey: string;
    stageId?: string | null;
    tagId?: string | null;
    originAutomationRunId?: string | null;
  },
): Promise<string[]> {
  if (input.originAutomationRunId) {
    return [];
  }

  const rules = await tx
    .select()
    .from(crmAutomationRule)
    .where(
      and(
        eq(crmAutomationRule.organizationId, input.organizationId),
        eq(crmAutomationRule.triggerEventType, input.triggerEventType),
        eq(crmAutomationRule.status, "ACTIVE"),
      ),
    );

  if (!rules.length) return [];

  const enqueuedRunIds: string[] = [];
  const now = new Date();

  for (const rule of rules) {
    if (rule.conditionStageId && rule.conditionStageId !== input.stageId) {
      continue;
    }
    if (rule.conditionTagId && rule.conditionTagId !== input.tagId) {
      continue;
    }

    const [inserted] = await tx
      .insert(crmAutomationRun)
      .values({
        organizationId: input.organizationId,
        ruleId: rule.id,
        contactId: input.contactId,
        triggerEventType: input.triggerEventType,
        triggerEventKey: input.sourceEventKey,
        status: "QUEUED",
      })
      .onConflictDoNothing({ target: [crmAutomationRun.ruleId, crmAutomationRun.triggerEventKey] })
      .returning({ id: crmAutomationRun.id });

    if (!inserted) {
      continue;
    }

    await enqueueOutboxEvent(tx, {
      organizationId: input.organizationId,
      aggregateType: "crmAutomationRun",
      aggregateId: inserted.id,
      eventType: "CRM_AUTOMATION_EXECUTE",
      payload: { automationRunId: inserted.id },
      idempotencyKey: `crm-automation-run:${inserted.id}`,
    });

    await tx
      .update(crmAutomationRule)
      .set({ lastTriggeredAt: now, updatedAt: now })
      .where(eq(crmAutomationRule.id, rule.id));

    enqueuedRunIds.push(inserted.id);
  }

  return enqueuedRunIds;
}

/**
 * Worker execution entrypoint for `CRM_AUTOMATION_EXECUTE`. Reloads the rule,
 * contact, consent flags, and template status fresh inside the worker so stale
 * rules (paused after enqueue), revoked consent, or revoked/paused templates
 * fail closed without making any Meta API call.
 */
export async function executeCrmAutomationRun(
  organizationId: string,
  automationRunId: string,
): Promise<HandlerOutcome> {
  const outcome = await db.transaction(async (tx): Promise<HandlerOutcome> => {
    const [run] = await tx
      .select()
      .from(crmAutomationRun)
      .where(and(eq(crmAutomationRun.id, automationRunId), eq(crmAutomationRun.organizationId, organizationId)))
      .for("update")
      .limit(1);

    if (!run) {
      return {
        outcome: "NON_RETRYABLE",
        error: { code: "RUN_NOT_FOUND", message: "Automation run not found for organization" },
      };
    }

    if (run.status !== "QUEUED") {
      return { outcome: "SUCCEEDED" };
    }

    const [rule] = await tx
      .select()
      .from(crmAutomationRule)
      .where(and(eq(crmAutomationRule.id, run.ruleId), eq(crmAutomationRule.organizationId, organizationId)))
      .limit(1);

    const now = new Date();
    if (!rule || rule.status !== "ACTIVE") {
      await tx
        .update(crmAutomationRun)
        .set({ status: "SKIPPED", skipReason: "RULE_NOT_ACTIVE", processedAt: now, updatedAt: now })
        .where(eq(crmAutomationRun.id, run.id));
      return { outcome: "SUCCEEDED" };
    }

    const [contact] = await tx
      .select()
      .from(crmContact)
      .where(and(eq(crmContact.id, run.contactId), eq(crmContact.organizationId, organizationId)))
      .limit(1);

    if (!contact || contact.status !== "ACTIVE") {
      await tx
        .update(crmAutomationRun)
        .set({ status: "SKIPPED", skipReason: "CONTACT_INACTIVE", processedAt: now, updatedAt: now })
        .where(eq(crmAutomationRun.id, run.id));
      return { outcome: "SUCCEEDED" };
    }

    if (rule.actionType === "ATTACH_TAG") {
      if (!rule.targetTagId) {
        await tx
          .update(crmAutomationRun)
          .set({
            status: "FAILED",
            lastErrorCode: "MISSING_TARGET_TAG",
            lastErrorMessage: "Automation rule target tag is missing",
            processedAt: now,
            updatedAt: now,
          })
          .where(eq(crmAutomationRun.id, run.id));
        return { outcome: "SUCCEEDED" };
      }

      const [tag] = await tx
        .select({ id: crmTag.id })
        .from(crmTag)
        .where(and(eq(crmTag.id, rule.targetTagId), eq(crmTag.organizationId, organizationId)))
        .limit(1);
      if (!tag) {
        await tx
          .update(crmAutomationRun)
          .set({
            status: "FAILED",
            lastErrorCode: "TARGET_TAG_NOT_FOUND",
            lastErrorMessage: "Target tag no longer exists in organization",
            processedAt: now,
            updatedAt: now,
          })
          .where(eq(crmAutomationRun.id, run.id));
        return { outcome: "SUCCEEDED" };
      }

      // Attach tag directly WITHOUT calling enqueueMatchingCrmAutomations -> strict loop prevention.
      await tx
        .insert(crmContactTag)
        .values({ contactId: contact.id, tagId: tag.id })
        .onConflictDoNothing();
      await tx.insert(crmContactActivity).values({
        contactId: contact.id,
        actorUserId: null,
        type: "TAG_ATTACHED",
        metadata: { tagId: tag.id, originAutomationRunId: run.id },
      });
      await tx
        .update(crmAutomationRun)
        .set({ status: "SUCCEEDED", processedAt: now, updatedAt: now })
        .where(eq(crmAutomationRun.id, run.id));
      return { outcome: "SUCCEEDED" };
    }

    // Action: SEND_WHATSAPP_TEMPLATE
    if (!isContactWhatsAppConsentEligible(contact)) {
      await tx
        .update(crmAutomationRun)
        .set({
          status: "SKIPPED",
          skipReason: contact.whatsappSuppressed || contact.whatsappOptOutAt ? "CONTACT_SUPPRESSED_OR_OPTED_OUT" : "CONSENT_REQUIRED",
          processedAt: now,
          updatedAt: now,
        })
        .where(eq(crmAutomationRun.id, run.id));
      return { outcome: "SUCCEEDED" };
    }

    const normalizedPhone = normalizeWhatsAppPhone(contact.phone);
    if (!normalizedPhone) {
      await tx
        .update(crmAutomationRun)
        .set({ status: "SKIPPED", skipReason: "NO_PHONE", processedAt: now, updatedAt: now })
        .where(eq(crmAutomationRun.id, run.id));
      return { outcome: "SUCCEEDED" };
    }

    const [account] = await tx
      .select()
      .from(whatsappAccount)
      .where(eq(whatsappAccount.organizationId, organizationId))
      .limit(1);
    if (!account || account.provider !== "meta" || account.status !== "ACTIVE") {
      await tx
        .update(crmAutomationRun)
        .set({ status: "SKIPPED", skipReason: "NO_ACCOUNT", processedAt: now, updatedAt: now })
        .where(eq(crmAutomationRun.id, run.id));
      return { outcome: "SUCCEEDED" };
    }

    const [template] = rule.templateId
      ? await tx
          .select()
          .from(whatsappTemplate)
          .where(and(eq(whatsappTemplate.id, rule.templateId), eq(whatsappTemplate.organizationId, organizationId)))
          .limit(1)
      : [];

    if (!template || template.status !== "APPROVED" || template.language !== rule.templateLanguage) {
      await tx
        .update(crmAutomationRun)
        .set({
          status: "FAILED",
          lastErrorCode: "TEMPLATE_NOT_APPROVED",
          lastErrorMessage: "WhatsApp template is missing or not APPROVED",
          processedAt: now,
          updatedAt: now,
        })
        .where(eq(crmAutomationRun.id, run.id));
      return { outcome: "SUCCEEDED" };
    }

    const bodyParameters = resolveContactTemplateParameters(
      rule.parameterMode as CrmTemplateParameterMode,
      template.parameterCount,
      contact,
    );
    if (!bodyParameters) {
      await tx
        .update(crmAutomationRun)
        .set({
          status: "FAILED",
          lastErrorCode: "INVALID_PARAMETERS",
          lastErrorMessage: "Contact fields cannot satisfy template parameter count",
          processedAt: now,
          updatedAt: now,
        })
        .where(eq(crmAutomationRun.id, run.id));
      return { outcome: "SUCCEEDED" };
    }

    const localRequestId = `crm-auto:${run.id}`;
    const [existingMessage] = await tx
      .select({ id: whatsappMessage.id })
      .from(whatsappMessage)
      .where(and(eq(whatsappMessage.organizationId, organizationId), eq(whatsappMessage.localRequestId, localRequestId)))
      .limit(1);

    let messageId = existingMessage?.id;
    if (!messageId) {
      const [created] = await tx
        .insert(whatsappMessage)
        .values({
          id: crypto.randomUUID(),
          organizationId,
          accountId: account.id,
          contactId: contact.id,
          direction: "OUTBOUND",
          messageType: "TEMPLATE",
          status: "QUEUED",
          localRequestId,
          toPhone: normalizedPhone,
          templateName: template.name,
          templateLanguage: template.language,
          bodyParameters,
          bodyParametersEncrypted: null,
          createdByUserId: null,
        })
        .returning({ id: whatsappMessage.id });
      messageId = created.id;
    }

    await tx
      .update(crmAutomationRun)
      .set({ whatsappMessageId: messageId, updatedAt: now })
      .where(eq(crmAutomationRun.id, run.id));

    await enqueueOutboxEvent(tx, {
      organizationId,
      aggregateType: "whatsappMessage",
      aggregateId: messageId,
      eventType: "WHATSAPP_TEMPLATE_SEND",
      payload: { messageId },
      idempotencyKey: `whatsapp-message:${messageId}`,
    });

    return { outcome: "SUCCEEDED" };
  });

  return outcome;
}

/**
 * Keeps automation_run synchronized when downstream WHATSAPP_TEMPLATE_SEND completes or fails.
 */
export async function syncAutomationRunStatusForMessage(
  tx: DbClient,
  organizationId: string,
  whatsappMessageId: string,
  next: { kind: "SENT" } | { kind: "FAILED"; code?: string | null; message?: string | null },
): Promise<void> {
  const now = new Date();
  if (next.kind === "SENT") {
    await tx
      .update(crmAutomationRun)
      .set({ status: "SUCCEEDED", processedAt: now, updatedAt: now })
      .where(
        and(
          eq(crmAutomationRun.organizationId, organizationId),
          eq(crmAutomationRun.whatsappMessageId, whatsappMessageId),
          inArray(crmAutomationRun.status, ["QUEUED"]),
        ),
      );
    return;
  }

  if (isWhatsAppPreDispatchSkipCode(next.code)) {
    const code = next.code!.slice(0, 64);
    await tx
      .update(crmAutomationRun)
      .set({
        status: "SKIPPED",
        skipReason: code,
        lastErrorCode: code,
        lastErrorMessage: next.message ? next.message.slice(0, 500) : "Skipped before dispatch",
        processedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(crmAutomationRun.organizationId, organizationId),
          eq(crmAutomationRun.whatsappMessageId, whatsappMessageId),
          inArray(crmAutomationRun.status, ["QUEUED"]),
        ),
      );
    return;
  }

  await tx
    .update(crmAutomationRun)
    .set({
      status: "FAILED",
      lastErrorCode: next.code ? next.code.slice(0, 64) : "SEND_FAILED",
      lastErrorMessage: next.message ? next.message.slice(0, 500) : "Template dispatch failed",
      processedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(crmAutomationRun.organizationId, organizationId),
        eq(crmAutomationRun.whatsappMessageId, whatsappMessageId),
        inArray(crmAutomationRun.status, ["QUEUED"]),
      ),
    );
}

/**
 * Records terminal worker failure directly on a QUEUED `crm_automation_run`
 * if `CRM_AUTOMATION_EXECUTE` exhausts retries or encounters a non-retryable error.
 */
export async function markAutomationRunTerminalFailure(
  organizationId: string,
  automationRunId: string,
  code: string,
  message: string,
): Promise<void> {
  const now = new Date();
  await db
    .update(crmAutomationRun)
    .set({
      status: "FAILED",
      lastErrorCode: code.slice(0, 64),
      lastErrorMessage: message.slice(0, 500),
      processedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(crmAutomationRun.id, automationRunId),
        eq(crmAutomationRun.organizationId, organizationId),
        inArray(crmAutomationRun.status, ["QUEUED"]),
      ),
    );
}
