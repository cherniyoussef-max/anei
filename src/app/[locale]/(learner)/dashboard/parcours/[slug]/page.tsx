import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { isPreviewSession } from "@/server/auth/api-session";
import { requireLearnerSpaceAccess } from "@/server/auth/session";
import { getLearnerTrackDetail } from "@/server/tracks/service";
import { TrackRoadmapClient } from "@/components/tracks/TrackRoadmapClient";

export const dynamic = "force-dynamic";

export default async function LearnerTrackDetailPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireLearnerSpaceAccess(locale, {
    targetPath: `/${locale}/dashboard/parcours/${slug}`,
  });

  const detail = await getLearnerTrackDetail(session.user.id, slug, { sync: true });
  if (!detail) notFound();

  const enrolled = Boolean(detail.enrollment && detail.enrollment.status !== "LEFT");
  const serializedProgress = {
    ...detail.progress,
    examCooldownEndsAt: detail.progress.examCooldownEndsAt
      ? detail.progress.examCooldownEndsAt.toISOString()
      : null,
    nextStep:
      detail.progress.nextStep.kind === "TAKE_TRACK_EXAM"
        ? {
            ...detail.progress.nextStep,
            cooldownEndsAt: detail.progress.nextStep.cooldownEndsAt
              ? detail.progress.nextStep.cooldownEndsAt.toISOString()
              : null,
          }
        : detail.progress.nextStep,
  };

  return (
    <TrackRoadmapClient
      locale={locale}
      isPreviewReadOnly={isPreviewSession(session)}
      track={{
        id: detail.track.id,
        slug: detail.track.slug,
        field: detail.track.field === "SPECIALIST" ? "SPECIALIST" : "AVS",
        specialistCategory: detail.track.specialistCategory,
        titleFr: detail.track.titleFr,
        titleAr: detail.track.titleAr,
        summaryFr: detail.track.summaryFr,
        summaryAr: detail.track.summaryAr,
        optionalCoursesRequiredCount: detail.track.optionalCoursesRequiredCount,
        practicalHoursRequired: detail.track.practicalHoursRequired,
        status: detail.track.status as "DRAFT" | "PUBLISHED" | "ARCHIVED",
      }}
      enrolled={enrolled}
      enrollmentStatus={
        detail.enrollment
          ? (detail.enrollment.status as "ACTIVE" | "COMPLETED" | "LEFT")
          : null
      }
      completedAt={detail.enrollment?.completedAt ? detail.enrollment.completedAt.toISOString() : null}
      exam={
        detail.exam
          ? {
              id: detail.exam.id,
              titleFr: detail.exam.titleFr,
              titleAr: detail.exam.titleAr,
              minScore: detail.exam.minScore,
              maxAttempts: detail.exam.maxAttempts,
              cooldownHours: detail.exam.cooldownHours,
              timeLimitSeconds: detail.exam.timeLimitSeconds,
              assessmentPublished: detail.exam.assessmentPublished,
            }
          : null
      }
      examAttempts={detail.examAttempts.map((a) => ({
        ...a,
        startedAt: a.startedAt.toISOString(),
        expiresAt: a.expiresAt.toISOString(),
        finishedAt: a.finishedAt ? a.finishedAt.toISOString() : null,
      }))}
      practicalHours={detail.practicalHours.map((h) => ({
        ...h,
        confirmedAt: h.confirmedAt ? h.confirmedAt.toISOString() : null,
        createdAt: h.createdAt.toISOString(),
      }))}
      establishments={detail.establishments}
      progress={serializedProgress}
    />
  );
}
