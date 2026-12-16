import { notFound, redirect } from "next/navigation";
import { formatDate, isLocale } from "@/lib/i18n";
import { requireUser } from "@/server/auth/session";
import { getDashboardData, getLearnerAppointments, getLearningCourse } from "@/server/queries/account";
import { getLiveSessionsForLearner } from "@/server/queries/live";
import { searchPublishedCourses } from "@/server/queries/catalog";
import { getUserPersonas } from "@/server/queries/personas";
import { personaPortalPath, type Persona } from "@/modules/personas/domain/permissions";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/server/db";
import { avsBookingRequests, avsProfiles } from "@/server/db/schema";
import { BookingNotifications } from "@/components/practitioner/BookingNotifications";
import { StudentDashboard } from "@/components/student/StudentDashboard";
import { getLearnerDailyReviewSummary } from "@/server/queries/learning-experience";
import { getLearnerDashboardTrackSummary } from "@/server/tracks/service";

export const dynamic = "force-dynamic";

export default async function DashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ view?: string; preview?: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireUser(locale);

  // Normal users are checked for persona portal routing; admins/super-admins are permitted to preview the learner space via ?view=learner
  const isAdmin = ["ADMIN", "SUPER_ADMIN"].includes(String(session.user.role));
  const search = searchParams ? await searchParams : {};
  const isLearnerPreview = search?.view === "learner" || search?.preview === "true";

  if (isAdmin && !isLearnerPreview) {
    redirect(`/${locale}/admin`);
  }

  if (!isAdmin) {
    const memberships = await getUserPersonas(session.user.id);
    const primary = memberships.find((row) => row.isPrimary);
    const hasActiveStudent = memberships.some((row) => row.persona === "STUDENT" && row.status === "ACTIVE");
    const approvedLearnerView = search?.view === "learner" && hasActiveStudent;
    if (primary && primary.status !== "ACTIVE" && !approvedLearnerView) redirect(`/${locale}/pending-review`);
    if (primary && primary.persona !== "STUDENT" && !approvedLearnerView) {
      redirect(`/${locale}${personaPortalPath[primary.persona as Persona]}`);
    }
    const studentMembership = memberships.find((row) => row.persona === "STUDENT");
    if (studentMembership && studentMembership.status !== "ACTIVE") {
      redirect(`/${locale}/pending-review`);
    }
    if (!hasActiveStudent && memberships.length > 0 && !primary) {
      const otherActive = memberships.find((row) => row.status === "ACTIVE" && row.persona !== "STUDENT");
      if (otherActive) redirect(`/${locale}${personaPortalPath[otherActive.persona as Persona]}`);
      redirect(`/${locale}/pending-review`);
    }
  }

  const ar = locale === "ar";
  const [data, appointments, learnerLiveSessions, parentBookings, dailyReviewSummary, publishedCourses, trackSummary] = await Promise.all([
    getDashboardData(session.user.id),
    getLearnerAppointments(session.user.id, false, 4),
    getLiveSessionsForLearner(session.user.id),
    db
      .select({
        id: avsBookingRequests.id,
        childName: avsBookingRequests.childName,
        requestedDate: avsBookingRequests.requestedDate,
        requestedTimeSlot: avsBookingRequests.requestedTimeSlot,
        meetingType: avsBookingRequests.meetingType,
        status: avsBookingRequests.status,
        liveSessionId: avsBookingRequests.liveSessionId,
        practitionerName: avsProfiles.displayName,
      })
      .from(avsBookingRequests)
      .innerJoin(avsProfiles, eq(avsBookingRequests.avsProfileId, avsProfiles.id))
      .where(
        and(
          eq(avsBookingRequests.parentUserId, session.user.id),
          inArray(avsBookingRequests.status, [
            "AWAITING_PRACTITIONER_CONFIRMATION",
            "PENDING",
            "CONFIRMED",
          ])
        )
      )
      .limit(6),
    getLearnerDailyReviewSummary(session.user.id),
    searchPublishedCourses({ page: 1, pageSize: 6, sort: "newest" }).catch(() => ({ items: [] })),
    getLearnerDashboardTrackSummary(session.user.id).catch(() => ({ activeTrack: null, suggestedTrack: null })),
  ]);

  const targetTrack = trackSummary.activeTrack ?? trackSummary.suggestedTrack;
  const trackRoadmap = targetTrack
    ? {
        slug: targetTrack.slug,
        field: targetTrack.field,
        title: ar ? targetTrack.titleAr : targetTrack.titleFr,
        enrolled: targetTrack.enrolled,
        progressPercent: targetTrack.progress.progressPercent,
        completed: targetTrack.progress.completed,
        nextStepLabel: (() => {
          const ns = targetTrack.progress.nextStep;
          switch (ns.kind) {
            case "ENROLL_TRACK":
              return ar ? "ابدأ المسار المهني" : "Démarrer ce parcours";
            case "COMPLETE_REQUIRED_COURSE":
              return ar ? `أتمم: ${ns.titleAr}` : `Compléter : ${ns.titleFr}`;
            case "COMPLETE_OPTIONAL_COURSE":
              return ar
                ? `اختر ${ns.remainingCount} دورة اختيارية`
                : `Valider ${ns.remainingCount} formation(s) optionnelle(s)`;
            case "LOG_PRACTICAL_HOURS":
              return ar
                ? `تبقى ${ns.remainingHours} ساعة تدريب`
                : `${ns.remainingHours} h de pratique restantes`;
            case "TAKE_TRACK_EXAM":
              return ar ? "اجتز الامتحان النهائي للمسار" : "Passer l’examen final";
            case "APPLY_FOR_CERTIFICATION":
              return ar ? "جاهز لتقديم طلب الاعتماد" : "Prêt pour déposer votre candidature";
          }
        })(),
      }
    : null;

  const enrolledIds = new Set(data.enrollmentRows.map(({ course }) => course.id));
  const nextCatalogCourse = publishedCourses.items.find((c) => !enrolledIds.has(c.id));
  const recommendedCourse = nextCatalogCourse
    ? {
        slug: nextCatalogCourse.slug,
        title: ar ? nextCatalogCourse.titleAr : nextCatalogCourse.titleFr,
        summary: ar ? nextCatalogCourse.summaryAr : nextCatalogCourse.summaryFr,
      }
    : undefined;

  const continueRow = data.enrollmentRows.find(({ enrollment }) => enrollment.progressPercent < 100);
  const averageProgress = data.enrollmentRows.length
    ? Math.round(data.enrollmentRows.reduce((total, row) => total + row.enrollment.progressPercent, 0) / data.enrollmentRows.length)
    : 0;

  let activeDetails: {
    moduleTitle?: string;
    lessonTitle?: string;
    remainingMinutes?: number;
    completedLessonsCount?: number;
    totalLessonsCount?: number;
  } = {};

  if (continueRow) {
    try {
      const activeCourseData = await getLearningCourse(session.user.id, continueRow.course.slug);
      if (activeCourseData && activeCourseData.lessons.length > 0) {
        const completedSet = new Set(activeCourseData.progress.filter((p) => p.completed).map((p) => p.lessonId));
        const currentLesson = activeCourseData.lessons.find((l) => !completedSet.has(l.id)) ?? activeCourseData.lessons[0];
        const currentModule = currentLesson ? activeCourseData.modules.find((m) => m.id === currentLesson.moduleId) : null;
        const totalLessonsCount = activeCourseData.lessons.length;
        const completedLessonsCount = completedSet.size;
        const remainingSeconds = activeCourseData.lessons
          .filter(lesson => !completedSet.has(lesson.id))
          .reduce((total, lesson) => total + lesson.durationSeconds, 0);
        const remainingMinutes = remainingSeconds > 0 ? Math.ceil(remainingSeconds / 60) : undefined;

        activeDetails = {
          moduleTitle: currentModule ? (ar ? currentModule.titleAr : currentModule.titleFr) : undefined,
          lessonTitle: currentLesson ? (ar ? currentLesson.titleAr : currentLesson.titleFr) : undefined,
          remainingMinutes,
          completedLessonsCount,
          totalLessonsCount,
        };
      }
    } catch {
      // Graceful fallback if course details query fails
    }
  }

  return (
    <>
      <BookingNotifications userId={session.user.id} locale={locale} workspace="requester" />
    <StudentDashboard
      locale={locale}
      userName={session.user.name}
      completedLessonsTotal={data.completedLessonsTotal}
      dailyReview={dailyReviewSummary}
      hasParentBookings={parentBookings.length > 0}
      recommendedCourse={recommendedCourse}
      trackRoadmap={trackRoadmap}
      continueItem={continueRow ? {
        id: continueRow.enrollment.id,
        slug: continueRow.course.slug,
        title: ar ? continueRow.course.titleAr : continueRow.course.titleFr,
        category: continueRow.course.category,
        coverImage: continueRow.course.coverImage,
        progress: continueRow.enrollment.progressPercent,
        status: continueRow.enrollment.status,
        ...activeDetails,
      } : undefined}
      averageProgress={averageProgress}
      courses={data.enrollmentRows.map(({ enrollment, course }) => ({
        id: enrollment.id,
        slug: course.slug,
        title: ar ? course.titleAr : course.titleFr,
        category: course.category,
        coverImage: course.coverImage,
        progress: enrollment.progressPercent,
        status: enrollment.status,
      }))}
      sessions={[
        ...learnerLiveSessions
          .filter((s) => s.status === "LIVE_NOW" || s.status === "SCHEDULED")
          .map((live) => ({
            id: live.id,
            title: ar ? live.titleAr : live.titleFr,
            date: formatDate(live.scheduledStartAt, locale),
            startAtRaw: live.scheduledStartAt.toISOString(),
            trainer: ar ? "فريق ANEI الأكاديمي" : "Équipe académique ANEI",
            meetingUrl: `/${locale}/learning/live/${live.id}`,
            type: "webinar" as const,
          })),
        ...appointments.map((appointment) => ({
          id: appointment.id,
          title: ar ? "موعد متابعة بيداغوجية" : "Entretien de suivi pédagogique",
          date: formatDate(appointment.startAt, locale),
          startAtRaw: appointment.startAt.toISOString(),
          trainer: appointment.assignedToName || (ar ? "المشرف الأكاديمي" : "Tuteur pédagogique ANEI"),
          meetingUrl: appointment.meetingUrl ?? undefined,
          type: "appointment" as const,
        })),
        ...parentBookings.map((b) => {
          const isPending =
            b.status === "AWAITING_PRACTITIONER_CONFIRMATION" || b.status === "PENDING";
          const isOnline = b.meetingType === "ONLINE" || b.meetingType === "ONLINE_VISIO";
          const statusBadge = isPending
            ? ar
              ? `في انتظار تأكيد ${b.practitionerName} : `
              : `En attente de confirmation par ${b.practitionerName} : `
            : "";

          const baseTitle = ar
            ? isOnline
              ? "استشارة عن بعد (فيديو)"
              : "موعد حضوري بالعيادة"
            : isOnline
            ? "Consultation Visio En Ligne"
            : "Séance en Cabinet / Présentiel";

          return {
            id: b.id,
            title: `${statusBadge}${baseTitle} (${b.childName})`,
            date: `${b.requestedDate} (${b.requestedTimeSlot})`,
            trainer: b.practitionerName,
            meetingUrl:
              isOnline && !isPending
                ? b.liveSessionId
                  ? `/${locale}/learning/live/${b.liveSessionId}`
                  : `https://meet.jit.si/anei-visio-${b.id.slice(0, 8)}`
                : undefined,
            type: "appointment" as const,
          };
        }),
        ...data.upcomingWebinars.map(({ webinar }) => ({
          id: webinar.id,
          title: ar ? webinar.titleAr : webinar.titleFr,
          date: formatDate(webinar.startsAt, locale),
          startAtRaw: webinar.startsAt.toISOString(),
          trainer: webinar.trainerName || (ar ? "المكوّن" : "Formateur expert"),
          meetingUrl: webinar.meetingUrl ?? undefined,
          type: "webinar" as const,
        })),
      ].slice(0, 4)}
      resources={data.purchaseRows.flatMap(({ purchase, resource }) => resource ? [{
        id: resource.id,
        title: ar ? resource.titleAr : resource.titleFr,
        date: formatDate(purchase.grantedAt, locale),
        type: resource.type,
        description: ar ? resource.descriptionAr : resource.descriptionFr,
      }] : [])}
      certificates={data.certificateRows.map(({ certificate, course }) => ({
        id: certificate.id,
        title: ar ? course.titleAr : course.titleFr,
        code: certificate.code,
        date: formatDate(certificate.issuedAt, locale),
      }))}
    />
    </>
  );
}
