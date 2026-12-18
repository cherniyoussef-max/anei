import { notFound } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import {
  Users,
  User,
  CalendarDays,
  Mail,
  ArrowRight,
  Target,
  GraduationCap,
  BookOpen,
  Download,
  ShieldCheck,
  CheckCircle2,
  Clock,
  Video,
} from "lucide-react";
import { isLocale, formatMillimes } from "@/lib/i18n";
import type { Locale } from "@/types";
import { localizeCourseCategory, selectArabicNounForm } from "@/lib/arabic-locale";
import { getFirstName } from "@/lib/formatters";
import { getCourseVisual } from "@/lib/visuals";
import { ResourceTypeCover } from "@/components/resources/ResourceTypeCover";
import { DirectionalIcon } from "@/components/ui/Icon";
import { requireActivePersona } from "@/server/auth/session";
import {
  getLinkedStudentsForParent,
  getLinkedStudentsProgressForParent,
  getParentNonActiveLinkStates,
} from "@/server/queries/relationships";
import { isVerifiedParentLinkVerificationStatus } from "@/modules/relationships/domain/permissions";
import { getNextAppointmentForStudent } from "@/server/queries/appointments";
import {
  getLearnerCoursesPage,
  getLearnerResourcesPage,
} from "@/server/queries/account";
import {
  searchPublishedCourses,
  searchPublishedResources,
} from "@/server/queries/catalog";
import { PageHeader } from "@/components/shell/PageHeader";
import { PersonaPanel, PersonaPrimaryActionCard } from "@/modules/personas/components/PersonaPages";
import { SpaceStatRow } from "@/components/spaces/SpaceStatRow";
import { EmptyState } from "@/components/ui/EmptyState";
import { BookingNotifications } from "@/components/practitioner/BookingNotifications";
import { AddChildButton } from "@/components/parent/AddChildButton";
import { UnlinkChildButton } from "@/components/parent/UnlinkChildButton";
import { ParentLinkRequestsPanel } from "@/components/parent/ParentLinkRequestsPanel";

export const dynamic = "force-dynamic";

function localizeRelationship(raw: string | null | undefined, locale: Locale): string {
  const ar = locale === "ar";
  const key = (raw ?? "").trim().toUpperCase();
  const map: Record<string, { fr: string; ar: string }> = {
    MOTHER: { fr: "Mère", ar: "الأم" },
    FATHER: { fr: "Père", ar: "الأب" },
    GUARDIAN: { fr: "Tuteur légal", ar: "ولي الأمر" },
    TUTOR: { fr: "Tuteur", ar: "الوصي" },
    PARENT: { fr: "Parent", ar: "ولي" },
  };
  return map[key] ? (ar ? map[key].ar : map[key].fr) : raw || (ar ? "ولي" : "Parent");
}

function localizeResourceTypeLabel(raw: string | null | undefined, locale: Locale): string {
  const ar = locale === "ar";
  const key = (raw ?? "").trim().toLowerCase();
  const map: Record<string, { fr: string; ar: string }> = {
    guide: { fr: "Guide pratique", ar: "دليل عملي" },
    sheet: { fr: "Fiche pratique", ar: "بطاقة نشاط" },
    tool: { fr: "Outil", ar: "أداة" },
    manual: { fr: "Manuel", ar: "دليل مهني" },
    pdf: { fr: "Document PDF", ar: "ملف PDF" },
    checklist: { fr: "Grille d’observation", ar: "قائمة تحقق" },
  };
  return map[key] ? (ar ? map[key].ar : map[key].fr) : raw || (ar ? "مورد" : "Ressource");
}

export default async function ParentPortalPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const session = await requireActivePersona(locale, "PARENT");

  const [
    linkedStudents,
    nonActiveLinkStates,
    progressRows,
    enrolledCourses,
    purchasedResources,
    featuredCoursesData,
    featuredResourcesData,
  ] = await Promise.all([
    getLinkedStudentsForParent(session.user.id),
    getParentNonActiveLinkStates(session.user.id),
    getLinkedStudentsProgressForParent(session.user.id),
    getLearnerCoursesPage(session.user.id),
    getLearnerResourcesPage(session.user.id),
    searchPublishedCourses({ pageSize: 3, sort: "newest" }),
    searchPublishedResources({ pageSize: 3, sort: "newest" }),
  ]);

  const progressByStudent = new Map<
    string,
    { studentName: string; items: { title: string; progressPercent: number }[] }
  >();
  for (const row of progressRows) {
    const entry = progressByStudent.get(row.studentId) ?? {
      studentName: row.studentName,
      items: [],
    };
    if (!progressByStudent.has(row.studentId)) {
      progressByStudent.set(row.studentId, entry);
    }
    entry.items.push({
      title: ar ? row.courseTitleAr : row.courseTitleFr,
      progressPercent: row.progressPercent,
    });
  }

  const nextSessions = await Promise.all(
    linkedStudents.map(({ link, student }) =>
      getNextAppointmentForStudent(student.id, {
        includeVerifiedOnly: isVerifiedParentLinkVerificationStatus(link.verificationStatus),
      }),
    ),
  );
  const nextSessionByStudent = new Map(
    linkedStudents.map(({ student }, index) => [student.id, nextSessions[index]])
  );
  const verifiedChildrenCount = linkedStudents.filter(({ link }) =>
    isVerifiedParentLinkVerificationStatus(link.verificationStatus),
  ).length;
  const upcomingChildSession = nextSessions.find(Boolean) ?? null;

  const childCountLabelAr = selectArabicNounForm(linkedStudents.length, {
    singular: "ملف طفل واحد",
    dual: "ملفّي طفلين",
    plural: `${linkedStudents.length} ملفات أطفال`,
    many: `${linkedStudents.length} ملف طفل`,
  });

  const firstName = getFirstName(session.user.name, "ANEI");

  return (
    <div className="space-y-6">
      <BookingNotifications userId={session.user.id} locale={locale} workspace="requester" />
      <PageHeader
        locale={locale}
        eyebrow={ar ? "مساحة الوالدين · لوحة القيادة" : "Espace Famille · Vue d'ensemble"}
        title={ar ? `مرحبًا، ${firstName}` : `Bonjour, ${firstName}`}
        description={
          ar
            ? "تابع مسار أبنائك المرتبطين بحسابك، ملفاتهم التربوية (PPS)، وتكويناتك ومواردك التربوية."
            : "Suivez le parcours de vos enfants, leurs dossiers PPS, vos formations et vos ressources pratiques."
        }
        primaryAction={
          linkedStudents.length > 0 ? (
            <AddChildButton
              locale={locale}
              label={ar ? "إضافة طفل" : "Ajouter un enfant"}
            />
          ) : undefined
        }
      />

      {/* Primary Action Card */}
      {linkedStudents.length === 0 ? (
        <PersonaPrimaryActionCard
          icon={Users}
          eyebrow={ar ? "الإجراء ذو الأولوية" : "Action prioritaire"}
          title={ar ? "ربط حساب طفلك لتفعيل متابعته" : "Associer votre enfant pour activer son suivi"}
          description={
            ar
              ? "أضف ملف طفلك الآن لتفعيل خطته التربوية (PPS) وحجز المواعيد والتواصل مع فريق الأخصائيين."
              : "Associez le profil de votre enfant pour activer son dossier PPS, suivre ses séances et coordonner son équipe."
          }
          primaryNode={
            <AddChildButton
              locale={locale}
              label={ar ? "إضافة طفلي الأول" : "Associer mon premier enfant"}
            />
          }
          secondaryAction={{
            href: `/${locale}/parent/specialistes`,
            label: ar ? "البحث عن مختص" : "Trouver un spécialiste",
          }}
        />
      ) : (
        <PersonaPrimaryActionCard
          icon={upcomingChildSession ? CalendarDays : Target}
          eyebrow={ar ? "الإجراء ذو الأولوية" : "Action prioritaire"}
          title={
            upcomingChildSession
              ? ar
                ? `الموعد القادم مع ${upcomingChildSession.assigneeName}`
                : `Prochaine séance avec ${upcomingChildSession.assigneeName}`
              : ar
                ? `متابعة ${childCountLabelAr}`
                : linkedStudents.length === 1
                  ? "Suivre le dossier de votre enfant"
                  : `Suivre les dossiers de vos ${linkedStudents.length} enfants`
          }
          description={
            upcomingChildSession
              ? ar
                ? `${new Date(upcomingChildSession.appointment.startAt).toLocaleString("ar-TN", { dateStyle: "medium", timeStyle: "short" })} · افتح ملف الأبناء لمراجعة الملاحظات والتقارير.`
                : `Prévue le ${new Date(upcomingChildSession.appointment.startAt).toLocaleString("fr-TN", { dateStyle: "medium", timeStyle: "short" })} · Ouvrez vos dossiers pour préparer la séance.`
              : ar
                ? "راجع ملاحظات الجلسات، التقارير المشتركة، وتواصل مع الأخصائيين عبر المراسلة الآمنة."
                : "Consultez les observations récentes, les bilans partagés et échangez avec les spécialistes."
          }
          primaryAction={{
            href: `/${locale}/parent/enfants`,
            label: ar ? "ملفات الأبناء والمتابعة" : "Ouvrir mes enfants",
          }}
          secondaryAction={{
            href: `/${locale}/parent/specialistes`,
            label: ar ? "البحث عن مختص" : "Trouver un spécialiste",
          }}
        />
      )}

      {/* Key Metrics (zeros hidden when all 0; max 3 non-zero) */}
      <SpaceStatRow
        heading={ar ? "مؤشرات المتابعة" : "Indicateurs clés"}
        stats={[
          {
            key: "children",
            icon: Users,
            label: ar ? "الأبناء المرتبطون" : "Enfants liés",
            value: linkedStudents.length,
            href: `/${locale}/parent/enfants`,
          },
          {
            key: "pps",
            icon: Target,
            label: ar ? "الخطط التربوية (PPS)" : "Dossiers PPS actifs",
            value: verifiedChildrenCount,
            href: `/${locale}/parent/enfants`,
          },
          {
            key: "courses",
            icon: GraduationCap,
            label: ar ? "دوراتي المسجلة" : "Formations inscrites",
            value: enrolledCourses.length,
            href: `/${locale}/parent/formations`,
          },
          {
            key: "resources",
            icon: BookOpen,
            label: ar ? "الموارد والأدلة المقتناة" : "Ressources débloquées",
            value: purchasedResources.length,
            href: `/${locale}/parent/bibliotheque`,
          },
        ]}
        emptyHint={{
          text: ar
            ? "ستظهر هنا إحصاءات أبنائك ودوراتك بمجرد بدء المتابعة."
            : "Vos indicateurs de suivi apparaîtront ici dès que vous aurez lié un enfant ou rejoint une formation.",
          actionLabel: ar ? "تصفح التكوينات" : "Voir les formations",
          actionHref: `/${locale}/parent/formations`,
        }}
      />

      {/* Main Grid Layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column (8 cols) */}
        <div className="lg:col-span-8 space-y-6">
          {/* Section 1: Mes Enfants */}
          <PersonaPanel
            title={ar ? "أبنائي ومسار المتابعة" : "Mes enfants & suivi"}
            action={
              linkedStudents.length > 0 ? (
                <Link
                  className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-semibold text-[#2559D6] hover:text-[#1745B8]"
                  href={`/${locale}/parent/enfants`}
                >
                  {ar ? "عرض التفاصيل الكاملة" : "Voir tous les dossiers"}
                  <DirectionalIcon icon={ArrowRight} size={13} />
                </Link>
              ) : undefined
            }
          >
            {linkedStudents.length === 0 ? (
              <EmptyState
                locale={locale}
                icon="users"
                compact
                title={ar ? "لا يوجد طفل مرتبط بحسابك حالياً" : "Aucun enfant associé à votre compte"}
                description={
                  ar
                    ? "أضف ملف طفلك لتفعيل خطته التربوية (PPS)، متابعة حصص الدعم، والتواصل مع المختصين."
                    : "Associez le profil de votre enfant pour activer son Projet Personnalisé de Scolarisation (PPS) et coordonner son équipe."
                }
              />
            ) : (
              <ul className="space-y-3">
                {linkedStudents.map(({ link, student }) => {
                  const progress = progressByStudent.get(student.id);
                  const nextSession = nextSessionByStudent.get(student.id);
                  const isVerifiedLink = isVerifiedParentLinkVerificationStatus(link.verificationStatus);
                  return (
                    <li
                      key={link.id}
                      className="rounded-[12px] border border-[#DFE5EE] bg-white p-4 hover:border-[#2559D6]/40 transition-colors"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="flex h-10 w-10 flex-none items-center justify-center rounded-[10px] bg-[#EEF4FF] text-[#2559D6] font-semibold text-sm">
                            <User size={20} aria-hidden="true" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h4 className="font-semibold text-sm text-[#0B172A] truncate">
                                {student.name}
                              </h4>
                              <span className="rounded-full bg-[#EEF4FF] px-2.5 py-0.5 text-[11px] font-medium text-[#2559D6]">
                                {localizeRelationship(link.relationshipType, locale)}
                              </span>
                              {isVerifiedLink ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-medium text-[#14765A]">
                                  <CheckCircle2 size={11} aria-hidden="true" />
                                  {ar ? "PPS نشط" : "PPS Actif"}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800">
                                  <Clock size={11} aria-hidden="true" />
                                  {ar ? "رابط قديم · وصول محدود" : "Lien historique · Vérification requise"}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-xs text-[#68758A] break-all" dir="ltr">
                              {student.email}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 self-stretch sm:self-center">
                          <Link
                            href={`/${locale}/parent/enfants`}
                            className="inline-flex min-h-[44px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-[8px] bg-[#2559D6] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1745B8] active:scale-[0.97] transition-all duration-150"
                          >
                            <Target size={14} aria-hidden="true" />
                            <span>{ar ? "ملف PPS والمتابعة" : "Dossier PPS"}</span>
                          </Link>
                          <UnlinkChildButton
                            linkId={link.id}
                            childName={student.name}
                            locale={locale}
                          />
                        </div>
                      </div>

                      {(nextSession || (progress && progress.items.length > 0)) && (
                        <div className="mt-3.5 border-t border-[#DFE5EE] pt-3 text-xs text-[#68758A] space-y-1.5">
                          {nextSession ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[#0B172A] font-medium">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <CalendarDays size={14} className="text-[#2559D6]" aria-hidden="true" />
                                <span>{ar ? "الموعد القادم:" : "Prochaine séance :"}</span>
                                <span>
                                  {new Date(nextSession.appointment.startAt).toLocaleString(
                                    ar ? "ar-TN" : "fr-TN",
                                    { dateStyle: "medium", timeStyle: "short" }
                                  )}
                                </span>
                                <span>· {ar ? `مع ${nextSession.assigneeName}` : `avec ${nextSession.assigneeName}`}</span>
                              </div>
                              {nextSession.appointment.meetingUrl &&
                              /^https?:\/\//i.test(nextSession.appointment.meetingUrl) ? (
                                <a
                                  href={nextSession.appointment.meetingUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex min-h-[36px] items-center gap-1 text-xs font-semibold text-[#2559D6] hover:underline"
                                >
                                  <Video size={12} aria-hidden="true" />
                                  <span>{ar ? "رابط الجلسة" : "Rejoindre"}</span>
                                </a>
                              ) : null}
                            </div>
                          ) : null}

                          {progress && progress.items.length > 0 ? (
                            <div className="space-y-1.5 pt-1">
                              {progress.items.slice(0, 2).map((item, idx) => (
                                <div key={idx} className="flex items-center justify-between gap-2 text-xs">
                                  <span className="truncate max-w-[80%] text-[#334155]">{item.title}</span>
                                  <span className="font-semibold text-[#2559D6] tabular-nums" dir="ltr">
                                    {item.progressPercent}%
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </PersonaPanel>

          <ParentLinkRequestsPanel locale={locale} items={nonActiveLinkStates} />

          {/* Section 2: Formations Recommandées pour les Parents */}
          <PersonaPanel
            title={ar ? "دورات وورشات موجهة للأولياء" : "Formations & Ateliers pour parents"}
            action={
              <Link
                className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-semibold text-[#2559D6] hover:text-[#1745B8]"
                href={`/${locale}/parent/formations`}
              >
                {ar ? "عرض جميع الدورات" : "Voir tout le catalogue"}
                <DirectionalIcon icon={ArrowRight} size={13} />
              </Link>
            }
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {featuredCoursesData.items.map((c) => {
                const isEnrolled = enrolledCourses.some((e) => e.course.id === c.id);
                return (
                  <div
                    key={c.id}
                    className="flex flex-col justify-between overflow-hidden rounded-[12px] border border-[#DFE5EE] bg-white hover:border-[#2559D6]/40 transition-colors"
                  >
                    <div>
                      <div className="relative h-28 w-full overflow-hidden bg-[#F6F8FB]">
                        <Image
                          src={getCourseVisual(c.slug)}
                          alt=""
                          fill
                          sizes="(max-width: 639px) 100vw, (max-width: 1023px) 50vw, 240px"
                          className="object-cover"
                        />
                      </div>
                      <div className="p-4 pb-0">
                        <div className="flex items-center justify-between gap-2 text-[11px] mb-2 font-semibold">
                          <span className="rounded-md bg-[#EEF4FF] px-2 py-0.5 text-[#2559D6]">
                            {localizeCourseCategory(c.category, locale)}
                          </span>
                          {isEnrolled ? (
                            <span className="text-[#14765A]">{ar ? "مسجل" : "Inscrit"}</span>
                          ) : (
                            <span className="text-[#0B172A] tabular-nums" dir="ltr">
                              {formatMillimes(c.priceMillimes, locale)}
                            </span>
                          )}
                        </div>
                        <h4 className="font-semibold text-xs text-[#0B172A] line-clamp-2 leading-snug">
                          {ar ? c.titleAr : c.titleFr}
                        </h4>
                        <p className="mt-1 text-[11px] text-[#68758A] line-clamp-2 leading-relaxed">
                          {ar ? c.summaryAr : c.summaryFr}
                        </p>
                      </div>
                    </div>

                    <div className="px-4 pb-3 pt-2.5 mt-3 border-t border-[#DFE5EE] flex items-center justify-between gap-2">
                      {c.durationMinutes ? (
                        <span className="flex items-center gap-1 text-[11px] text-[#68758A] tabular-nums">
                          <Clock size={12} className="text-[#2559D6]" aria-hidden="true" />
                          <span><bdi dir="ltr">{Math.round(c.durationMinutes / 60)}</bdi> {ar ? "ساعة" : "h"}</span>
                        </span>
                      ) : <span />}
                      <Link
                        href={`/${locale}/parent/formations`}
                        className="inline-flex min-h-[44px] items-center gap-1 text-xs font-semibold text-[#2559D6] hover:text-[#1745B8]"
                      >
                        <span>{isEnrolled ? (ar ? "متابعة" : "Continuer") : (ar ? "تفاصيل" : "Découvrir")}</span>
                        <DirectionalIcon icon={ArrowRight} size={12} />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          </PersonaPanel>

          {/* Section 3: Bibliothèque & Outils */}
          <PersonaPanel
            title={ar ? "المكتبة التربوية وأدوات المرافقة" : "Bibliothèque & Guides pratiques"}
            action={
              <Link
                className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-semibold text-[#2559D6] hover:text-[#1745B8]"
                href={`/${locale}/parent/bibliotheque`}
              >
                {ar ? "استكشاف المكتبة" : "Accéder à la bibliothèque"}
                <DirectionalIcon icon={ArrowRight} size={13} />
              </Link>
            }
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {featuredResourcesData.items.map((r) => {
                const isOwned = purchasedResources.some((p) => p.resource.id === r.id);
                return (
                  <div
                    key={r.id}
                    className="flex flex-col justify-between rounded-[12px] border border-[#DFE5EE] bg-white p-4 hover:border-[#2559D6]/40 transition-colors"
                  >
                    <div>
                      <div className="mb-2.5">
                        <ResourceTypeCover
                          type={r.type}
                          label={localizeResourceTypeLabel(r.type, locale)}
                          variant="inline"
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] mb-2 font-semibold">
                        <span className="rounded-md bg-[#EEF4FF] px-2 py-0.5 text-[#2559D6]">
                          {localizeResourceTypeLabel(r.type, locale)}
                        </span>
                        {isOwned ? (
                          <span className="text-[#14765A]">{ar ? "متاح للتحميل" : "Débloqué"}</span>
                        ) : (
                          <span className="text-[#0B172A] tabular-nums" dir="ltr">
                            {formatMillimes(r.priceMillimes, locale)}
                          </span>
                        )}
                      </div>
                      <h4 className="font-semibold text-xs text-[#0B172A] line-clamp-2 leading-snug">
                        {ar ? r.titleAr : r.titleFr}
                      </h4>
                      <p className="mt-1 text-[11px] text-[#68758A] line-clamp-2 leading-relaxed">
                        {ar ? r.descriptionAr : r.descriptionFr}
                      </p>
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-[#DFE5EE] flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[#68758A] truncate">
                        {r.audienceAr && ar ? r.audienceAr : r.audienceFr}
                      </span>
                      {isOwned ? (
                        <a
                          href={`/api/resources/${r.id}/download`}
                          download
                          className="inline-flex min-h-[44px] shrink-0 items-center gap-1 text-xs font-semibold text-[#14765A] hover:underline"
                        >
                          <Download size={12} aria-hidden="true" />
                          <span>{ar ? "تحميل" : "Télécharger"}</span>
                        </a>
                      ) : (
                        <Link
                          href={`/${locale}/parent/bibliotheque`}
                          className="inline-flex min-h-[44px] shrink-0 items-center gap-1 text-xs font-semibold text-[#2559D6] hover:text-[#1745B8]"
                        >
                          <span>{ar ? "اقتناء" : "Acheter"}</span>
                          <DirectionalIcon icon={ArrowRight} size={12} />
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </PersonaPanel>
        </div>

        {/* Right Column (4 cols) */}
        <div className="lg:col-span-4 space-y-6">
          {/* Panel: Accompagnement & Spécialistes */}
          <PersonaPanel
            title={ar ? "فريق المتابعة والتأهيل" : "Accompagnement & spécialistes"}
            action={
              <Link
                className="inline-flex min-h-[44px] items-center gap-1 text-xs font-semibold text-[var(--brand-primary)] hover:underline"
                href={`/${locale}/parent/specialistes`}
              >
                {ar ? "الدليل" : "Annuaire"}
                <DirectionalIcon icon={ArrowRight} size={12} />
              </Link>
            }
          >
            <p className="text-xs text-[#64748B] leading-relaxed">
              {ar
                ? "تواصل مع أخصائيي النطق، العلاج الحركي، ومرافقي الدمج المدرسي (AVS) المعتمدين لمتابعة تطور طفلك."
                : "Consultez l'annuaire des professionnels certifiés ANEI, échangez via la messagerie sécurisée et suivez les séances."}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link
                href={`/${locale}/parent/specialistes`}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[var(--brand-primary)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--brand-primary-hover)] transition shadow-xs"
              >
                <span>{ar ? "البحث عن مختص" : "Trouver un spécialiste"}</span>
              </Link>
              <Link
                href={`/${locale}/parent/messages`}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] transition"
              >
                <span>{ar ? "الرسائل" : "Messagerie"}</span>
              </Link>
            </div>
          </PersonaPanel>

          {/* Panel: Engagement Qualité & Droits */}
          <PersonaPanel title={ar ? "ميثاق الجودة والمتابعة" : "Garantie & accompagnement"}>
            <div className="space-y-3 text-xs text-[#64748B]">
              <div className="flex items-start gap-2.5">
                <ShieldCheck size={16} className="text-[var(--brand-primary)] flex-none mt-0.5" />
                <p>
                  {ar
                    ? "بيانات طفلك وملاحظات الحصص محمية بالكامل وتخضع للسرية المهنية."
                    : "Les données de votre enfant et les comptes-rendus sont strictement protégés et confidentiels."}
                </p>
              </div>
              <div className="flex items-start gap-2.5">
                <Target size={16} className="text-[var(--brand-primary)] flex-none mt-0.5" />
                <p>
                  {ar
                    ? "الخطة التربوية الفردية تتوافق مع المعايير الدولية GEVA-Sco والتكيفات المدرسية."
                    : "Le projet personnalisé s'appuie sur le référentiel GEVA-Sco et les adaptations scolaires reconnues."}
                </p>
              </div>
            </div>
          </PersonaPanel>

          {/* Panel: Contact Support */}
          <PersonaPanel title={ar ? "بحاجة إلى مساعدة؟" : "Besoin d'aide ?"}>
            <p className="text-xs text-[#64748B] leading-relaxed">
              {ar
                ? "فريق أكاديمية أني مستعد للإجابة عن أسئلتكم ومساعدتكم في كل خطوة لدعم طفلكم."
                : "L'équipe ANEI reste disponible pour vous accompagner dans la constitution du dossier ou le choix des spécialistes."}
            </p>
            <Link
              className="mt-3.5 inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[var(--brand-primary)] px-3.5 py-2 text-xs font-semibold text-[var(--brand-primary)] transition hover:bg-[var(--brand-primary)] hover:text-white"
              href={`/${locale}/contact`}
            >
              <Mail size={14} />
              <span>{ar ? "التواصل مع الفريق" : "Contacter l'équipe"}</span>
            </Link>
          </PersonaPanel>
        </div>
      </div>
    </div>
  );
}
