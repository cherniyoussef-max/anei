import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { isLocale, formatMillimes } from "@/lib/i18n";
import { getSession } from "@/server/auth/session";
import { db } from "@/server/db";
import { orders, paymentRefunds, payments } from "@/server/db/schema";
import { Icon } from "@/components/ui/Icon";
import { PaymentStatusVerifier } from "@/components/commerce/PaymentStatusVerifier";

export const dynamic = "force-dynamic";

export default async function PaymentSuccessPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ order?: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { order: orderId } = await searchParams;
  const session = await getSession();
  const ar = locale === "ar";
  const en = locale === "en";

  if (!session || !orderId) {
    return (
      <section className="status-page">
        <div className="status-card">
          <Icon name="shield" size={34} />
          <h1>{ar ? "تسجيل الدخول مطلوب" : en ? "Sign in required" : "Connexion requise"}</h1>
          <Link className="btn btn-primary" href={`/${locale}/login`}>
            {ar ? "تسجيل الدخول" : en ? "Sign in" : "Se connecter"}
          </Link>
        </div>
      </section>
    );
  }

  const [row] = await db
    .select({ order: orders, payment: payments })
    .from(orders)
    .leftJoin(payments, eq(payments.orderId, orders.id))
    .where(and(eq(orders.id, orderId), eq(orders.userId, session.user.id)))
    .limit(1);
  if (!row) notFound();

  const paid = row.order.status === "paid";
  const isBooking = row.order.itemType === "booking";
  const [holdExpiredRefund] =
    isBooking && paid
      ? await db
          .select({ id: paymentRefunds.id, reason: paymentRefunds.reason, status: paymentRefunds.status })
          .from(paymentRefunds)
          .where(
            and(
              eq(paymentRefunds.orderId, row.order.id),
              eq(paymentRefunds.reason, "BOOKING_HOLD_EXPIRED_SLOT_TAKEN"),
            ),
          )
          .orderBy(desc(paymentRefunds.createdAt))
          .limit(1)
      : [];
  const refundedDueToExpiredHold = Boolean(holdExpiredRefund);

  return (
    <section className="status-page">
      {!paid && row.payment?.provider === "clictopay" ? (
        <PaymentStatusVerifier orderId={row.order.id} />
      ) : null}
      <div className={`status-card ${refundedDueToExpiredHold ? "pending" : paid ? "success" : "pending"}`}>
        <span className="status-icon">
          <Icon name={refundedDueToExpiredHold ? "clock" : paid ? "check" : "clock"} size={34} />
        </span>
        <span className="eyebrow">
          {refundedDueToExpiredHold
            ? ar
              ? "انتهت مهلة الحجز — استرداد المبلغ"
              : en
              ? "Hold expired — refund scheduled"
              : "Créneau expiré — remboursement prévu"
            : paid
            ? ar
              ? "تم الدفع"
              : en
              ? "Payment confirmed"
              : "Paiement confirmé"
            : ar
            ? "جارٍ التحقق"
            : en
            ? "Verification in progress"
            : "Vérification en cours"}
        </span>
        <h1>
          {refundedDueToExpiredHold
            ? ar
              ? "تم حجز الموعد بعد انتهاء المهلة — جارٍ استرداد المبلغ"
              : en
              ? "Slot taken after hold expiry — refund queued"
              : "Créneau déjà repris après expiration — remboursement enregistré"
            : paid
            ? isBooking
              ? ar
                ? "تم تأكيد دفع الموعد"
                : en
                ? "Appointment payment confirmed"
                : "Paiement du rendez-vous confirmé"
              : ar
              ? "تم تفعيل وصولك"
              : en
              ? "Your access is activated"
              : "Votre accès est activé"
            : ar
            ? "لم يتم تأكيد العملية بعد"
            : en
            ? "Transaction not confirmed yet"
            : "La transaction n’est pas encore confirmée"}
        </h1>
        {refundedDueToExpiredHold ? (
          <p>
            {ar
              ? "وصل تأكيد الدفع بعد انتهاء مهلة الاحتفاظ بالموعد (20 دقيقة)، وقد تم حجز هذا الموعد من قبل عائلة أخرى. تم تسجيل طلب استرداد المبلغ بالكامل تلقائيًا."
              : en
              ? "Your payment confirmation arrived after the 20-minute hold expired and the time slot had already been booked by another family. Your payment has been marked for a full refund."
              : "Votre paiement a été confirmé après l’expiration du délai de 20 minutes, et ce créneau a déjà été réservé par une autre famille. Votre paiement est marqué pour remboursement."}
          </p>
        ) : (
          <p>{row.order.itemLabel}</p>
        )}
        <strong>{formatMillimes(row.order.amountMillimes, locale)}</strong>
        <div className="status-actions">
          {isBooking ? (
            <Link className="btn btn-primary" href={`/${locale}/mes-rendez-vous`}>
              {ar ? "عرض مواعيدي" : en ? "My appointments" : "Mes rendez-vous"}
            </Link>
          ) : (
            <Link className="btn btn-primary" href={`/${locale}/dashboard`}>
              {ar ? "الذهاب إلى مساحتي" : en ? "Open my dashboard" : "Ouvrir mon espace"}
            </Link>
          )}
          <Link className="btn btn-soft" href={`/${locale}/${isBooking ? "specialistes" : "formations"}`}>
            {isBooking
              ? ar
                ? "دليل الأخصائيين"
                : en
                ? "Specialists directory"
                : "Annuaire des spécialistes"
              : ar
              ? "العودة للكتالوج"
              : en
              ? "Back to catalog"
              : "Retour au catalogue"}
          </Link>
        </div>
      </div>
    </section>
  );
}
