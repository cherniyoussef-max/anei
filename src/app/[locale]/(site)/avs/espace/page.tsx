import { notFound } from "next/navigation";
import { Users, User, CalendarDays, Mail, ClipboardCheck } from "lucide-react";
import { and, desc, eq, ne } from "drizzle-orm";
import { isLocale } from "@/lib/i18n";
import { selectArabicNounForm } from "@/lib/arabic-locale";
import { getFirstName } from "@/lib/formatters";
import { requireActivePersona } from "@/server/auth/session";
import { getAssignedStudentsForAvs } from "@/server/queries/relationships";
import { getUpcomingAppointmentsForAssignee } from "@/server/queries/appointments";
import { getPractitionerProfile } from "@/server/practitioners/profile";
import { isPractitionerPendingBookingStatus } from "@/server/practitioners/availability-math";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/shell/PageHeader";
import { SpaceStatRow } from "@/components/spaces/SpaceStatRow";
import { PersonaPanel, PersonaPrimaryActionCard, PersonaRow } from "@/modules/personas/components/PersonaPages";
import { db } from "@/server/db";
import { avsBookingRequests } from "@/server/db/schema";
import { BookingNotifications } from "@/components/practitioner/BookingNotifications";
import { AvsDashboardManager } from "@/components/interactive/AvsDashboardManager";

export default async function AvsPortalPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const session = await requireActivePersona(locale, "AVS");

  const [assignedStudents, upcomingAppointments, publicProfile] = await Promise.all([
    getAssignedStudentsForAvs(session.user.id),
    getUpcomingAppointmentsForAssignee(session.user.id),
    getPractitionerProfile({ userId: session.user.id, directoryType: "AVS" }),
  ]);

  const bookingRequests = publicProfile
    ? await db
        .select()
        .from(avsBookingRequests)
        .where(and(eq(avsBookingRequests.avsProfileId, publicProfile.id), ne(avsBookingRequests.status, "AWAITING_PAYMENT")))
        .orderBy(desc(avsBookingRequests.createdAt))
    : [];

  const pendingBookingsCount = bookingRequests.filter((b) => isPractitionerPendingBookingStatus(b.status)).length;

  const pendingBookingLabelAr = selectArabicNounForm(pendingBookingsCount, {
    singular: "طلب موعد واحد",
    dual: "طلبي موعد",
    plural: `${pendingBookingsCount} طلبات مواعيد`,
    many: `${pendingBookingsCount} طلب موعد`,
  });

  const firstName = getFirstName(session.user.name, "ANEI");

  return (
    <div className="space-y-6">
      <PageHeader
        locale={locale}
        eyebrow={ar ? "مساحة مرافق الحياة المدرسية" : "Espace AVS"}
        title={ar ? `مرحبًا، ${firstName}` : `Bonjour, ${firstName}`}
        description={
          ar
            ? "لوحة التحكم الخاصة بك: إدارة طلبات المواعيد من الأولياء، وتحيين ملفك في الدليل العام، ومتابعة التلاميذ."
            : "Votre tableau de bord : gestion des demandes de rendez-vous des parents, mise à jour de votre profil dans l'annuaire, et suivi des élèves."
        }
      />

      <PersonaPrimaryActionCard
        icon={pendingBookingsCount > 0 ? Mail : ClipboardCheck}
        eyebrow={ar ? "الإجراء ذو الأولوية" : "Action prioritaire"}
        title={
          pendingBookingsCount > 0
            ? ar
              ? `معالجة ${pendingBookingLabelAr}`
              : pendingBookingsCount === 1
                ? "Traiter 1 demande de rendez-vous"
                : `Traiter ${pendingBookingsCount} demandes de rendez-vous`
            : ar
              ? "إدارة التوافر وملفك في الدليل العام"
              : "Mettre à jour vos disponibilités et votre fiche annuaire"
        }
        description={
          pendingBookingsCount > 0
            ? ar
              ? "أولياء الأمور ينتظرون ردك لتأكيد مواعيدهم المدرسية."
              : "Des familles attendent votre réponse pour confirmer leur créneau d'accompagnement."
            : ar
              ? "حافظ على تحديث جدول التوافر ومجالات التدخل لتسهيل تواصل العائلات معك."
              : "Maintenez vos créneaux et informations de contact à jour pour rester visible auprès des familles."
        }
        primaryAction={{
          href: pendingBookingsCount > 0 ? "#avs-booking-manager" : `/${locale}/avs/espace/disponibilites`,
          label:
            pendingBookingsCount > 0
              ? ar ? "مراجعة الطلبات" : "Gérer les demandes"
              : ar ? "تنظيم التوافر" : "Configurer mes disponibilités",
        }}
        secondaryAction={{
          href: `/${locale}/avs`,
          label: ar ? "عرض الدليل العام" : "Voir l'annuaire public",
        }}
      />

      <SpaceStatRow
        heading={ar ? "مؤشرات النشاط" : "Indicateurs clés"}
        stats={[
          {
            key: "bookings",
            icon: Mail,
            label: ar ? "طلبات المواعيد الواردة" : "Demandes de RDV",
            value: bookingRequests.length,
            sub:
              pendingBookingsCount > 0
                ? ar
                  ? `${pendingBookingsCount} بانتظار الرد`
                  : `${pendingBookingsCount} en attente`
                : undefined,
            href: "#avs-booking-manager",
          },
          {
            key: "students",
            icon: Users,
            label: ar ? "المتعلمون المسندون" : "Apprenants attribués",
            value: assignedStudents.length,
          },
          {
            key: "appointments",
            icon: CalendarDays,
            label: ar ? "المواعيد القادمة" : "Prochains rendez-vous",
            value: upcomingAppointments.length,
          },
        ]}
        emptyHint={{
          text: ar
            ? "حدّث ملفك المهني وجدول توافرك لاستقبال أول طلبات العائلات."
            : "Complétez votre fiche et vos disponibilités pour recevoir vos premières demandes.",
          actionLabel: ar ? "تحديث التوافر" : "Mes disponibilités",
          actionHref: `/${locale}/avs/espace/disponibilites`,
        }}
      />

      <BookingNotifications userId={session.user.id} locale={locale} workspace="avs" />

      <div id="avs-booking-manager" className="scroll-mt-20">
        <AvsDashboardManager
          locale={locale}
          profile={publicProfile ?? null}
          bookings={bookingRequests}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <PersonaPanel title={ar ? "المتعلمون المسندون رسميًا" : "Apprenants attribués"}>
            {assignedStudents.length === 0 ? (
              <EmptyState
                locale={locale}
                icon={Users}
                compact
                title={ar ? "لا يوجد متعلم مسند بعد" : "Aucun apprenant attribué pour le moment"}
                description={
                  ar
                    ? "لا يوجد متعلم مسند إليك حاليًا. تأكد من اكتمال ملفك في الدليل."
                    : "Aucun apprenant ne vous est encore attribué. Vérifiez que votre fiche annuaire est bien complète."
                }
                action={{ href: "#avs-booking-manager", label: ar ? "تحديث ملفي" : "Vérifier ma fiche" }}
              />
            ) : (
              <ul>
                {assignedStudents.map(({ assignment, student }) => (
                  <PersonaRow
                    key={assignment.id}
                    icon={User}
                    title={student.name}
                    meta={`${ar ? "مرافقة منذ" : "Accompagnement depuis"} ${new Date(assignment.startDate).toLocaleDateString(ar ? "ar-TN" : "fr-TN", { dateStyle: "medium" })}`}
                  />
                ))}
              </ul>
            )}
          </PersonaPanel>
        </div>

        <div className="lg:col-span-5">
          <PersonaPanel title={ar ? "المواعيد البيداغوجية" : "Prochains rendez-vous"}>
            {upcomingAppointments.length === 0 ? (
              <EmptyState
                locale={locale}
                icon={CalendarDays}
                compact
                title={ar ? "لا يوجد موعد قريب" : "Aucun rendez-vous à venir"}
                description={
                  ar ? "ستظهر هنا المواعيد المؤكدة القادمة." : "Vos prochains rendez-vous confirmés apparaîtront ici."
                }
                action={{
                  href: `/${locale}/avs/espace/profil`,
                  label: ar ? "ملفي والأمان" : "Mon profil et sécurité",
                }}
              />
            ) : (
              <ul>
                {upcomingAppointments.map(({ appointment, contact }) => (
                  <PersonaRow
                    key={appointment.id}
                    icon={CalendarDays}
                    title={`${contact.firstName} ${contact.lastName}`}
                    meta={new Date(appointment.startAt).toLocaleString(ar ? "ar-TN" : "fr-TN", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  />
                ))}
              </ul>
            )}
          </PersonaPanel>
        </div>
      </div>
    </div>
  );
}

