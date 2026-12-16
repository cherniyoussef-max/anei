import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireUser } from "@/server/auth/session";
import { getLearnerAvsBookings } from "@/server/queries/account";
import { LearnerAvsBookingsSection } from "@/components/student/LearnerAvsBookingsSection";
import { PageHeader } from "@/components/spaces/PageHeader";

export default async function MyAppointmentsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const { user } = await requireUser(locale, `/${locale}/mes-rendez-vous`);
  const bookings = await getLearnerAvsBookings(user.id);
  return (
    <section className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6" aria-labelledby="my-appointments">
      <PageHeader
        eyebrow={ar ? "المتابعة والمواعيد" : "Suivi & accompagnement"}
        title={ar ? "مواعيدي" : "Mes rendez-vous"}
        description={
          ar
            ? "تابع حالة حجوزاتك مع المرافقين والأخصائيين وتأكد من روابط الجلسات."
            : "Consultez l’état de vos demandes de rendez-vous et accédez à vos liens de séance."
        }
        secondaryAction={{
          label: ar ? "دليل المرافقين" : "Annuaire AVS",
          href: `/${locale}/avs`,
        }}
      />
      <LearnerAvsBookingsSection locale={locale} bookings={bookings} />
    </section>
  );
}
