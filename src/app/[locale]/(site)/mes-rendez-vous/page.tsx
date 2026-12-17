import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireUser } from "@/server/auth/session";
import { getLearnerAvsBookings } from "@/server/queries/account";
import { expireBookingHolds } from "@/server/practitioners/booking-holds";
import { LearnerAvsBookingsSection } from "@/components/student/LearnerAvsBookingsSection";
import { PageHeader } from "@/components/shell/PageHeader";

export default async function MyAppointmentsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const { user } = await requireUser(locale, `/${locale}/mes-rendez-vous`);
  await expireBookingHolds();
  const bookings = await getLearnerAvsBookings(user.id);
  return (
    <div className="space-y-6">
      <PageHeader
        locale={locale}
        eyebrow={ar ? "المواعيد والمتابعة" : "Rendez-vous & Suivi"}
        title={ar ? "مواعيدي" : "Mes rendez-vous"}
        description={
          ar
            ? "راجع مواعيدك المجدولة مع المرافقين والأخصائيين المعتمدين."
            : "Consultez et gérez vos rendez-vous avec les accompagnants AVS et spécialistes agréés."
        }
        secondaryAction={{
          label: ar ? "دليل المرافقين" : "Annuaire AVS",
          href: `/${locale}/avs`,
        }}
      />
      <LearnerAvsBookingsSection locale={locale} bookings={bookings} />
    </div>
  );
}
