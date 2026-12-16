import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import { getCareConversationsForUser } from "@/server/queries/care-messaging";
import { CareMessagingWorkspace } from "@/components/care/CareMessagingWorkspace";
import { PageHeader } from "@/components/shell/PageHeader";

export const dynamic = "force-dynamic";

export default async function SpecialistMessagesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";

  const session = await requireActivePersona(locale, "SPECIALIST");
  const conversations = await getCareConversationsForUser(session.user.id);

  return (
    <div className="space-y-6">
      <PageHeader
        locale={locale}
        eyebrow={ar ? "مساحة الأخصائي · التواصل" : "Espace Spécialiste · Messagerie"}
        title={ar ? "الرسائل مع الأولياء" : "Messagerie sécurisée"}
        description={
          ar
            ? "تنسيق المتابعة والتواصل المباشر مع أولياء المتعلمين في إطار آمن."
            : "Coordonnez les suivis et échangez directement avec les familles en toute confidentialité."
        }
      />
      <CareMessagingWorkspace
        locale={locale}
        initialConversations={conversations}
        role="SPECIALIST"
      />
    </div>
  );
}
