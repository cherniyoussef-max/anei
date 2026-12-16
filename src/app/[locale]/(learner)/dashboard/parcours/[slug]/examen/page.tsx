import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AssessmentPlayer } from "@/components/learning/AssessmentPlayer";
import { isLocale } from "@/lib/i18n";
import { requireLearnerSpaceAccess } from "@/server/auth/session";
import { getLearnerTrackExamContext } from "@/server/tracks/service";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function TrackExamPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireLearnerSpaceAccess(locale, {
    targetPath: `/${locale}/dashboard/parcours/${slug}/examen`,
  });

  const context = await getLearnerTrackExamContext(session.user.id, slug);
  if (!context) notFound();

  const roadmapHref = `/${locale}/dashboard/parcours/${slug}`;
  if (context.kind === "locked") {
    redirect(roadmapHref);
  }

  const ar = locale === "ar";
  return (
    <section className="course-assessment-room">
      <Link className="course-room-back" href={roadmapHref}>
        {ar ? "العودة إلى خارطة المسار" : "Retour à la feuille de route"}
      </Link>
      <AssessmentPlayer
        locale={locale}
        data={context.playerData}
        courseHref={roadmapHref}
        learner={{
          id: session.user.id,
          email: session.user.email,
          name: session.user.name,
        }}
        startAttemptUrl={`/api/tracks/${context.detail.track.id}/exam/attempts`}
        submitAttemptBaseUrl="/api/tracks/exam-attempts"
        backLabel={ar ? "العودة إلى خارطة المسار" : "Retour à la feuille de route"}
        passedNotice={
          ar
            ? "تهانينا! لقد اجتزت امتحان المسار بنجاح وأصبح بإمكانك الآن تقديم طلب الاعتماد."
            : "Félicitations ! Vous avez réussi l’examen final du parcours. Vous pouvez maintenant déposer votre candidature."
        }
        postPassAction={{
          href: `/${locale}/candidature`,
          label: ar ? "تقديم طلب الاعتماد" : "Postuler",
        }}
      />
    </section>
  );
}
