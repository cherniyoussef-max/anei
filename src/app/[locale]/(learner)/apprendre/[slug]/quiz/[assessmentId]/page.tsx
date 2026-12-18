import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ArrowLeft } from "lucide-react";
import { AssessmentPlayer } from "@/components/learning/AssessmentPlayer";
import { DirectionalIcon } from "@/components/ui/Icon";
import { isLocale } from "@/lib/i18n";
import { requireUser } from "@/server/auth/session";
import { getLearnerAssessment } from "@/server/services/learning-assessments";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function AssessmentPage({ params }: { params: Promise<{ locale: string; slug: string; assessmentId: string }> }) {
  const { locale, slug, assessmentId } = await params;
  if (!isLocale(locale) || !z.string().uuid().safeParse(assessmentId).success) notFound();
  const session = await requireUser(locale);
  const data = await getLearnerAssessment(session.user.id, assessmentId);
  if (!data) notFound();
  const courseHref = `/${locale}/apprendre/${slug}`;
  const ar = locale === "ar";
  const assessmentTitle = ar ? data.assessment.titleAr : data.assessment.titleFr;
  return (
    <section className="course-assessment-room" data-course-room-title={assessmentTitle}>
      <Link className="course-room-back inline-flex items-center gap-1.5 min-h-11 text-sm font-semibold text-[var(--brand-primary)] hover:underline" href={courseHref}>
        <DirectionalIcon icon={ArrowLeft} size={16} />
        <span>{ar ? "العودة إلى الدورة" : locale === "en" ? "Back to course" : "Retour à la formation"}</span>
      </Link>
      <AssessmentPlayer
        locale={locale}
        data={data}
        courseHref={courseHref}
        learner={{
          id: session.user.id,
          email: session.user.email,
          name: session.user.name,
        }}
      />
    </section>
  );
}
