import { notFound } from "next/navigation";
import { Users, User, CalendarDays, Mail, ClipboardCheck } from "lucide-react";
import { and, desc, eq } from "drizzle-orm";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { getAssignedStudentsForAvs } from "@/server/queries/relationships";
import { getUpcomingAppointmentsForAssignee } from "@/server/queries/appointments";
import { getAvsProfileForUser } from "@/server/services/persona-profiles";
import { LearnerEmptyState } from "@/components/student/LearnerPages";
import { PersonaMetricCard, PersonaPanel, PersonaPrimaryActionCard, PersonaRow } from "@/modules/personas/components/PersonaPages";
import { db } from "@/server/db";
import { avsBookingRequests, avsProfiles } from "@/server/db/schema";
import { BookingNotifications } from "@/components/practitioner/BookingNotifications";
import { AvsDashboardManager } from "@/components/interactive/AvsDashboardManager";

export default async function AvsPortalPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const session = await requireActivePersona(locale, "AVS");

  const [assignedStudents, upcomingAppointments, _profile, [publicProfile]] = await Promise.all([
    getAssignedStudentsForAvs(session.user.id),
    getUpcomingAppointmentsForAssignee(session.user.id),
    getAvsProfileForUser(session.user.id),
    db.select().from(avsProfiles).where(and(eq(avsProfiles.userId, session.user.id), eq(avsProfiles.directoryType, "AVS"))).limit(1),
  ]);

  const bookingRequests = publicProfile
    ? await db
        .select()
        .from(avsBookingRequests)
        .where(eq(avsBookingRequests.avsProfileId, publicProfile.id))
        .orderBy(desc(avsBookingRequests.createdAt))
    : [];

  const pendingBookingsCount = bookingRequests.filter(
    (b) => b.status === "PENDING" || b.status === "AWAITING_PRACTITIONER_CONFIRMATION",
  ).length;

  return (
    <div className="space-y-6">
      <div>
        <span className="text-xs font-bold uppercase tracking-wider text-[#0056D2]">
          {ar ? "مساحة مرافق الحياة المدرسية" : "Espace AVS"}
        </span>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl">
          {ar ? `مرحبًا، ${session.user.name}` : `Bonjour, ${session.user.name}`}
        </h1>
        <p className="mt-1 text-sm text-[#64748B]">
          {ar
            ? "لوحة التحكم الخاصة بك: إدارة طلبات المواعيد من الأولياء، وتحيين ملفك في الدليل العام، ومتابعة التلاميذ."
            : "Votre tableau de bord : gestion des demandes de rendez-vous des parents, mise à jour de votre profil dans l'annuaire, et suivi des élèves."}
        </p>
      </div>

      <PersonaPrimaryActionCard
        icon={pendingBookingsCount > 0 ? Mail : ClipboardCheck}
        eyebrow={ar ? "الإجراء ذو الأولوية" : "Action prioritaire"}
        title={
          pendingBookingsCount > 0
            ? ar
              ? `معالجة ${pendingBookingsCount} طلب موعد وارد`
              : `Traiter ${pendingBookingsCount} demande(s) de rendez-vous`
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
          href: "#avs-booking-manager",
          label:
            pendingBookingsCount > 0
              ? ar ? "مراجعة الطلبات" : "Gérer les demandes"
              : ar ? "إدارة الجدول والملف" : "Ouvrir le gestionnaire",
        }}
        secondaryAction={{
          href: `/${locale}/avs`,
          label: ar ? "عرض الدليل العام" : "Voir l'annuaire public",
        }}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <PersonaMetricCard
          icon={Mail}
          tone="gold"
          label={ar ? "طلبات المواعيد الواردة" : "Demandes de RDV"}
          value={bookingRequests.length}
          sub={pendingBookingsCount > 0 ? (ar ? `${pendingBookingsCount} بانتظار الرد` : `${pendingBookingsCount} en attente`) : undefined}
        />
        <PersonaMetricCard
          icon={Users}
          tone="navy"
          label={ar ? "المتعلمون المسندون" : "Apprenants attribués"}
          value={assignedStudents.length}
        />
        <PersonaMetricCard
          icon={CalendarDays}
          tone="gold"
          label={ar ? "المواعيد القادمة" : "Prochains rendez-vous"}
          value={upcomingAppointments.length}
        />
      </div>

      <BookingNotifications userId={session.user.id} locale={locale} workspace="avs" />

      {/* Main Interactive Manager: Incoming Bookings & Public Profile */}
      <div id="avs-booking-manager" className="scroll-mt-20">
        <AvsDashboardManager
          locale={locale}
          profile={publicProfile ?? null}
          bookings={bookingRequests}
        />
      </div>

      {/* Existing Operational Panels */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <PersonaPanel title={ar ? "المتعلمون المسندون رسميًا" : "Apprenants attribués"}>
            {assignedStudents.length === 0 ? (
              <LearnerEmptyState
                icon={Users}
                title={ar ? "لا يوجد متعلم مسند بعد" : "Aucun apprenant attribué pour le moment"}
                body={ar ? "لا يوجد متعلم مسند إليك حاليًا. تأكد من اكتمال ملفك في الدليل." : "Aucun apprenant ne vous est encore attribué. Vérifiez que votre fiche annuaire est bien complète."}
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
              <LearnerEmptyState
                icon={CalendarDays}
                title={ar ? "لا يوجد موعد قريب" : "Aucun rendez-vous à venir"}
                body={ar ? "ستظهر هنا المواعيد المؤكدة القادمة." : "Vos prochains rendez-vous confirmés apparaîtront ici."}
                action={{ href: `/${locale}/avs/espace/profil`, label: ar ? "ملفي والأمان" : "Mon profil et sécurité" }}
              />
            ) : (
              <ul>
                {upcomingAppointments.map(({ appointment, contact }) => (
                  <PersonaRow
                    key={appointment.id}
                    icon={CalendarDays}
                    title={`${contact.firstName} ${contact.lastName}`}
                    meta={new Date(appointment.startAt).toLocaleString(ar ? "ar-TN" : "fr-TN", { dateStyle: "medium", timeStyle: "short" })}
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

