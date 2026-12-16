import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/server/db";
import {
  practitionerApplication,
  practitionerApproval,
  practitionerLevel,
} from "@/server/db/schema";
import { getPractitionerLevelLabel } from "./constants";

/**
 * Phase 2 shared contract, owned by agent 16 (applications).
 * Agent 16 replaces the bodies with the real implementation; the signatures and types stay as they are.
 * Agents 15 and 17 only import from this file.
 */

export type PractitionerTarget = "AVS" | "SPECIALIST";

export type PractitionerPublicStatus = {
  status: "NONE" | "ACTIVE" | "RENEWAL_DUE" | "SUSPENDED";
  target: PractitionerTarget | null;
  level: 1 | 2 | 3 | null;
  levelLabelFr: string | null;
  levelLabelAr: string | null;
  approvedAt: Date | null;
  renewalDueAt: Date | null;
};

export type ApplicationSummary = {
  applicationId: string;
  target: PractitionerTarget;
  path: "TRACK" | "EQUIVALENCE";
  status:
    | "DRAFT"
    | "SUBMITTED"
    | "DOCUMENTS_REVIEW"
    | "EXAM"
    | "INTERVIEW"
    | "DECISION"
    | "APPROVED"
    | "REJECTED"
    | "WITHDRAWN";
  updatedAt: Date;
};

export async function getPractitionerPublicStatus(userId: string): Promise<PractitionerPublicStatus> {
  const approvals = await db
    .select()
    .from(practitionerApproval)
    .where(eq(practitionerApproval.userId, userId))
    .orderBy(desc(practitionerApproval.approvedAt));

  if (approvals.length === 0) {
    return {
      status: "NONE",
      target: null,
      level: null,
      levelLabelFr: null,
      levelLabelAr: null,
      approvedAt: null,
      renewalDueAt: null,
    };
  }

  const priorityOrder: Record<string, number> = { ACTIVE: 0, RENEWAL_DUE: 1, SUSPENDED: 2 };
  const primary = [...approvals].sort(
    (a, b) => (priorityOrder[a.status] ?? 9) - (priorityOrder[b.status] ?? 9),
  )[0];

  const [latestLevel] = await db
    .select({ level: practitionerLevel.level })
    .from(practitionerLevel)
    .where(
      and(
        eq(practitionerLevel.userId, userId),
        eq(practitionerLevel.target, primary.target),
      ),
    )
    .orderBy(desc(practitionerLevel.validFrom), desc(practitionerLevel.createdAt))
    .limit(1);

  const level =
    latestLevel?.level === 1 || latestLevel?.level === 2 || latestLevel?.level === 3
      ? latestLevel.level
      : null;

  return {
    status: primary.status as PractitionerPublicStatus["status"],
    target: primary.target as PractitionerTarget,
    level,
    levelLabelFr: getPractitionerLevelLabel(level, "fr"),
    levelLabelAr: getPractitionerLevelLabel(level, "ar"),
    approvedAt: primary.approvedAt,
    renewalDueAt: primary.renewalDueAt,
  };
}

export async function getApplicationSummary(userId: string): Promise<ApplicationSummary | null> {
  const rows = await db
    .select({
      id: practitionerApplication.id,
      target: practitionerApplication.target,
      path: practitionerApplication.path,
      status: practitionerApplication.status,
      updatedAt: practitionerApplication.updatedAt,
    })
    .from(practitionerApplication)
    .where(eq(practitionerApplication.userId, userId))
    .orderBy(desc(practitionerApplication.updatedAt), desc(practitionerApplication.createdAt))
    .limit(10);

  if (rows.length === 0) return null;

  const openStatuses = new Set(["DRAFT", "SUBMITTED", "DOCUMENTS_REVIEW", "EXAM", "INTERVIEW", "DECISION"]);
  const chosen = rows.find((r) => openStatuses.has(r.status)) ?? rows[0];

  return {
    applicationId: chosen.id,
    target: chosen.target as PractitionerTarget,
    path: chosen.path as "TRACK" | "EQUIVALENCE",
    status: chosen.status as ApplicationSummary["status"],
    updatedAt: chosen.updatedAt,
  };
}
