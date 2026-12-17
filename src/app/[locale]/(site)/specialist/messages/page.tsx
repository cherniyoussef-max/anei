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
    <div className="space-y-4">
      <PageHeader
        locale={locale}
        eyebrow={ar ? "مساحة الأخصائي · المراسلة" : "Espace Spécialiste · Messagerie"}
        title={ar ? "الرسائل الآمنة" : "Messagerie sécurisée"}
        description={
          ar
            ? "تبادل الملاحظات والمتابعة المهنية مع الأولياء في فضاء محمي."
            : "Échangez avec les parents suivis dans un espace protégé et traçable."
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
