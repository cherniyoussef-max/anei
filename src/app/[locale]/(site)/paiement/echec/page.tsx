import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { getSession } from "@/server/auth/session";
import { db } from "@/server/db";
import { orders } from "@/server/db/schema";
import { Icon } from "@/components/ui/Icon";

export const dynamic = "force-dynamic";

export default async function PaymentFailurePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ order?: string; reason?: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { order: orderId } = await searchParams;
  const ar = locale === "ar";
  const en = locale === "en";

  let isBookingOrder = false;
  if (orderId) {
    const session = await getSession();
    if (session?.user) {
      const [order] = await db
        .select({ itemType: orders.itemType })
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.userId, session.user.id)))
        .limit(1);
      isBookingOrder = order?.itemType === "booking";
    }
  }

  return (
    <section className="status-page" dir={ar ? "rtl" : "ltr"}>
      <div className="status-card failure">
        <span className="status-icon">
          <Icon name="close" size={34} />
        </span>
        <span className="eyebrow">
          {ar ? "عملية غير مكتملة" : en ? "Payment declined" : "Paiement non finalisé"}
        </span>
        <h1>
          {isBookingOrder
            ? ar
              ? "لم يتم تأكيد دفع الموعد"
              : en
                ? "Appointment payment was not completed"
                : "Le paiement du rendez-vous n’a pas abouti"
            : ar
              ? "لم يتم خصم أو تفعيل الوصول من هذه الصفحة"
              : en
                ? "Access was not activated"
                : "L’accès n’a pas été activé"}
        </h1>
        <p>
          {ar
            ? "يمكنك إعادة المحاولة. إذا تم الخصم فعليًا، لا تدفع مرة ثانية واتصل بالدعم مع مرجع العملية."
            : en
              ? "You can try again. If your account was actually charged, do not pay twice and contact support with the transaction reference."
              : "Vous pouvez réessayer. Si votre compte a réellement été débité, ne payez pas une seconde fois et contactez le support avec la référence de transaction."}
        </p>
        <div className="status-actions">
          {isBookingOrder ? (
            <Link className="btn btn-primary" href={`/${locale}/mes-rendez-vous`}>
              {ar ? "إعادة المحاولة من مواعيدي" : en ? "Retry from My appointments" : "Réessayer depuis Mes rendez-vous"}
            </Link>
          ) : (
            <Link className="btn btn-primary" href={`/${locale}/dashboard`}>
              {ar ? "مساحتي" : en ? "My space" : "Mon espace"}
            </Link>
          )}
          <Link className="btn btn-soft" href={`/${locale}/contact`}>
            {ar ? "الدعم" : en ? "Contact support" : "Contacter le support"}
          </Link>
        </div>
      </div>
    </section>
  );
}
