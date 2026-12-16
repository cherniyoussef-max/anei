import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, BookOpen, Calendar, Clock, Globe, Video } from "lucide-react";
import { isLocale } from "@/lib/i18n";
import { requireUser } from "@/server/auth/session";
import { getLiveSessionsForLearner } from "@/server/queries/live";
import { PageHeader } from "@/components/shell/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { DirectionalIcon } from "@/components/ui/Icon";

export const dynamic = "force-dynamic";

export default async function LearnerLiveSessionsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const session = await requireUser(locale);
  const liveSessions = await getLiveSessionsForLearner(session.user.id);
  const ar = locale === "ar";

  const liveNow = liveSessions.filter((s) => s.status === "LIVE_NOW");
  const upcoming = liveSessions.filter((s) => s.status === "SCHEDULED");
  const ended = liveSessions.filter((s) => s.status === "ENDED");

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <PageHeader
        locale={locale}
        eyebrow={ar ? "الجلسات التفاعلية" : "Directs & mentorat"}
        title={ar ? "الندوات واللقاءات المباشرة" : "Directs & Webinaires en Direct"}
        description={
          ar
            ? "شارك في الجلسات التفاعلية المباشرة، وحصص الأسئلة والأجوبة مع مؤطري ومختصي منصة ANEI."
            : "Participez aux ateliers en direct, sessions de mentorat et webinaires thématiques animés par nos experts."
        }
        secondaryAction={{
          label: ar ? "دوراتي" : "Mes formations",
          href: `/${locale}/dashboard/formations`,
        }}
      />

      {liveNow.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <span className="flex h-3 w-3 relative" aria-hidden="true">
              <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-3 w-3 bg-[#B91C1C]" />
            </span>
            <h2 className="text-base font-bold text-[#B91C1C]">
              {ar ? "جلسات تبث الآن مباشرة" : "En direct maintenant"}
            </h2>
          </div>

          <div className="grid gap-4">
            {liveNow.map((item) => (
              <div
                key={item.id}
                className="rounded-[12px] border-2 border-[#B91C1C] bg-white p-5 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-[#B91C1C] px-2.5 py-0.5 text-[11px] font-bold text-white inline-flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-white" />
                      <span>{ar ? "مباشر" : "Live"}</span>
                    </span>
                    <span className="text-xs font-semibold text-[#2559D6] inline-flex items-center gap-1">
                      {item.scope === "GLOBAL_WEBINAR" ? (
                        <>
                          <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{ar ? "ندوة عامة لجميع المتعلمين" : "Webinaire global plateforme"}</span>
                        </>
                      ) : (
                        <>
                          <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{ar ? (item.courseTitleAr || "خاص بالدورة") : (item.courseTitleFr || "Lié à une formation")}</span>
                        </>
                      )}
                    </span>
                  </div>

                  <h3 className="text-lg font-bold text-[#0B172A]">
                    {ar ? item.titleAr : item.titleFr}
                  </h3>

                  {item.descriptionFr && (
                    <p className="text-xs text-[#68758A] line-clamp-2 max-w-xl">
                      {ar ? item.descriptionAr : item.descriptionFr}
                    </p>
                  )}
                </div>

                <Link
                  href={`/${locale}/learning/live/${item.id}`}
                  className="min-h-[44px] w-full sm:w-auto justify-center rounded-[8px] bg-[#B91C1C] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#991B1B] transition-all duration-150 active:scale-[0.97] inline-flex items-center gap-2"
                >
                  <span>{ar ? "دخول القاعة الآن" : "Rejoindre la salle"}</span>
                  <DirectionalIcon icon={ArrowRight} size={15} />
                </Link>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-base font-bold text-[#0B172A]">
          {ar ? "الجلسات والندوات القادمة" : "Sessions programmées"}
        </h2>

        {upcoming.length === 0 ? (
          <EmptyState
            locale={locale}
            icon={Video}
            compact
            title={ar ? "لا توجد جلسات مباشرة مبرمجة حاليًا" : "Aucune session programmée pour le moment"}
            description={
              ar
                ? "ستظهر هنا اللقاءات التفاعلية والندوات المباشرة فور برمجتها ضمن مساراتك."
                : "Les webinaires et séances interactives apparaîtront ici dès leur planification."
            }
            action={{
              label: ar ? "متابعة دوراتي" : "Voir mes formations",
              href: `/${locale}/dashboard/formations`,
            }}
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {upcoming.map((item) => (
              <div
                key={item.id}
                className="rounded-[12px] border border-[#DFE5EE] bg-white p-5 flex flex-col justify-between hover:border-[#2559D6]/40 transition-colors"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-[#68758A]">
                    <span className="font-semibold text-[#2559D6]">
                      {item.provider === "GOOGLE_MEET" ? "Google Meet" : item.provider}
                    </span>
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Clock size={13} aria-hidden="true" />
                      <span dir="ltr">{item.durationMinutes} min</span>
                    </span>
                  </div>

                  <h3 className="text-base font-bold text-[#0B172A] line-clamp-2">
                    {ar ? item.titleAr : item.titleFr}
                  </h3>

                  <p className="text-xs text-[#68758A] line-clamp-2">
                    {ar ? item.descriptionAr : item.descriptionFr}
                  </p>
                </div>

                <div className="mt-4 pt-3 border-t border-[#DFE5EE] flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[#475569] inline-flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-[#68758A]" aria-hidden="true" />
                    <span>
                      {new Date(item.scheduledStartAt).toLocaleDateString(ar ? "ar-TN" : "fr-FR", {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </span>

                  <Link
                    href={`/${locale}/learning/live/${item.id}`}
                    className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold text-[#2559D6] hover:text-[#1745B8]"
                  >
                    <span>{ar ? "تفاصيل القاعة" : "Voir la salle"}</span>
                    <DirectionalIcon icon={ArrowRight} size={14} />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {ended.length > 0 && (
        <section className="space-y-3 pt-4 border-t border-[#DFE5EE]">
          <h2 className="text-base font-bold text-[#475569]">
            {ar ? "جلسات سابقة" : "Sessions passées"}
          </h2>

          <div className="grid gap-2">
            {ended.slice(0, 5).map((item) => (
              <div
                key={item.id}
                className="rounded-[12px] border border-[#DFE5EE] bg-[#F6F8FB] p-3.5 flex items-center justify-between gap-3 text-xs text-[#68758A]"
              >
                <div className="min-w-0">
                  <strong className="text-[#0B172A] font-semibold block text-sm truncate">
                    {ar ? item.titleAr : item.titleFr}
                  </strong>
                  <span>
                    {new Date(item.scheduledStartAt).toLocaleDateString(ar ? "ar-TN" : "fr-FR", {
                      day: "numeric",
                      month: "long",
                      year: "numeric",
                    })}
                  </span>
                </div>

                <span className="shrink-0 rounded-full bg-white border border-[#DFE5EE] px-2.5 py-1 text-[11px] font-medium text-[#475569]">
                  {ar ? "انتهت" : "Terminée"}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
