import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { getCareConversationsForUser } from "@/server/queries/care-messaging";
import { CareMessagingWorkspace } from "@/components/care/CareMessagingWorkspace";
import { PageHeader } from "@/components/shell/PageHeader";

export const dynamic = "force-dynamic";

export default async function ParentMessagesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const session = await requireActivePersona(locale, "PARENT");
  const conversations = await getCareConversationsForUser(session.user.id);

  return (
    <div className="space-y-4">
      <PageHeader
        locale={locale}
        eyebrow={ar ? "مساحة الوالدين · المراسلة" : "Espace Famille · Messagerie"}
        title={ar ? "الرسائل الآمنة" : "Messagerie sécurisée"}
        description={
          ar
            ? "تواصل مباشرة مع الأخصائيين المكلفين بمتابعة طفلك."
            : "Échangez directement avec les spécialistes chargés du suivi de votre enfant."
        }
      />
      <CareMessagingWorkspace
        locale={locale}
        initialConversations={conversations}
        role="PARENT"
      />
    </div>
  );
}
