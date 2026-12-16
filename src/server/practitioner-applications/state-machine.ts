import {
  APPLICATION_REAPPLY_COOLDOWN_DAYS,
  OPEN_APPLICATION_STATUSES,
  type AllowedDocumentMime,
  type ApplicationPath,
  type ApplicationStatus,
  type DocumentsStepStatus,
  type ExamStepStatus,
  type InterviewStepStatus,
  type PractitionerApprovalStatus,
  type RenewalReminderStep,
} from "./constants";

const MS_PER_DAY = 86_400_000;

/**
 * Authoritative state transition table for practitioner applications.
 * Terminal states (APPROVED, REJECTED, WITHDRAWN) have no outgoing transitions.
 */
export const ALLOWED_APPLICATION_TRANSITIONS: Record<ApplicationStatus, readonly ApplicationStatus[]> = {
  DRAFT: ["SUBMITTED", "WITHDRAWN"],
  SUBMITTED: ["DOCUMENTS_REVIEW", "WITHDRAWN"],
  DOCUMENTS_REVIEW: ["EXAM", "REJECTED", "WITHDRAWN"],
  EXAM: ["INTERVIEW", "REJECTED", "WITHDRAWN"],
  INTERVIEW: ["DECISION", "REJECTED", "WITHDRAWN"],
  DECISION: ["APPROVED", "REJECTED", "WITHDRAWN"],
  APPROVED: [],
  REJECTED: [],
  WITHDRAWN: [],
};

export function isOpenApplicationStatus(status: ApplicationStatus): boolean {
  return OPEN_APPLICATION_STATUSES.includes(status);
}

export function canTransitionApplicationStatus(from: ApplicationStatus, to: ApplicationStatus): boolean {
  return ALLOWED_APPLICATION_TRANSITIONS[from].includes(to);
}

export type SubmissionEligibilityResult =
  | { ok: true }
  | { ok: false; reason: "REAPPLY_COOLDOWN" | "TRACK_NOT_COMPLETED" | "DIPLOMA_DOCUMENT_REQUIRED"; reapplyEligibleAt?: Date };

export function evaluateApplicationSubmissionEligibility(input: {
  path: ApplicationPath;
  trackEligible: boolean;
  hasDiplomaDocument: boolean;
  latestRejectedReapplyAt?: Date | null;
  now?: Date;
}): SubmissionEligibilityResult {
  const now = input.now ?? new Date();
  if (input.latestRejectedReapplyAt && input.latestRejectedReapplyAt.getTime() > now.getTime()) {
    return {
      ok: false,
      reason: "REAPPLY_COOLDOWN",
      reapplyEligibleAt: input.latestRejectedReapplyAt,
    };
  }
  if (input.path === "TRACK") {
    if (!input.trackEligible) {
      return { ok: false, reason: "TRACK_NOT_COMPLETED" };
    }
    return { ok: true };
  }
  if (!input.hasDiplomaDocument) {
    return { ok: false, reason: "DIPLOMA_DOCUMENT_REQUIRED" };
  }
  return { ok: true };
}

export type StepAdvancePreconditionResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "INVALID_TRANSITION"
        | "DOCUMENTS_NOT_ACCEPTED"
        | "DIPLOMA_NOT_ACCEPTED"
        | "UNRESOLVED_DOCUMENTS"
        | "EXAM_NOT_PASSED"
        | "INTERVIEW_NOT_PASSED";
    };

export function evaluateStepAdvancePreconditions(input: {
  from: ApplicationStatus;
  to: ApplicationStatus;
  path: ApplicationPath;
  documentsStatus: DocumentsStepStatus;
  acceptedDocumentsCount: number;
  hasAcceptedDiploma: boolean;
  hasPendingOrRejectedActiveDocs: boolean;
  examStatus: ExamStepStatus;
  interviewStatus: InterviewStepStatus;
}): StepAdvancePreconditionResult {
  if (!canTransitionApplicationStatus(input.from, input.to)) {
    return { ok: false, reason: "INVALID_TRANSITION" };
  }

  if (input.to === "EXAM") {
    if (input.hasPendingOrRejectedActiveDocs) {
      return { ok: false, reason: "UNRESOLVED_DOCUMENTS" };
    }
    if (input.acceptedDocumentsCount <= 0 || input.documentsStatus !== "ACCEPTED") {
      return { ok: false, reason: "DOCUMENTS_NOT_ACCEPTED" };
    }
    if (input.path === "EQUIVALENCE" && !input.hasAcceptedDiploma) {
      return { ok: false, reason: "DIPLOMA_NOT_ACCEPTED" };
    }
  }

  if (input.to === "INTERVIEW") {
    if (input.examStatus !== "PASSED") {
      return { ok: false, reason: "EXAM_NOT_PASSED" };
    }
  }

  if (input.to === "DECISION" || input.to === "APPROVED") {
    if (input.interviewStatus !== "PASSED") {
      return { ok: false, reason: "INTERVIEW_NOT_PASSED" };
    }
  }

  return { ok: true };
}

/**
 * Server-side MIME sniffer checking magic bytes only (never trusts file extensions or browser Content-Type).
 */
export function sniffApplicationDocumentMime(bytes: Uint8Array): AllowedDocumentMime | null {
  if (bytes.length < 4) return null;

  // PDF: "%PDF-" (25 50 44 46 2D)
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return "application/pdf";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  return null;
}

export function addDaysUtc(date: Date, days: number): Date {
  return new Date(date.getTime() + days * MS_PER_DAY);
}

export function addOneYearUtc(date: Date): Date {
  const next = new Date(date.getTime());
  const originalMonth = next.getUTCMonth();
  next.setUTCFullYear(next.getUTCFullYear() + 1);
  // Handle Feb 29 -> Feb 28 cleanly
  if (next.getUTCMonth() !== originalMonth) {
    next.setUTCDate(0);
  }
  return next;
}

export function computeReapplyEligibleAt(decidedAt: Date): Date {
  return addDaysUtc(decidedAt, APPLICATION_REAPPLY_COOLDOWN_DAYS);
}

export type RenewalEvaluation = {
  nextStatus: PractitionerApprovalStatus;
  daysUntilDue: number;
  isDueWithin30Days: boolean;
  isDueOrPast: boolean;
  isB3Expired: boolean;
  stepsToSend: RenewalReminderStep[];
};

/**
 * Pure renewal & reminder evaluation for one practitioner approval.
 * Suspended approvals are never touched automatically.
 * Expired renewal or expired B3 moves status to RENEWAL_DUE (never SUSPENDED).
 */
export function evaluateRenewalCycle(input: {
  now: Date;
  renewalDueAt: Date;
  b3ExpiresAt?: Date | null;
  currentStatus: PractitionerApprovalStatus;
  sentSteps: ReadonlySet<RenewalReminderStep>;
}): RenewalEvaluation {
  const diffMs = input.renewalDueAt.getTime() - input.now.getTime();
  const daysUntilDue = Math.ceil(diffMs / MS_PER_DAY);
  const isDueWithin30Days = daysUntilDue <= 30;
  const isDueOrPast = diffMs <= 0;
  const isB3Expired = Boolean(input.b3ExpiresAt && input.b3ExpiresAt.getTime() <= input.now.getTime());

  if (input.currentStatus === "SUSPENDED") {
    return {
      nextStatus: "SUSPENDED",
      daysUntilDue,
      isDueWithin30Days,
      isDueOrPast,
      isB3Expired,
      stepsToSend: [],
    };
  }

  const nextStatus: PractitionerApprovalStatus =
    isDueOrPast || isB3Expired ? "RENEWAL_DUE" : "ACTIVE";

  const stepsToSend: RenewalReminderStep[] = [];

  if (daysUntilDue <= 0) {
    if (!input.sentSteps.has("DAYS_0")) {
      stepsToSend.push("DAYS_0");
    }
  } else if (daysUntilDue <= 7) {
    if (!input.sentSteps.has("DAYS_7")) {
      stepsToSend.push("DAYS_7");
    }
  } else if (daysUntilDue <= 30) {
    if (!input.sentSteps.has("DAYS_30")) {
      stepsToSend.push("DAYS_30");
    }
  }

  if (isB3Expired && !input.sentSteps.has("B3_EXPIRED")) {
    stepsToSend.push("B3_EXPIRED");
  }

  return {
    nextStatus,
    daysUntilDue,
    isDueWithin30Days,
    isDueOrPast,
    isB3Expired,
    stepsToSend,
  };
}
