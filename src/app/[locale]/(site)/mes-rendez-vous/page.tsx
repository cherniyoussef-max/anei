import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireUser } from "@/server/auth/session";
import { getLearnerAvsBookings } from "@/server/queries/account";
import { LearnerAvsBookingsSection } from "@/components/student/LearnerAvsBookingsSection";

export default async function MyAppointmentsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { user } = await requireUser(locale, `/${locale}/mes-rendez-vous`);
  const bookings = await getLearnerAvsBookings(user.id);
  return (
    <section className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6" aria-labelledby="my-appointments">
      <h1 id="my-appointments" className="text-2xl font-bold">{locale === "ar" ? "مواعيدي" : "Mes rendez-vous"}</h1>
      <LearnerAvsBookingsSection locale={locale} bookings={bookings} />
    </section>
  );
}
