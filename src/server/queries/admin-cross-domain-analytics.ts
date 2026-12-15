import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/server/db";
import { logger } from "@/server/security/logger";
import type { ResolvedAnalyticsWindow } from "@/modules/analytics/domain/filters";

export interface AnalyticsQueryScope {
  scope: "global" | "organization";
  organizationId: string | null;
}

type AnalyticsDbExecutor = typeof db.execute;
const defaultDbExecute: AnalyticsDbExecutor = db.execute.bind(db);
let dbExecute: AnalyticsDbExecutor = defaultDbExecute;

/** Test-only seam to simulate PostgreSQL query failures deterministically without patching globals. */
export function setCrossDomainAnalyticsDbForTests(executor: AnalyticsDbExecutor | null) {
  dbExecute = executor ?? defaultDbExecute;
}

function roundPct(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return Math.round((numerator / denominator) * 1000) / 10;
}

function toNum(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function toNullableNum(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export interface FunnelStepRow {
  key:
    | "contacts_created"
    | "appointment_booked"
    | "appointment_completed"
    | "assessment_completed"
    | "admission_accepted"
    | "invitation_consumed"
    | "org_enrolled";
  count: number;
  rateOfCreatedPercent: number | null;
}

export interface PipelineStageSnapshotRow {
  organizationId: string;
  organizationName: string;
  pipelineId: string;
  pipelineName: string;
  stageId: string;
  stageName: string;
  position: number;
  activeContactCount: number;
}

export interface CrossDomainFunnelAnalytics {
  intakeCohort: {
    activeContactsCreated: number;
    archivedContactsCreatedExcluded: number;
    withBookedAppointment: number;
    withCompletedAppointment: number;
    withCompletedAssessment: number;
    withAcceptedAdmission: number;
    withConsumedInvitation: number;
    withOrgEnrollment: number;
    steps: FunnelStepRow[];
  };
  lifecycleInWindow: {
    appointments: {
      totalCreated: number;
      scheduled: number;
      confirmed: number;
      completed: number;
      cancelled: number;
      noShow: number;
      completionRatePercent: number | null;
    };
    assessments: {
      totalCreated: number;
      draft: number;
      completed: number;
      completionRatePercent: number | null;
    };
    admissions: {
      pendingCreated: number;
      decidedTotal: number;
      accepted: number;
      rejected: number;
      acceptanceRatePercent: number | null;
    };
    invitations: {
      totalCreated: number;
      pendingSend: number;
      sent: number;
      sendFailed: number;
      verified: number;
      consumed: number;
      revoked: number;
      expired: number;
      claimRatePercent: number | null;
    };
    stageTransitionsInWindow: {
      eventCount: number;
      distinctContactsMoved: number;
    };
  };
  currentStageSnapshot: {
    isCurrentSnapshot: true;
    activeContactsWithoutStage: number;
    totalStages: number;
    stagePage: number;
    stagePageSize: number;
    stagesTruncated: boolean;
    hasMoreStages: boolean;
    stages: PipelineStageSnapshotRow[];
  };
}

export interface CohortCompletionRow {
  cohortId: string;
  cohortName: string;
  organizationId: string | null;
  organizationName: string | null;
  courseId: string;
  courseTitleFr: string;
  courseTitleAr: string;
  status: string;
  capacity: number | null;
  startsAt: string | null;
  endsAt: string | null;
  activeMembers: number;
  cancelledMembers: number;
  completedMembers: number;
  completionRatePercent: number | null;
  avgProgressPercent: number | null;
  certificatesIssued: number;
  enrollmentsInWindow: number;
  completionsInWindow: number;
}

export interface CrossDomainCohortAnalytics {
  summary: {
    cohortsTotalNonArchived: number;
    cohortsActive: number;
    cohortsDraft: number;
    cohortsClosed: number;
    cohortsArchivedExcluded: number;
    cohortsWithCapacity: number;
    totalCapacity: number;
    activeRosterEnrollments: number;
    cancelledEnrollmentsExcluded: number;
    completedEnrollments: number;
    overallCompletionRatePercent: number | null;
    avgProgressPercent: number | null;
    certificatesIssued: number;
    enrollmentsInWindow: number;
    completionsInWindow: number;
  };
  cohorts: CohortCompletionRow[];
  cohortsTruncated: boolean;
}

export interface UsageDailyPoint {
  date: string;
  contactsCreated: number;
  crmActivities: number;
  cohortEnrollments: number;
  courseCompletions: number;
}

export interface CrossDomainUsageAnalytics {
  organizations: {
    totalInScope: number;
    activeInScope: number;
    suspendedInScope: number;
  };
  memberships: {
    activeMembers: number;
    revokedMembersExcluded: number;
    owners: number;
    managers: number;
    staff: number;
    viewers: number;
    activeContributorsInWindow: number;
    staffAdoptionRatePercent: number | null;
  };
  activityInWindow: {
    crmActivitiesTotal: number;
    stageChanges: number;
    notesAdded: number;
    tagsAttached: number;
    appointmentEventsTotal: number;
    appointmentsCreated: number;
    appointmentsCompleted: number;
    assessmentsCompleted: number;
    admissionsDecided: number;
    whatsappOutboundQueued: number;
    whatsappOutboundSent: number;
    whatsappOutboundDelivered: number;
    whatsappOutboundRead: number;
    whatsappOutboundFailed: number;
    whatsappInboundReceived: number;
    whatsappOutboundSuccessRatePercent: number | null;
    broadcastsCreated: number;
    automationRunsSucceeded: number;
    automationRunsSkipped: number;
    automationRunsFailed: number;
  };
  dailyTrend: UsageDailyPoint[];
}

const MAX_STAGE_SNAPSHOT_ROWS = 50;
const MAX_COHORT_ROWS = 50;

export async function getCrossDomainFunnelAnalytics(
  scope: AnalyticsQueryScope,
  window: ResolvedAnalyticsWindow,
  options?: { stagePage?: number; stagePageSize?: number },
): Promise<CrossDomainFunnelAnalytics> {
  const startParam = sql`${window.startIso}::timestamptz`;
  const endParam = sql`${window.endIso}::timestamptz`;
  const orgId = scope.organizationId;
  const stagePage = Math.max(1, Math.min(10_000, Math.trunc(options?.stagePage ?? 1)));
  const stagePageSize = Math.max(
    1,
    Math.min(MAX_STAGE_SNAPSHOT_ROWS, Math.trunc(options?.stagePageSize ?? MAX_STAGE_SNAPSHOT_ROWS)),
  );
  const stageOffset = (stagePage - 1) * stagePageSize;

  try {
    const [cohortRes, lifecycleRes, stageRes] = await Promise.all([
      dbExecute<{
        active_created: number;
        archived_created: number;
        with_booked_appt: number;
        with_completed_appt: number;
        with_completed_assessment: number;
        with_accepted_admission: number;
        with_consumed_invitation: number;
        with_org_enrollment: number;
      }>(sql`
        with created_contacts as (
          select
            c.id,
            c.organization_id,
            c.linked_user_id,
            c.status
          from crm_contact c
          where c.created_at >= ${startParam}
            and c.created_at < ${endParam}
            ${orgId ? sql`and c.organization_id = ${orgId}` : sql``}
        ),
        active_contacts as (
          select id, organization_id, linked_user_id from created_contacts where status = 'ACTIVE'
        )
        select
          (select count(*)::int from active_contacts) as active_created,
          (select count(*)::int from created_contacts where status = 'ARCHIVED') as archived_created,
          count(*) filter (
            where exists (
              select 1 from appointment ap
              where ap.contact_id = ac.id
                and ap.organization_id = ac.organization_id
                and ap.created_at < ${endParam}
                and ap.status <> 'CANCELLED'
            )
          )::int as with_booked_appt,
          count(*) filter (
            where exists (
              select 1 from appointment ap
              where ap.contact_id = ac.id
                and ap.organization_id = ac.organization_id
                and ap.status = 'COMPLETED'
                and coalesce(ap.completed_at, ap.updated_at) < ${endParam}
            )
          )::int as with_completed_appt,
          count(*) filter (
            where exists (
              select 1 from assessment asmt
              where asmt.contact_id = ac.id
                and asmt.organization_id = ac.organization_id
                and asmt.status = 'COMPLETED'
                and coalesce(asmt.completed_at, asmt.updated_at) < ${endParam}
            )
          )::int as with_completed_assessment,
          count(*) filter (
            where exists (
              select 1 from admission adm
              where adm.contact_id = ac.id
                and adm.organization_id = ac.organization_id
                and adm.decision = 'ACCEPTED'
                and coalesce(adm.decided_at, adm.updated_at) < ${endParam}
            )
          )::int as with_accepted_admission,
          count(*) filter (
            where exists (
              select 1 from account_invitation inv
              where inv.contact_id = ac.id
                and inv.organization_id = ac.organization_id
                and inv.status = 'CONSUMED'
                and coalesce(inv.consumed_at, inv.updated_at) < ${endParam}
            )
          )::int as with_consumed_invitation,
          count(*) filter (
            where (
              exists (
                select 1 from crm_contact_activity act
                where act.contact_id = ac.id
                  and act.type = 'COURSE_ENROLLED'
                  and act.created_at < ${endParam}
              )
              or (
                ac.linked_user_id is not null
                and exists (
                  select 1
                  from enrollments e
                  inner join cohort_membership cm on cm.enrollment_id = e.id
                  inner join cohort ch on ch.id = cm.cohort_id
                  where e.user_id = ac.linked_user_id
                    and ch.organization_id = ac.organization_id
                    and e.status <> 'cancelled'
                    and e.enrolled_at < ${endParam}
                )
              )
            )
          )::int as with_org_enrollment
        from active_contacts ac
      `),

      dbExecute<{
        appt_total: number;
        appt_scheduled: number;
        appt_confirmed: number;
        appt_completed: number;
        appt_cancelled: number;
        appt_no_show: number;
        asmt_total: number;
        asmt_draft: number;
        asmt_completed: number;
        adm_pending_created: number;
        adm_accepted_decided: number;
        adm_rejected_decided: number;
        inv_total: number;
        inv_pending_send: number;
        inv_sent: number;
        inv_send_failed: number;
        inv_verified: number;
        inv_consumed: number;
        inv_revoked: number;
        inv_expired: number;
        stage_events: number;
        stage_distinct_contacts: number;
        contacts_without_stage: number;
        total_stages: number;
      }>(sql`
        select
          (select count(*)::int from appointment ap
            where ap.created_at >= ${startParam} and ap.created_at < ${endParam}
            ${orgId ? sql`and ap.organization_id = ${orgId}` : sql``}) as appt_total,
          (select count(*) filter (where ap.status = 'SCHEDULED')::int from appointment ap
            where ap.created_at >= ${startParam} and ap.created_at < ${endParam}
            ${orgId ? sql`and ap.organization_id = ${orgId}` : sql``}) as appt_scheduled,
          (select count(*) filter (where ap.status = 'CONFIRMED')::int from appointment ap
            where ap.created_at >= ${startParam} and ap.created_at < ${endParam}
            ${orgId ? sql`and ap.organization_id = ${orgId}` : sql``}) as appt_confirmed,
          (select count(*) filter (where ap.status = 'COMPLETED')::int from appointment ap
            where ap.created_at >= ${startParam} and ap.created_at < ${endParam}
            ${orgId ? sql`and ap.organization_id = ${orgId}` : sql``}) as appt_completed,
          (select count(*) filter (where ap.status = 'CANCELLED')::int from appointment ap
            where ap.created_at >= ${startParam} and ap.created_at < ${endParam}
            ${orgId ? sql`and ap.organization_id = ${orgId}` : sql``}) as appt_cancelled,
          (select count(*) filter (where ap.status = 'NO_SHOW')::int from appointment ap
            where ap.created_at >= ${startParam} and ap.created_at < ${endParam}
            ${orgId ? sql`and ap.organization_id = ${orgId}` : sql``}) as appt_no_show,

          (select count(*)::int from assessment asmt
            where asmt.created_at >= ${startParam} and asmt.created_at < ${endParam}
            ${orgId ? sql`and asmt.organization_id = ${orgId}` : sql``}) as asmt_total,
          (select count(*) filter (where asmt.status = 'DRAFT')::int from assessment asmt
            where asmt.created_at >= ${startParam} and asmt.created_at < ${endParam}
            ${orgId ? sql`and asmt.organization_id = ${orgId}` : sql``}) as asmt_draft,
          (select count(*) filter (where asmt.status = 'COMPLETED')::int from assessment asmt
            where asmt.created_at >= ${startParam} and asmt.created_at < ${endParam}
            ${orgId ? sql`and asmt.organization_id = ${orgId}` : sql``}) as asmt_completed,

          (select count(*)::int from admission adm
            where adm.decision = 'PENDING' and adm.created_at >= ${startParam} and adm.created_at < ${endParam}
            ${orgId ? sql`and adm.organization_id = ${orgId}` : sql``}) as adm_pending_created,
          (select count(*) filter (where adm.decision = 'ACCEPTED')::int from admission adm
            where adm.decided_at >= ${startParam} and adm.decided_at < ${endParam}
            ${orgId ? sql`and adm.organization_id = ${orgId}` : sql``}) as adm_accepted_decided,
          (select count(*) filter (where adm.decision = 'REJECTED')::int from admission adm
            where adm.decided_at >= ${startParam} and adm.decided_at < ${endParam}
            ${orgId ? sql`and adm.organization_id = ${orgId}` : sql``}) as adm_rejected_decided,

          (select count(*)::int from account_invitation inv
            where inv.created_at >= ${startParam} and inv.created_at < ${endParam}
            ${orgId ? sql`and inv.organization_id = ${orgId}` : sql``}) as inv_total,
          (select count(*) filter (where inv.status = 'PENDING_SEND')::int from account_invitation inv
            where inv.created_at >= ${startParam} and inv.created_at < ${endParam}
            ${orgId ? sql`and inv.organization_id = ${orgId}` : sql``}) as inv_pending_send,
          (select count(*) filter (where inv.status = 'SENT')::int from account_invitation inv
            where inv.created_at >= ${startParam} and inv.created_at < ${endParam}
            ${orgId ? sql`and inv.organization_id = ${orgId}` : sql``}) as inv_sent,
          (select count(*) filter (where inv.status = 'SEND_FAILED')::int from account_invitation inv
            where inv.created_at >= ${startParam} and inv.created_at < ${endParam}
            ${orgId ? sql`and inv.organization_id = ${orgId}` : sql``}) as inv_send_failed,
          (select count(*) filter (where inv.status = 'VERIFIED')::int from account_invitation inv
            where inv.created_at >= ${startParam} and inv.created_at < ${endParam}
            ${orgId ? sql`and inv.organization_id = ${orgId}` : sql``}) as inv_verified,
          (select count(*) filter (where inv.status = 'CONSUMED')::int from account_invitation inv
            where inv.created_at >= ${startParam} and inv.created_at < ${endParam}
            ${orgId ? sql`and inv.organization_id = ${orgId}` : sql``}) as inv_consumed,
          (select count(*) filter (where inv.status = 'REVOKED')::int from account_invitation inv
            where inv.created_at >= ${startParam} and inv.created_at < ${endParam}
            ${orgId ? sql`and inv.organization_id = ${orgId}` : sql``}) as inv_revoked,
          (select count(*) filter (where inv.status = 'EXPIRED')::int from account_invitation inv
            where inv.created_at >= ${startParam} and inv.created_at < ${endParam}
            ${orgId ? sql`and inv.organization_id = ${orgId}` : sql``}) as inv_expired,

          (select count(*)::int from crm_contact_activity act
            inner join crm_contact c on c.id = act.contact_id
            where act.type = 'STAGE_CHANGED'
              and act.created_at >= ${startParam}
              and act.created_at < ${endParam}
              ${orgId ? sql`and c.organization_id = ${orgId}` : sql``}) as stage_events,
          (select count(distinct act.contact_id)::int from crm_contact_activity act
            inner join crm_contact c on c.id = act.contact_id
            where act.type = 'STAGE_CHANGED'
              and act.created_at >= ${startParam}
              and act.created_at < ${endParam}
              ${orgId ? sql`and c.organization_id = ${orgId}` : sql``}) as stage_distinct_contacts,
          (select count(*)::int from crm_contact c
            where c.status = 'ACTIVE'
              and c.current_stage_id is null
              ${orgId ? sql`and c.organization_id = ${orgId}` : sql``}) as contacts_without_stage,
          (select count(*)::int from crm_pipeline_stage s
            inner join crm_pipeline p on p.id = s.pipeline_id
            inner join organization o on o.id = s.organization_id
            where 1 = 1
              ${orgId ? sql`and s.organization_id = ${orgId}` : sql``}) as total_stages
      `),

      dbExecute<{
        organization_id: string;
        organization_name: string;
        pipeline_id: string;
        pipeline_name: string;
        stage_id: string;
        stage_name: string;
        position: number;
        active_contact_count: number;
      }>(sql`
        select
          o.id as organization_id,
          o.name as organization_name,
          p.id as pipeline_id,
          p.name as pipeline_name,
          s.id as stage_id,
          s.name as stage_name,
          s.position::int as position,
          count(c.id) filter (where c.status = 'ACTIVE')::int as active_contact_count
        from crm_pipeline_stage s
        inner join crm_pipeline p on p.id = s.pipeline_id
        inner join organization o on o.id = s.organization_id
        left join crm_contact c on c.current_stage_id = s.id and c.organization_id = s.organization_id
        where 1 = 1
          ${orgId ? sql`and s.organization_id = ${orgId}` : sql``}
        group by o.id, o.name, p.id, p.name, s.id, s.name, s.position
        order by o.name asc, p.name asc, s.position asc, s.id asc
        limit ${stagePageSize + 1}
        offset ${stageOffset}
      `),
    ]);

    const cr = cohortRes.rows[0];
    const lr = lifecycleRes.rows[0];

    const activeCreated = toNum(cr?.active_created);
    const withBookedAppointment = toNum(cr?.with_booked_appt);
    const withCompletedAppointment = toNum(cr?.with_completed_appt);
    const withCompletedAssessment = toNum(cr?.with_completed_assessment);
    const withAcceptedAdmission = toNum(cr?.with_accepted_admission);
    const withConsumedInvitation = toNum(cr?.with_consumed_invitation);
    const withOrgEnrollment = toNum(cr?.with_org_enrollment);

    const apptTotal = toNum(lr?.appt_total);
    const apptCancelled = toNum(lr?.appt_cancelled);
    const apptCompleted = toNum(lr?.appt_completed);

    const asmtTotal = toNum(lr?.asmt_total);
    const asmtCompleted = toNum(lr?.asmt_completed);

    const admAccepted = toNum(lr?.adm_accepted_decided);
    const admRejected = toNum(lr?.adm_rejected_decided);
    const admDecided = admAccepted + admRejected;

    const invTotal = toNum(lr?.inv_total);
    const invRevoked = toNum(lr?.inv_revoked);
    const invConsumed = toNum(lr?.inv_consumed);

    return {
      intakeCohort: {
        activeContactsCreated: activeCreated,
        archivedContactsCreatedExcluded: toNum(cr?.archived_created),
        withBookedAppointment,
        withCompletedAppointment,
        withCompletedAssessment,
        withAcceptedAdmission,
        withConsumedInvitation,
        withOrgEnrollment,
        steps: [
          {
            key: "contacts_created",
            count: activeCreated,
            rateOfCreatedPercent: activeCreated > 0 ? 100 : null,
          },
          {
            key: "appointment_booked",
            count: withBookedAppointment,
            rateOfCreatedPercent: roundPct(withBookedAppointment, activeCreated),
          },
          {
            key: "appointment_completed",
            count: withCompletedAppointment,
            rateOfCreatedPercent: roundPct(withCompletedAppointment, activeCreated),
          },
          {
            key: "assessment_completed",
            count: withCompletedAssessment,
            rateOfCreatedPercent: roundPct(withCompletedAssessment, activeCreated),
          },
          {
            key: "admission_accepted",
            count: withAcceptedAdmission,
            rateOfCreatedPercent: roundPct(withAcceptedAdmission, activeCreated),
          },
          {
            key: "invitation_consumed",
            count: withConsumedInvitation,
            rateOfCreatedPercent: roundPct(withConsumedInvitation, activeCreated),
          },
          {
            key: "org_enrolled",
            count: withOrgEnrollment,
            rateOfCreatedPercent: roundPct(withOrgEnrollment, activeCreated),
          },
        ],
      },
      lifecycleInWindow: {
        appointments: {
          totalCreated: apptTotal,
          scheduled: toNum(lr?.appt_scheduled),
          confirmed: toNum(lr?.appt_confirmed),
          completed: apptCompleted,
          cancelled: apptCancelled,
          noShow: toNum(lr?.appt_no_show),
          completionRatePercent: roundPct(apptCompleted, Math.max(0, apptTotal - apptCancelled)),
        },
        assessments: {
          totalCreated: asmtTotal,
          draft: toNum(lr?.asmt_draft),
          completed: asmtCompleted,
          completionRatePercent: roundPct(asmtCompleted, asmtTotal),
        },
        admissions: {
          pendingCreated: toNum(lr?.adm_pending_created),
          decidedTotal: admDecided,
          accepted: admAccepted,
          rejected: admRejected,
          acceptanceRatePercent: roundPct(admAccepted, admDecided),
        },
        invitations: {
          totalCreated: invTotal,
          pendingSend: toNum(lr?.inv_pending_send),
          sent: toNum(lr?.inv_sent),
          sendFailed: toNum(lr?.inv_send_failed),
          verified: toNum(lr?.inv_verified),
          consumed: invConsumed,
          revoked: invRevoked,
          expired: toNum(lr?.inv_expired),
          claimRatePercent: roundPct(invConsumed, Math.max(0, invTotal - invRevoked)),
        },
        stageTransitionsInWindow: {
          eventCount: toNum(lr?.stage_events),
          distinctContactsMoved: toNum(lr?.stage_distinct_contacts),
        },
      },
      currentStageSnapshot: (() => {
        const hasMoreStages = stageRes.rows.length > stagePageSize;
        const boundedStages = stageRes.rows.slice(0, stagePageSize);
        const totalStages = toNum(lr?.total_stages);
        const stagesTruncated = hasMoreStages || totalStages > stagePageSize || stagePage > 1;
        return {
          isCurrentSnapshot: true as const,
          activeContactsWithoutStage: toNum(lr?.contacts_without_stage),
          totalStages,
          stagePage,
          stagePageSize,
          stagesTruncated,
          hasMoreStages,
          stages: boundedStages.map((row) => ({
            organizationId: row.organization_id,
            organizationName: row.organization_name,
            pipelineId: row.pipeline_id,
            pipelineName: row.pipeline_name,
            stageId: row.stage_id,
            stageName: row.stage_name,
            position: toNum(row.position),
            activeContactCount: toNum(row.active_contact_count),
          })),
        };
      })(),
    };
  } catch (error) {
    logger.error("analytics.funnel_query_failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    throw error;
  }
}

export async function getCrossDomainCohortAnalytics(
  scope: AnalyticsQueryScope,
  window: ResolvedAnalyticsWindow,
): Promise<CrossDomainCohortAnalytics> {
  const startParam = sql`${window.startIso}::timestamptz`;
  const endParam = sql`${window.endIso}::timestamptz`;
  const orgId = scope.organizationId;

  const orgScopeFilter = orgId
    ? sql`ch.organization_id = ${orgId}`
    : sql`ch.organization_id is not null`;

  try {
    const [summaryRes, rowsRes] = await Promise.all([
      dbExecute<{
        cohorts_total: number;
        cohorts_active: number;
        cohorts_draft: number;
        cohorts_closed: number;
        cohorts_archived: number;
        cohorts_with_capacity: number;
        total_capacity: number;
        active_roster: number;
        cancelled_roster: number;
        completed_roster: number;
        avg_progress: number | null;
        certificates_issued: number;
        enrollments_in_window: number;
        completions_in_window: number;
      }>(sql`
        with scoped_cohorts as (
          select ch.id, ch.status, ch.capacity
          from cohort ch
          where ${orgScopeFilter}
            and ch.created_at < ${endParam}
        ),
        non_archived as (
          select id, status, capacity from scoped_cohorts where status <> 'ARCHIVED'
        ),
        roster as (
          select
            cm.cohort_id,
            cm.created_at as member_created_at,
            e.user_id,
            e.course_id,
            e.status as enrollment_status,
            e.progress_percent,
            e.enrolled_at,
            e.completed_at
          from cohort_membership cm
          inner join non_archived na on na.id = cm.cohort_id
          inner join enrollments e on e.id = cm.enrollment_id
          where cm.created_at < ${endParam}
        )
        select
          (select count(*)::int from non_archived) as cohorts_total,
          (select count(*) filter (where status = 'ACTIVE')::int from non_archived) as cohorts_active,
          (select count(*) filter (where status = 'DRAFT')::int from non_archived) as cohorts_draft,
          (select count(*) filter (where status = 'CLOSED')::int from non_archived) as cohorts_closed,
          (select count(*) filter (where status = 'ARCHIVED')::int from scoped_cohorts) as cohorts_archived,
          (select count(*) filter (where capacity is not null)::int from non_archived) as cohorts_with_capacity,
          (select coalesce(sum(capacity), 0)::int from non_archived where capacity is not null) as total_capacity,
          (select count(*) filter (where enrollment_status in ('active', 'completed'))::int from roster) as active_roster,
          (select count(*) filter (where enrollment_status = 'cancelled')::int from roster) as cancelled_roster,
          (select count(*) filter (
            where enrollment_status = 'completed'
              and coalesce(completed_at, enrolled_at) < ${endParam}
          )::int from roster) as completed_roster,
          (select round(avg(progress_percent) filter (where enrollment_status in ('active', 'completed')), 1)::float8 from roster) as avg_progress,
          (select count(*) filter (
            where enrollment_status in ('active', 'completed')
              and exists (
                select 1 from certificates cert
                where cert.user_id = r.user_id
                  and cert.course_id = r.course_id
                  and cert.issued_at < ${endParam}
              )
          )::int from roster r) as certificates_issued,
          (select count(*) filter (
            where enrollment_status in ('active', 'completed')
              and member_created_at >= ${startParam}
              and member_created_at < ${endParam}
          )::int from roster) as enrollments_in_window,
          (select count(*) filter (
            where enrollment_status = 'completed'
              and completed_at >= ${startParam}
              and completed_at < ${endParam}
          )::int from roster) as completions_in_window
      `),

      dbExecute<{
        cohort_id: string;
        cohort_name: string;
        organization_id: string | null;
        organization_name: string | null;
        course_id: string;
        course_title_fr: string;
        course_title_ar: string;
        status: string;
        capacity: number | null;
        starts_at: string | null;
        ends_at: string | null;
        active_members: number;
        cancelled_members: number;
        completed_members: number;
        avg_progress: number | null;
        certificates_issued: number;
        enrollments_in_window: number;
        completions_in_window: number;
      }>(sql`
        select
          ch.id as cohort_id,
          ch.name as cohort_name,
          ch.organization_id,
          o.name as organization_name,
          co.id as course_id,
          co.title_fr as course_title_fr,
          co.title_ar as course_title_ar,
          ch.status,
          ch.capacity,
          ch.starts_at::text as starts_at,
          ch.ends_at::text as ends_at,
          count(e.id) filter (where cm.created_at < ${endParam} and e.status in ('active', 'completed'))::int as active_members,
          count(e.id) filter (where cm.created_at < ${endParam} and e.status = 'cancelled')::int as cancelled_members,
          count(e.id) filter (
            where cm.created_at < ${endParam}
              and e.status = 'completed'
              and coalesce(e.completed_at, e.enrolled_at) < ${endParam}
          )::int as completed_members,
          round(avg(e.progress_percent) filter (where cm.created_at < ${endParam} and e.status in ('active', 'completed')), 1)::float8 as avg_progress,
          count(distinct cert.id) filter (
            where cm.created_at < ${endParam}
              and e.status in ('active', 'completed')
              and cert.issued_at < ${endParam}
          )::int as certificates_issued,
          count(e.id) filter (
            where e.status in ('active', 'completed')
              and cm.created_at >= ${startParam}
              and cm.created_at < ${endParam}
          )::int as enrollments_in_window,
          count(e.id) filter (
            where cm.created_at < ${endParam}
              and e.status = 'completed'
              and e.completed_at >= ${startParam}
              and e.completed_at < ${endParam}
          )::int as completions_in_window
        from cohort ch
        inner join courses co on co.id = ch.course_id
        left join organization o on o.id = ch.organization_id
        left join cohort_membership cm on cm.cohort_id = ch.id
        left join enrollments e on e.id = cm.enrollment_id
        left join certificates cert on cert.user_id = e.user_id and cert.course_id = e.course_id
        where ${orgScopeFilter}
          and ch.status <> 'ARCHIVED'
          and ch.created_at < ${endParam}
        group by ch.id, ch.name, ch.organization_id, o.name, co.id, co.title_fr, co.title_ar, ch.status, ch.capacity, ch.starts_at, ch.ends_at, ch.created_at
        order by ch.created_at desc, ch.name asc
        limit ${MAX_COHORT_ROWS + 1}
      `),
    ]);

    const sr = summaryRes.rows[0];
    const activeRoster = toNum(sr?.active_roster);
    const completedRoster = toNum(sr?.completed_roster);
    const cohortsTruncated = rowsRes.rows.length > MAX_COHORT_ROWS;
    const boundedRows = rowsRes.rows.slice(0, MAX_COHORT_ROWS);

    return {
      summary: {
        cohortsTotalNonArchived: toNum(sr?.cohorts_total),
        cohortsActive: toNum(sr?.cohorts_active),
        cohortsDraft: toNum(sr?.cohorts_draft),
        cohortsClosed: toNum(sr?.cohorts_closed),
        cohortsArchivedExcluded: toNum(sr?.cohorts_archived),
        cohortsWithCapacity: toNum(sr?.cohorts_with_capacity),
        totalCapacity: toNum(sr?.total_capacity),
        activeRosterEnrollments: activeRoster,
        cancelledEnrollmentsExcluded: toNum(sr?.cancelled_roster),
        completedEnrollments: completedRoster,
        overallCompletionRatePercent: roundPct(completedRoster, activeRoster),
        avgProgressPercent: toNullableNum(sr?.avg_progress),
        certificatesIssued: toNum(sr?.certificates_issued),
        enrollmentsInWindow: toNum(sr?.enrollments_in_window),
        completionsInWindow: toNum(sr?.completions_in_window),
      },
      cohorts: boundedRows.map((row) => {
        const activeMembers = toNum(row.active_members);
        const completedMembers = toNum(row.completed_members);
        return {
          cohortId: row.cohort_id,
          cohortName: row.cohort_name,
          organizationId: row.organization_id,
          organizationName: row.organization_name,
          courseId: row.course_id,
          courseTitleFr: row.course_title_fr,
          courseTitleAr: row.course_title_ar,
          status: row.status,
          capacity: toNullableNum(row.capacity),
          startsAt: row.starts_at,
          endsAt: row.ends_at,
          activeMembers,
          cancelledMembers: toNum(row.cancelled_members),
          completedMembers,
          completionRatePercent: roundPct(completedMembers, activeMembers),
          avgProgressPercent: toNullableNum(row.avg_progress),
          certificatesIssued: toNum(row.certificates_issued),
          enrollmentsInWindow: toNum(row.enrollments_in_window),
          completionsInWindow: toNum(row.completions_in_window),
        };
      }),
      cohortsTruncated,
    };
  } catch (error) {
    logger.error("analytics.cohorts_query_failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    throw error;
  }
}

export async function getCrossDomainUsageAnalytics(
  scope: AnalyticsQueryScope,
  window: ResolvedAnalyticsWindow,
): Promise<CrossDomainUsageAnalytics> {
  const startParam = sql`${window.startIso}::timestamptz`;
  const endParam = sql`${window.endIso}::timestamptz`;
  const orgId = scope.organizationId;
  const tz = window.timezone;

  try {
    const [usageRes, dailyRes] = await Promise.all([
      dbExecute<{
        org_total: number;
        org_active: number;
        org_suspended: number;
        active_members: number;
        revoked_members: number;
        role_owners: number;
        role_managers: number;
        role_staff: number;
        role_viewers: number;
        active_contributors: number;
        crm_activities_total: number;
        stage_changes: number;
        notes_added: number;
        tags_attached: number;
        appt_events_total: number;
        appts_created: number;
        appts_completed: number;
        asmts_completed: number;
        adms_decided: number;
        wa_queued: number;
        wa_sent: number;
        wa_delivered: number;
        wa_read: number;
        wa_failed: number;
        wa_inbound: number;
        broadcasts_created: number;
        auto_succeeded: number;
        auto_skipped: number;
        auto_failed: number;
      }>(sql`
        select
          (select count(*)::int from organization o
            where 1 = 1 ${orgId ? sql`and o.id = ${orgId}` : sql``}) as org_total,
          (select count(*) filter (where o.status = 'ACTIVE')::int from organization o
            where 1 = 1 ${orgId ? sql`and o.id = ${orgId}` : sql``}) as org_active,
          (select count(*) filter (where o.status = 'SUSPENDED')::int from organization o
            where 1 = 1 ${orgId ? sql`and o.id = ${orgId}` : sql``}) as org_suspended,

          (select count(*) filter (where om.status = 'ACTIVE')::int from organization_membership om
            where 1 = 1 ${orgId ? sql`and om.organization_id = ${orgId}` : sql``}) as active_members,
          (select count(*) filter (where om.status = 'REVOKED')::int from organization_membership om
            where 1 = 1 ${orgId ? sql`and om.organization_id = ${orgId}` : sql``}) as revoked_members,
          (select count(*) filter (where om.status = 'ACTIVE' and om.role = 'OWNER')::int from organization_membership om
            where 1 = 1 ${orgId ? sql`and om.organization_id = ${orgId}` : sql``}) as role_owners,
          (select count(*) filter (where om.status = 'ACTIVE' and om.role = 'MANAGER')::int from organization_membership om
            where 1 = 1 ${orgId ? sql`and om.organization_id = ${orgId}` : sql``}) as role_managers,
          (select count(*) filter (where om.status = 'ACTIVE' and om.role = 'STAFF')::int from organization_membership om
            where 1 = 1 ${orgId ? sql`and om.organization_id = ${orgId}` : sql``}) as role_staff,
          (select count(*) filter (where om.status = 'ACTIVE' and om.role = 'VIEWER')::int from organization_membership om
            where 1 = 1 ${orgId ? sql`and om.organization_id = ${orgId}` : sql``}) as role_viewers,

          (select count(distinct om.id)::int
            from organization_membership om
            where om.status = 'ACTIVE'
              ${orgId ? sql`and om.organization_id = ${orgId}` : sql``}
              and (
                exists (
                  select 1 from crm_contact_activity act
                  inner join crm_contact c on c.id = act.contact_id
                  where act.actor_user_id = om.user_id
                    and c.organization_id = om.organization_id
                    and act.created_at >= ${startParam}
                    and act.created_at < ${endParam}
                )
                or exists (
                  select 1 from appointment_event ae
                  inner join appointment ap on ap.id = ae.appointment_id
                  where ae.actor_user_id = om.user_id
                    and ap.organization_id = om.organization_id
                    and ae.created_at >= ${startParam}
                    and ae.created_at < ${endParam}
                )
              )
          ) as active_contributors,

          (select count(*)::int from crm_contact_activity act
            inner join crm_contact c on c.id = act.contact_id
            where act.created_at >= ${startParam} and act.created_at < ${endParam}
            ${orgId ? sql`and c.organization_id = ${orgId}` : sql``}) as crm_activities_total,
          (select count(*) filter (where act.type = 'STAGE_CHANGED')::int from crm_contact_activity act
            inner join crm_contact c on c.id = act.contact_id
            where act.created_at >= ${startParam} and act.created_at < ${endParam}
            ${orgId ? sql`and c.organization_id = ${orgId}` : sql``}) as stage_changes,
          (select count(*) filter (where act.type = 'NOTE_ADDED')::int from crm_contact_activity act
            inner join crm_contact c on c.id = act.contact_id
            where act.created_at >= ${startParam} and act.created_at < ${endParam}
            ${orgId ? sql`and c.organization_id = ${orgId}` : sql``}) as notes_added,
          (select count(*) filter (where act.type = 'TAG_ATTACHED')::int from crm_contact_activity act
            inner join crm_contact c on c.id = act.contact_id
            where act.created_at >= ${startParam} and act.created_at < ${endParam}
            ${orgId ? sql`and c.organization_id = ${orgId}` : sql``}) as tags_attached,

          (select count(*)::int from appointment_event ae
            inner join appointment ap on ap.id = ae.appointment_id
            where ae.created_at >= ${startParam} and ae.created_at < ${endParam}
            ${orgId ? sql`and ap.organization_id = ${orgId}` : sql``}) as appt_events_total,
          (select count(*)::int from appointment ap
            where ap.created_at >= ${startParam} and ap.created_at < ${endParam}
            ${orgId ? sql`and ap.organization_id = ${orgId}` : sql``}) as appts_created,
          (select count(*)::int from appointment ap
            where ap.status = 'COMPLETED'
              and ap.completed_at >= ${startParam}
              and ap.completed_at < ${endParam}
              ${orgId ? sql`and ap.organization_id = ${orgId}` : sql``}) as appts_completed,
          (select count(*)::int from assessment asmt
            where asmt.status = 'COMPLETED'
              and asmt.completed_at >= ${startParam}
              and asmt.completed_at < ${endParam}
              ${orgId ? sql`and asmt.organization_id = ${orgId}` : sql``}) as asmts_completed,
          (select count(*)::int from admission adm
            where adm.decision in ('ACCEPTED', 'REJECTED')
              and adm.decided_at >= ${startParam}
              and adm.decided_at < ${endParam}
              ${orgId ? sql`and adm.organization_id = ${orgId}` : sql``}) as adms_decided,

          (select count(*) filter (where m.direction = 'OUTBOUND' and m.status = 'QUEUED')::int from whatsapp_message m
            where m.created_at >= ${startParam} and m.created_at < ${endParam}
            ${orgId ? sql`and m.organization_id = ${orgId}` : sql``}) as wa_queued,
          (select count(*) filter (where m.direction = 'OUTBOUND' and m.status = 'SENT')::int from whatsapp_message m
            where m.created_at >= ${startParam} and m.created_at < ${endParam}
            ${orgId ? sql`and m.organization_id = ${orgId}` : sql``}) as wa_sent,
          (select count(*) filter (where m.direction = 'OUTBOUND' and m.status = 'DELIVERED')::int from whatsapp_message m
            where m.created_at >= ${startParam} and m.created_at < ${endParam}
            ${orgId ? sql`and m.organization_id = ${orgId}` : sql``}) as wa_delivered,
          (select count(*) filter (where m.direction = 'OUTBOUND' and m.status = 'READ')::int from whatsapp_message m
            where m.created_at >= ${startParam} and m.created_at < ${endParam}
            ${orgId ? sql`and m.organization_id = ${orgId}` : sql``}) as wa_read,
          (select count(*) filter (where m.direction = 'OUTBOUND' and m.status = 'FAILED')::int from whatsapp_message m
            where m.created_at >= ${startParam} and m.created_at < ${endParam}
            ${orgId ? sql`and m.organization_id = ${orgId}` : sql``}) as wa_failed,
          (select count(*) filter (where m.direction = 'INBOUND')::int from whatsapp_message m
            where m.created_at >= ${startParam} and m.created_at < ${endParam}
            ${orgId ? sql`and m.organization_id = ${orgId}` : sql``}) as wa_inbound,

          (select count(*)::int from crm_broadcast b
            where b.status <> 'CANCELLED'
              and b.created_at >= ${startParam}
              and b.created_at < ${endParam}
              ${orgId ? sql`and b.organization_id = ${orgId}` : sql``}) as broadcasts_created,
          (select count(*) filter (where r.status = 'SUCCEEDED')::int from crm_automation_run r
            where r.created_at >= ${startParam} and r.created_at < ${endParam}
            ${orgId ? sql`and r.organization_id = ${orgId}` : sql``}) as auto_succeeded,
          (select count(*) filter (where r.status = 'SKIPPED')::int from crm_automation_run r
            where r.created_at >= ${startParam} and r.created_at < ${endParam}
            ${orgId ? sql`and r.organization_id = ${orgId}` : sql``}) as auto_skipped,
          (select count(*) filter (where r.status = 'FAILED')::int from crm_automation_run r
            where r.created_at >= ${startParam} and r.created_at < ${endParam}
            ${orgId ? sql`and r.organization_id = ${orgId}` : sql``}) as auto_failed
      `),

      dbExecute<{
        day_date: string;
        contacts_created: number;
        crm_activities: number;
        cohort_enrollments: number;
        course_completions: number;
      }>(sql`
        with days as (
          select generate_series(${window.fromDate}::date, ${window.toDate}::date, interval '1 day')::date as d
        ),
        contact_daily as (
          select
            (c.created_at at time zone ${tz})::date as d,
            count(*)::int as cnt
          from crm_contact c
          where c.created_at >= ${startParam}
            and c.created_at < ${endParam}
            ${orgId ? sql`and c.organization_id = ${orgId}` : sql``}
          group by 1
        ),
        activity_daily as (
          select
            (act.created_at at time zone ${tz})::date as d,
            count(*)::int as cnt
          from crm_contact_activity act
          inner join crm_contact c on c.id = act.contact_id
          where act.created_at >= ${startParam}
            and act.created_at < ${endParam}
            ${orgId ? sql`and c.organization_id = ${orgId}` : sql``}
          group by 1
        ),
        cohort_enroll_daily as (
          select
            (cm.created_at at time zone ${tz})::date as d,
            count(*)::int as cnt
          from cohort_membership cm
          inner join cohort ch on ch.id = cm.cohort_id
          inner join enrollments e on e.id = cm.enrollment_id
          where ch.status <> 'ARCHIVED'
            and ${orgId ? sql`ch.organization_id = ${orgId}` : sql`ch.organization_id is not null`}
            and e.status in ('active', 'completed')
            and cm.created_at >= ${startParam}
            and cm.created_at < ${endParam}
          group by 1
        ),
        completion_daily as (
          select
            (e.completed_at at time zone ${tz})::date as d,
            count(*)::int as cnt
          from cohort_membership cm
          inner join cohort ch on ch.id = cm.cohort_id
          inner join enrollments e on e.id = cm.enrollment_id
          where ch.status <> 'ARCHIVED'
            and ${orgId ? sql`ch.organization_id = ${orgId}` : sql`ch.organization_id is not null`}
            and e.status = 'completed'
            and e.completed_at >= ${startParam}
            and e.completed_at < ${endParam}
          group by 1
        )
        select
          to_char(days.d, 'YYYY-MM-DD') as day_date,
          coalesce(cd.cnt, 0)::int as contacts_created,
          coalesce(ad.cnt, 0)::int as crm_activities,
          coalesce(ced.cnt, 0)::int as cohort_enrollments,
          coalesce(cpd.cnt, 0)::int as course_completions
        from days
        left join contact_daily cd on cd.d = days.d
        left join activity_daily ad on ad.d = days.d
        left join cohort_enroll_daily ced on ced.d = days.d
        left join completion_daily cpd on cpd.d = days.d
        order by days.d asc
      `),
    ]);

    const ur = usageRes.rows[0];
    const activeMembers = toNum(ur?.active_members);
    const activeContributors = toNum(ur?.active_contributors);
    const waSent = toNum(ur?.wa_sent);
    const waDelivered = toNum(ur?.wa_delivered);
    const waRead = toNum(ur?.wa_read);
    const waFailed = toNum(ur?.wa_failed);
    const waDispatched = waSent + waDelivered + waRead;

    return {
      organizations: {
        totalInScope: toNum(ur?.org_total),
        activeInScope: toNum(ur?.org_active),
        suspendedInScope: toNum(ur?.org_suspended),
      },
      memberships: {
        activeMembers,
        revokedMembersExcluded: toNum(ur?.revoked_members),
        owners: toNum(ur?.role_owners),
        managers: toNum(ur?.role_managers),
        staff: toNum(ur?.role_staff),
        viewers: toNum(ur?.role_viewers),
        activeContributorsInWindow: activeContributors,
        staffAdoptionRatePercent: roundPct(activeContributors, activeMembers),
      },
      activityInWindow: {
        crmActivitiesTotal: toNum(ur?.crm_activities_total),
        stageChanges: toNum(ur?.stage_changes),
        notesAdded: toNum(ur?.notes_added),
        tagsAttached: toNum(ur?.tags_attached),
        appointmentEventsTotal: toNum(ur?.appt_events_total),
        appointmentsCreated: toNum(ur?.appts_created),
        appointmentsCompleted: toNum(ur?.appts_completed),
        assessmentsCompleted: toNum(ur?.asmts_completed),
        admissionsDecided: toNum(ur?.adms_decided),
        whatsappOutboundQueued: toNum(ur?.wa_queued),
        whatsappOutboundSent: waSent,
        whatsappOutboundDelivered: waDelivered,
        whatsappOutboundRead: waRead,
        whatsappOutboundFailed: waFailed,
        whatsappInboundReceived: toNum(ur?.wa_inbound),
        whatsappOutboundSuccessRatePercent: roundPct(waDispatched, waDispatched + waFailed),
        broadcastsCreated: toNum(ur?.broadcasts_created),
        automationRunsSucceeded: toNum(ur?.auto_succeeded),
        automationRunsSkipped: toNum(ur?.auto_skipped),
        automationRunsFailed: toNum(ur?.auto_failed),
      },
      dailyTrend: dailyRes.rows.map((row) => ({
        date: row.day_date,
        contactsCreated: toNum(row.contacts_created),
        crmActivities: toNum(row.crm_activities),
        cohortEnrollments: toNum(row.cohort_enrollments),
        courseCompletions: toNum(row.course_completions),
      })),
    };
  } catch (error) {
    logger.error("analytics.usage_query_failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    throw error;
  }
}

export async function getCrossDomainAnalyticsOverview(
  scope: AnalyticsQueryScope,
  window: ResolvedAnalyticsWindow,
  options?: { stagePage?: number; stagePageSize?: number },
) {
  const [funnel, cohorts, usage] = await Promise.all([
    getCrossDomainFunnelAnalytics(scope, window, options),
    getCrossDomainCohortAnalytics(scope, window),
    getCrossDomainUsageAnalytics(scope, window),
  ]);
  return { funnel, cohorts, usage };
}
