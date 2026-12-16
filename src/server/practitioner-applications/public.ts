import "server-only";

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
  void userId;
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

export async function getApplicationSummary(userId: string): Promise<ApplicationSummary | null> {
  void userId;
  return null;
}
