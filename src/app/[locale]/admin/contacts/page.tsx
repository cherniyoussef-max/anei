import { z } from "zod";
import { notFound } from "next/navigation";
import { and, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";
import { db } from "@/server/db";
import { contactMessages, outboxEvent } from "@/server/db/schema";
import { AdminContactsManager } from "@/components/admin/AdminContactsManager";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminFooter } from "@/modules/admin/components/AdminFooter";

const notification = alias(outboxEvent, "contact_notification");
const acknowledgment = alias(outboxEvent, "contact_acknowledgment");

export const dynamic = "force-dynamic";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ reference?: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  await requireAdminPermission(locale, "contacts.read");
  const reference = z.string().uuid().safeParse((await searchParams).reference);

  const messages = await db
    .select({
      id: contactMessages.id,
      name: contactMessages.name,
      email: contactMessages.email,
      subject: contactMessages.subject,
      message: contactMessages.message,
      status: contactMessages.status,
      createdAt: contactMessages.createdAt,
      notification: { status: notification.status, error: notification.lastErrorCode },
      acknowledgment: { status: acknowledgment.status, error: acknowledgment.lastErrorCode },
    })
    .from(contactMessages)
    .leftJoin(notification, and(eq(notification.eventType, "CONTACT_EMAIL_SEND"), eq(notification.idempotencyKey, sql`'contact:' || ${contactMessages.id} || ':notification'`)))
    .leftJoin(acknowledgment, and(eq(acknowledgment.eventType, "CONTACT_EMAIL_SEND"), eq(acknowledgment.idempotencyKey, sql`'contact:' || ${contactMessages.id} || ':acknowledgment'`)))
    .orderBy(desc(contactMessages.createdAt));

  const ar = locale === "ar";

  return (
    <>
      <AdminPageHeader
        locale={locale}
        eyebrow={ar ? "الدعم الفني والمراسلات" : "Support & Relation Familles"}
        title={ar ? "رسائل الاتصال والدعم الأكاديمي" : "Messages & Demandes de Contact"}
        description={
          ar
            ? "متابعة ومعالجة رسائل واستفسارات أولياء الأمور والمؤسسات الواردة عبر النموذج الرسمي."
            : "Suivi opérationnel, traitement et réponse aux messages reçus via le formulaire de contact officiel."
        }
      />

      <AdminContactsManager locale={locale} initialMessages={messages} initialSearch={reference.success ? reference.data : ""} />

      <AdminFooter locale={locale} />
    </>
  );
}
