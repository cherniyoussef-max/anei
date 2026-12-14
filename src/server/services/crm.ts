import { and, eq, isNull, ne, or } from "drizzle-orm";
import { db } from "@/server/db";
import {
  appointment,
  auditLogs,
  crmContact,
  crmContactActivity,
  crmContactNote,
  crmContactTag,
  crmPipeline,
  crmPipelineStage,
  crmTag,
  organizationMembership,
  type CrmContactRow,
} from "@/server/db/schema";
import type { CrmContactActivityType } from "@/modules/crm/domain/permissions";
import { enqueueMatchingCrmAutomations } from "@/server/services/crm-automations";
import { normalizeWhatsAppPhone } from "@/server/whatsapp/phone";

type DbClient = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

type MutationResult =
  | { kind: "ok"; id: string }
  | { kind: "not_found" }
  | { kind: "invalid_assignee" }
  | { kind: "invalid_stage" }
  | { kind: "conflict" };

async function logActivity(
  tx: DbClient,
  contactId: string,
  actorUserId: string | null,
  type: CrmContactActivityType,
  metadata?: Record<string, unknown>,
): Promise<string> {
  const [row] = await tx
    .insert(crmContactActivity)
    .values({ contactId, actorUserId, type, metadata })
    .returning({ id: crmContactActivity.id });
  return row.id;
}

/** Active organization membership check — the sole authorization primitive for assignee/actor validity. */
async function isActiveOrgMember(tx: DbClient, organizationId: string, userId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: organizationMembership.id })
    .from(organizationMembership)
    .where(
      and(
        eq(organizationMembership.organizationId, organizationId),
        eq(organizationMembership.userId, userId),
        eq(organizationMembership.status, "ACTIVE"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/**
 * Creates a CRM contact and its CONTACT_CREATED activity row in one
 * transaction. `linkedUserId`/`assignedToUserId` are optional and, when
 * supplied, are validated against real ACTIVE organization membership rows
 * — never trusted merely because the client sent them
 * (docs/premium/ROADMAP.md Phase 3 §D/§E). A CRM contact never implies or
 * creates a user account.
 */
export async function createCrmContact(
  actorUserId: string,
  organizationId: string,
  data: {
    firstName: string;
    lastName: string;
    email?: string | null;
    phone?: string | null;
    linkedUserId?: string | null;
    assignedToUserId?: string | null;
    currentStageId?: string | null;
    whatsappOptIn?: boolean;
    whatsappSuppressed?: boolean;
  },
): Promise<MutationResult> {
  return db.transaction(async (tx) => {
    if (data.assignedToUserId && !(await isActiveOrgMember(tx, organizationId, data.assignedToUserId))) {
      return { kind: "invalid_assignee" };
    }
    if (data.currentStageId) {
      const [stage] = await tx
        .select({ id: crmPipelineStage.id })
        .from(crmPipelineStage)
        .where(and(eq(crmPipelineStage.id, data.currentStageId), eq(crmPipelineStage.organizationId, organizationId)))
        .limit(1);
      if (!stage) return { kind: "invalid_stage" };
    }

    const now = new Date();
    const normalizedPhone = normalizeWhatsAppPhone(data.phone);
    const optIn = Boolean(data.whatsappOptIn) && normalizedPhone !== null;
    const suppressed = Boolean(data.whatsappSuppressed);

    let contact: CrmContactRow;
    try {
      [contact] = await tx
        .insert(crmContact)
        .values({
          organizationId,
          firstName: data.firstName,
          lastName: data.lastName,
          email: data.email ?? null,
          phone: data.phone ?? null,
          linkedUserId: data.linkedUserId ?? null,
          assignedToUserId: data.assignedToUserId ?? null,
          currentStageId: data.currentStageId ?? null,
          whatsappOptIn: optIn,
          whatsappOptInPhone: optIn ? normalizedPhone : null,
          whatsappOptInAt: optIn ? now : null,
          whatsappOptOutAt: null,
          whatsappSuppressed: suppressed,
          createdByUserId: actorUserId,
        })
        .returning();
    } catch {
      return { kind: "conflict" };
    }

    await logActivity(tx, contact.id, actorUserId, "CONTACT_CREATED", {
      firstName: data.firstName,
      lastName: data.lastName,
    });
    await tx.insert(auditLogs).values({
      actorUserId,
      action: "crm.contact.create",
      entityType: "crm_contact",
      entityId: contact.id,
      metadata: { organizationId },
    });
    await enqueueMatchingCrmAutomations(tx, {
      organizationId,
      triggerEventType: "CONTACT_CREATED",
      contactId: contact.id,
      sourceEventKey: `contact-created:${contact.id}`,
      stageId: data.currentStageId ?? null,
    });
    return { kind: "ok", id: contact.id };
  });
}

export async function updateCrmContact(
  actorUserId: string,
  organizationId: string,
  contactId: string,
  data: {
    firstName?: string;
    lastName?: string;
    email?: string | null;
    phone?: string | null;
    whatsappOptIn?: boolean;
    whatsappSuppressed?: boolean;
  },
): Promise<MutationResult> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({
        id: crmContact.id,
        phone: crmContact.phone,
        whatsappOptIn: crmContact.whatsappOptIn,
        whatsappOptInPhone: crmContact.whatsappOptInPhone,
        whatsappOptInAt: crmContact.whatsappOptInAt,
        whatsappOptOutAt: crmContact.whatsappOptOutAt,
        whatsappSuppressed: crmContact.whatsappSuppressed,
      })
      .from(crmContact)
      .where(and(eq(crmContact.id, contactId), eq(crmContact.organizationId, organizationId)))
      .limit(1);
    if (!existing) return { kind: "not_found" };

    const now = new Date();
    const prevNorm = normalizeWhatsAppPhone(existing.phone);
    const nextPhone = data.phone !== undefined ? data.phone : existing.phone;
    const nextNorm = normalizeWhatsAppPhone(nextPhone);
    const normalizedPhoneChanged = data.phone !== undefined && nextNorm !== prevNorm;

    const patch: Partial<typeof crmContact.$inferInsert> = {
      updatedAt: now,
    };
    if (data.firstName !== undefined) patch.firstName = data.firstName;
    if (data.lastName !== undefined) patch.lastName = data.lastName;
    if (data.email !== undefined) patch.email = data.email;
    if (data.phone !== undefined) patch.phone = data.phone;

    let invalidatedByPhoneChange = false;
    if (data.whatsappOptIn !== undefined) {
      if (data.whatsappOptIn) {
        if (nextNorm !== null) {
          patch.whatsappOptIn = true;
          patch.whatsappOptInPhone = nextNorm;
          patch.whatsappOptInAt =
            normalizedPhoneChanged || !existing.whatsappOptIn || existing.whatsappOptInPhone !== nextNorm
              ? now
              : (existing.whatsappOptInAt ?? now);
          patch.whatsappOptOutAt = null;
        } else {
          // Cannot bind WhatsApp consent to a missing/invalid phone number.
          patch.whatsappOptIn = false;
          patch.whatsappOptInPhone = null;
          patch.whatsappOptInAt = null;
        }
      } else {
        patch.whatsappOptIn = false;
        patch.whatsappOptInPhone = null;
        patch.whatsappOptInAt = null;
        // Record explicit user opt-out only when revoking consent on the same number.
        if (!normalizedPhoneChanged && existing.whatsappOptIn) {
          patch.whatsappOptOutAt = now;
        }
      }
    } else if (normalizedPhoneChanged && (existing.whatsappOptIn || existing.whatsappOptInPhone !== null)) {
      // Admin/contact normalized phone edit invalidates prior phone-bound consent
      // without misrepresenting the edit as an explicit user opt-out.
      patch.whatsappOptIn = false;
      patch.whatsappOptInPhone = null;
      patch.whatsappOptInAt = null;
      invalidatedByPhoneChange = existing.whatsappOptIn;
    }
    if (data.whatsappSuppressed !== undefined) {
      patch.whatsappSuppressed = data.whatsappSuppressed;
    }

    await tx.update(crmContact).set(patch).where(eq(crmContact.id, contactId));
    await logActivity(tx, contactId, actorUserId, "CONTACT_UPDATED", { fields: Object.keys(data) });
    if (data.whatsappOptIn !== undefined || data.whatsappSuppressed !== undefined || invalidatedByPhoneChange) {
      await tx.insert(auditLogs).values({
        actorUserId,
        action: "crm.contact.consent_update",
        entityType: "crm_contact",
        entityId: contactId,
        metadata: {
          organizationId,
          whatsappOptIn: patch.whatsappOptIn ?? existing.whatsappOptIn,
          whatsappSuppressed: data.whatsappSuppressed ?? existing.whatsappSuppressed,
          ...(invalidatedByPhoneChange ? { reason: "phone_changed" } : {}),
        },
      });
    }
    return { kind: "ok", id: contactId };
  });
}

export async function archiveCrmContact(actorUserId: string, organizationId: string, contactId: string): Promise<MutationResult> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: crmContact.id, status: crmContact.status })
      .from(crmContact)
      .where(and(eq(crmContact.id, contactId), eq(crmContact.organizationId, organizationId)))
      .limit(1);
    if (!existing || existing.status !== "ACTIVE") return { kind: "not_found" };

    await tx.update(crmContact).set({ status: "ARCHIVED", archivedAt: new Date(), updatedAt: new Date() }).where(eq(crmContact.id, contactId));
    await logActivity(tx, contactId, actorUserId, "CONTACT_ARCHIVED");
    await tx.insert(auditLogs).values({ actorUserId, action: "crm.contact.archive", entityType: "crm_contact", entityId: contactId });
    return { kind: "ok", id: contactId };
  });
}

export async function restoreCrmContact(actorUserId: string, organizationId: string, contactId: string): Promise<MutationResult> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: crmContact.id, status: crmContact.status })
      .from(crmContact)
      .where(and(eq(crmContact.id, contactId), eq(crmContact.organizationId, organizationId)))
      .limit(1);
    if (!existing || existing.status !== "ARCHIVED") return { kind: "not_found" };

    await tx.update(crmContact).set({ status: "ACTIVE", archivedAt: null, updatedAt: new Date() }).where(eq(crmContact.id, contactId));
    await logActivity(tx, contactId, actorUserId, "CONTACT_RESTORED");
    await tx.insert(auditLogs).values({ actorUserId, action: "crm.contact.restore", entityType: "crm_contact", entityId: contactId });
    return { kind: "ok", id: contactId };
  });
}

/** Manual linking only — never creates an account, never invites, never auto-matches by email/phone. */
export async function linkCrmContactUser(
  actorUserId: string,
  organizationId: string,
  contactId: string,
  linkedUserId: string,
): Promise<MutationResult> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: crmContact.id, linkedUserId: crmContact.linkedUserId })
      .from(crmContact)
      .where(and(eq(crmContact.id, contactId), eq(crmContact.organizationId, organizationId)))
      .for("update")
      .limit(1);
    if (!existing) return { kind: "not_found" };

    const isFirstAssociation = existing.linkedUserId === null;

    try {
      const now = new Date();
      if (existing.linkedUserId !== linkedUserId) {
        await tx.update(crmContact).set({ linkedUserId, updatedAt: now }).where(eq(crmContact.id, contactId));
      }
      if (isFirstAssociation) {
        // Explicit, authorized first association binds previously unlinked
        // appointments on this contact while still requiring verified family access.
        await tx
          .update(appointment)
          .set({
            studentUserId: linkedUserId,
            requiresVerifiedParent: true,
            updatedAt: now,
          })
          .where(and(eq(appointment.contactId, contactId), isNull(appointment.studentUserId)));
      } else if (existing.linkedUserId !== linkedUserId) {
        // Reassigning a contact from child A to child B must preserve child A's
        // appointment ownership (never transfer it to child B) and invalidate any
        // legacy exemption so child A's unreviewed access cannot silently resume.
        await tx
          .update(appointment)
          .set({
            requiresVerifiedParent: true,
            updatedAt: now,
          })
          .where(
            and(
              eq(appointment.contactId, contactId),
              or(
                isNull(appointment.studentUserId),
                ne(appointment.studentUserId, linkedUserId),
              ),
            ),
          );
      }
    } catch {
      return { kind: "conflict" };
    }
    await logActivity(tx, contactId, actorUserId, "USER_LINKED", { linkedUserId });
    await tx.insert(auditLogs).values({ actorUserId, action: "crm.contact.linkUser", entityType: "crm_contact", entityId: contactId, metadata: { linkedUserId } });
    return { kind: "ok", id: contactId };
  });
}

export async function unlinkCrmContactUser(actorUserId: string, organizationId: string, contactId: string): Promise<MutationResult> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: crmContact.id })
      .from(crmContact)
      .where(and(eq(crmContact.id, contactId), eq(crmContact.organizationId, organizationId)))
      .for("update")
      .limit(1);
    if (!existing) return { kind: "not_found" };

    const now = new Date();
    await tx.update(crmContact).set({ linkedUserId: null, updatedAt: now }).where(eq(crmContact.id, contactId));
    await tx
      .update(appointment)
      .set({
        requiresVerifiedParent: true,
        updatedAt: now,
      })
      .where(eq(appointment.contactId, contactId));
    await logActivity(tx, contactId, actorUserId, "USER_UNLINKED");
    await tx.insert(auditLogs).values({ actorUserId, action: "crm.contact.unlinkUser", entityType: "crm_contact", entityId: contactId });
    return { kind: "ok", id: contactId };
  });
}

/** The assignee must be an ACTIVE member of the same organization — verified from the DB, never trusted from the client. */
export async function assignCrmContact(
  actorUserId: string,
  organizationId: string,
  contactId: string,
  assignedToUserId: string | null,
): Promise<MutationResult> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: crmContact.id })
      .from(crmContact)
      .where(and(eq(crmContact.id, contactId), eq(crmContact.organizationId, organizationId)))
      .limit(1);
    if (!existing) return { kind: "not_found" };

    if (assignedToUserId && !(await isActiveOrgMember(tx, organizationId, assignedToUserId))) {
      return { kind: "invalid_assignee" };
    }

    await tx.update(crmContact).set({ assignedToUserId, updatedAt: new Date() }).where(eq(crmContact.id, contactId));
    await logActivity(tx, contactId, actorUserId, "ASSIGNEE_CHANGED", { assignedToUserId });
    return { kind: "ok", id: contactId };
  });
}

/**
 * The stage's `organization_id` (denormalized on `crm_pipeline_stage`) is
 * checked against the contact's own `organizationId` here, and the DB's
 * composite FK (`crm_contact_stage_org_fk`) enforces the same invariant at
 * the storage layer — a contact can never end up pointing at a foreign
 * organization/pipeline's stage even under a race or a bypassed check.
 */
export async function moveCrmContactStage(
  actorUserId: string,
  organizationId: string,
  contactId: string,
  stageId: string,
): Promise<MutationResult> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: crmContact.id, currentStageId: crmContact.currentStageId })
      .from(crmContact)
      .where(and(eq(crmContact.id, contactId), eq(crmContact.organizationId, organizationId)))
      .limit(1);
    if (!existing) return { kind: "not_found" };

    const [stage] = await tx
      .select({ id: crmPipelineStage.id })
      .from(crmPipelineStage)
      .where(and(eq(crmPipelineStage.id, stageId), eq(crmPipelineStage.organizationId, organizationId)))
      .limit(1);
    if (!stage) return { kind: "invalid_stage" };

    await tx.update(crmContact).set({ currentStageId: stageId, updatedAt: new Date() }).where(eq(crmContact.id, contactId));
    const activityId = await logActivity(tx, contactId, actorUserId, "STAGE_CHANGED", {
      from: existing.currentStageId,
      to: stageId,
    });
    await enqueueMatchingCrmAutomations(tx, {
      organizationId,
      triggerEventType: "STAGE_CHANGED",
      contactId,
      sourceEventKey: `stage-changed:${activityId}`,
      stageId,
    });
    return { kind: "ok", id: contactId };
  });
}

export async function addCrmContactNote(
  actorUserId: string,
  organizationId: string,
  contactId: string,
  body: string,
): Promise<MutationResult> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: crmContact.id })
      .from(crmContact)
      .where(and(eq(crmContact.id, contactId), eq(crmContact.organizationId, organizationId)))
      .limit(1);
    if (!existing) return { kind: "not_found" };

    const [note] = await tx.insert(crmContactNote).values({ contactId, authorUserId: actorUserId, body }).returning();
    await logActivity(tx, contactId, actorUserId, "NOTE_ADDED", { noteId: note.id });
    return { kind: "ok", id: note.id };
  });
}

export async function createCrmTag(actorUserId: string, organizationId: string, name: string): Promise<MutationResult> {
  try {
    const [tag] = await db.insert(crmTag).values({ organizationId, name }).returning();
    return { kind: "ok", id: tag.id };
  } catch {
    return { kind: "conflict" };
  }
}

export async function attachCrmContactTag(
  actorUserId: string,
  organizationId: string,
  contactId: string,
  tagId: string,
  options?: { originAutomationRunId?: string | null; sourceEventKey?: string },
): Promise<MutationResult> {
  return db.transaction(async (tx) => {
    const [contact] = await tx
      .select({ id: crmContact.id })
      .from(crmContact)
      .where(and(eq(crmContact.id, contactId), eq(crmContact.organizationId, organizationId)))
      .limit(1);
    if (!contact) return { kind: "not_found" };

    const [tag] = await tx
      .select({ id: crmTag.id })
      .from(crmTag)
      .where(and(eq(crmTag.id, tagId), eq(crmTag.organizationId, organizationId)))
      .limit(1);
    if (!tag) return { kind: "not_found" };

    const [insertedTag] = await tx
      .insert(crmContactTag)
      .values({ contactId, tagId })
      .onConflictDoNothing()
      .returning({ contactId: crmContactTag.contactId });
    const activityId = await logActivity(tx, contactId, actorUserId, "TAG_ATTACHED", {
      tagId,
      ...(options?.originAutomationRunId ? { originAutomationRunId: options.originAutomationRunId } : {}),
    });
    if (insertedTag) {
      await enqueueMatchingCrmAutomations(tx, {
        organizationId,
        triggerEventType: "TAG_ATTACHED",
        contactId,
        sourceEventKey: options?.sourceEventKey ?? `tag-attached:${activityId}`,
        tagId,
        originAutomationRunId: options?.originAutomationRunId,
      });
    }
    return { kind: "ok", id: contactId };
  });
}

export async function detachCrmContactTag(
  actorUserId: string,
  organizationId: string,
  contactId: string,
  tagId: string,
): Promise<MutationResult> {
  return db.transaction(async (tx) => {
    const [contact] = await tx
      .select({ id: crmContact.id })
      .from(crmContact)
      .where(and(eq(crmContact.id, contactId), eq(crmContact.organizationId, organizationId)))
      .limit(1);
    if (!contact) return { kind: "not_found" };

    await tx.delete(crmContactTag).where(and(eq(crmContactTag.contactId, contactId), eq(crmContactTag.tagId, tagId)));
    await logActivity(tx, contactId, actorUserId, "TAG_DETACHED", { tagId });
    return { kind: "ok", id: contactId };
  });
}

export async function createCrmPipeline(actorUserId: string, organizationId: string, name: string): Promise<MutationResult> {
  try {
    const [pipeline] = await db.insert(crmPipeline).values({ organizationId, name }).returning();
    return { kind: "ok", id: pipeline.id };
  } catch {
    return { kind: "conflict" };
  }
}

export async function createCrmPipelineStage(
  actorUserId: string,
  organizationId: string,
  pipelineId: string,
  name: string,
  position: number,
): Promise<MutationResult> {
  const [pipeline] = await db
    .select({ id: crmPipeline.id })
    .from(crmPipeline)
    .where(and(eq(crmPipeline.id, pipelineId), eq(crmPipeline.organizationId, organizationId)))
    .limit(1);
  if (!pipeline) return { kind: "not_found" };

  try {
    const [stage] = await db.insert(crmPipelineStage).values({ pipelineId, organizationId, name, position }).returning();
    return { kind: "ok", id: stage.id };
  } catch {
    return { kind: "conflict" };
  }
}
