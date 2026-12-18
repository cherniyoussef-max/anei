import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, CheckCircle2, Clock, Compass, GraduationCap, Route } from "lucide-react";
import { isLocale } from "@/lib/i18n";
import { selectArabicNounForm } from "@/lib/arabic-locale";
import { requireLearnerSpaceAccess } from "@/server/auth/session";
import { listLearnerTracks } from "@/server/tracks/service";
import { LearnerEmptyState, LearnerPageHeader } from "@/components/student/LearnerPages";
import { DirectionalIcon } from "@/components/ui/Icon";

export const dynamic = "force-dynamic";

type FieldFilter = "all" | "AVS" | "SPECIALIST";

export default async function LearnerTracksPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ field?: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireLearnerSpaceAccess(locale, {
    targetPath: `/${locale}/dashboard/parcours`,
  });
  const ar = locale === "ar";
  const query = await searchParams;
  const fieldFilter: FieldFilter =
    query.field === "AVS" ? "AVS" : query.field === "SPECIALIST" ? "SPECIALIST" : "all";

  const tracks = await listLearnerTracks(session.user.id);
  const filtered =
    fieldFilter === "all" ? tracks : tracks.filter((t) => t.field === fieldFilter);

  return (
    <div className="learner-page space-y-6">
      <LearnerPageHeader
        title={ar ? "مساري المهني" : "Mon parcours"}
        description={
          ar
            ? "اختر مسارًا تأهيليًا متكاملًا يجمع بين الدورات المعتمدة وساعات التدريب العملي والامتحان النهائي."
            : "Suivez un parcours structuré combinant formations certifiantes, heures pratiques supervisées et examen final."
        }
        action={
          <Link className="student-secondary-action" href={`/${locale}/dashboard`}>
            {ar ? "العودة إلى لوحة التحكم" : "Tableau de bord"}
          </Link>
        }
      />

      <nav
        className="inline-flex w-fit flex-wrap gap-1 rounded-xl border border-[#DFE5EE] bg-white p-1"
        aria-label={ar ? "تصفية المسارات" : "Filtrer les parcours"}
      >
        {(
          [
            ["all", ar ? "كل المسارات" : "Tous les parcours", tracks.length],
            [
              "AVS",
              ar ? "مرافق التلميذ (AVS)" : "AVS",
              tracks.filter((t) => t.field === "AVS").length,
            ],
            [
              "SPECIALIST",
              ar ? "مختص" : "Spécialiste",
              tracks.filter((t) => t.field === "SPECIALIST").length,
            ],
          ] as Array<[FieldFilter, string, number]>
        ).map(([value, label, count]) => (
          <Link
            key={value}
            href={
              value === "all"
                ? `/${locale}/dashboard/parcours`
                : `/${locale}/dashboard/parcours?field=${value}`
            }
            aria-current={fieldFilter === value ? "page" : undefined}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold transition ${
              fieldFilter === value
                ? "bg-[#0B172A] text-white"
                : "text-[#68758A] hover:text-[#0B172A]"
            }`}
          >
            <span>{label}</span>
            <span dir="ltr">({count})</span>
          </Link>
        ))}
      </nav>

      {filtered.length === 0 ? (
        <LearnerEmptyState
          icon={Route}
          title={ar ? "لا توجد مسارات منشورة حاليًا" : "Aucun parcours publié pour le moment"}
          body={
            ar
              ? "سيتم نشر المسارات المهنية قريبًا. يمكنك متابعة دوراتك الفردية في الأثناء."
              : "Les parcours métiers seront publiés prochainement. Vous pouvez continuer vos formations individuelles."
          }
          action={{
            href: `/${locale}/dashboard/formations`,
            label: ar ? "عرض دوراتي" : "Voir mes formations",
          }}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {filtered.map((item) => {
            const title = ar ? item.titleAr : item.titleFr;
            const summary = ar ? item.summaryAr : item.summaryFr;
            const totalCourses = item.requiredCoursesCount + item.optionalCoursesRequiredCount;
            return (
              <article
                key={item.id}
                className="flex flex-col justify-between gap-4 rounded-2xl border border-[#DFE5EE] bg-white p-5 sm:p-6 shadow-2xs"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F0F6FF] px-3 py-1 text-xs font-semibold text-[#2559D6]">
                      <Compass size={13} aria-hidden="true" />
                      {item.field === "AVS"
                        ? ar
                          ? "AVS"
                          : "AVS"
                        : ar
                          ? `مختص${item.specialistCategory ? ` · ${item.specialistCategory}` : ""}`
                          : `Spécialiste${item.specialistCategory ? ` · ${item.specialistCategory}` : ""}`}
                    </span>
                    {item.progress.completed ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#EAF6F1] px-2.5 py-1 text-xs font-semibold text-[#14765A]">
                        <CheckCircle2 size={13} aria-hidden="true" />
                        {ar ? "مكتمل 100%" : "Validé 100 %"}
                      </span>
                    ) : item.enrolled ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#F1F4F8] px-2.5 py-1 text-xs font-semibold text-[#2D3A4F]">
                        <bdi dir="ltr">{item.progress.progressPercent}%</bdi>
                      </span>
                    ) : null}
                  </div>

                  <h2 className="text-lg sm:text-xl font-bold text-[#0B172A]">{title}</h2>
                  {summary ? (
                    <p className="text-sm text-[#68758A] leading-relaxed line-clamp-3">
                      {summary}
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-3 text-xs text-[#2D3A4F]">
                    <span className="inline-flex items-center gap-1.5">
                      <GraduationCap size={14} className="text-[#2559D6]" aria-hidden="true" />
                      {ar ? (
                        <>
                          <bdi dir="ltr">{totalCourses}</bdi>{" "}
                          {selectArabicNounForm(totalCourses, {
                            singular: "دورة",
                            dual: "دورتان",
                            plural: "دورات",
                            many: "دورة",
                          })}
                        </>
                      ) : (
                        `${totalCourses} formation(s)`
                      )}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Clock size={14} className="text-[#2559D6]" aria-hidden="true" />
                      {ar ? (
                        <>
                          <bdi dir="ltr">{item.practicalHoursRequired}</bdi>{" "}
                          {selectArabicNounForm(item.practicalHoursRequired, {
                            singular: "ساعة تدريب",
                            dual: "ساعتان تدريب",
                            plural: "ساعات تدريب",
                            many: "ساعة تدريب",
                          })}
                        </>
                      ) : (
                        `${item.practicalHoursRequired} h pratiques`
                      )}
                    </span>
                  </div>

                  {item.enrolled ? (
                    <div className="space-y-1.5 pt-1">
                      <div
                        className="h-2 w-full overflow-hidden rounded-full bg-[#F1F4F8]"
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={item.progress.progressPercent}
                        aria-label={ar ? `التقدم في ${title}` : `Progression : ${title}`}
                      >
                        <div
                          className="h-full rounded-full bg-[#2559D6]"
                          style={{ inlineSize: `${item.progress.progressPercent}%` }}
                        />
                      </div>
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#F1F4F8]">
                  <Link
                    href={`/${locale}/dashboard/parcours/${item.slug}`}
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#2559D6] px-4 py-2 text-xs sm:text-sm font-semibold text-white transition hover:bg-[#1745B8]"
                  >
                    <span>
                      {item.progress.completed
                        ? ar
                          ? "عرض خارطة المسار"
                          : "Voir le parcours"
                        : item.enrolled
                          ? ar
                            ? "متابعة المسار"
                            : "Continuer le parcours"
                          : ar
                            ? "عرض خارطة الطريق"
                            : "Découvrir la feuille de route"}
                    </span>
                    <DirectionalIcon icon={ArrowRight} size={15} />
                  </Link>

                  {item.progress.completed ? (
                    <Link
                      href={`/${locale}/candidature`}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[#14765A]/40 bg-[#EAF6F1] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#14765A] transition hover:opacity-90"
                    >
                      <span>{ar ? "تقديم الطلب" : "Postuler"}</span>
                      <DirectionalIcon icon={ArrowRight} size={14} />
                    </Link>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
