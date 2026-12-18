import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireActivePersona } from "@/server/auth/session";
import {
  getLinkedStudentsForParent,
  getParentNonActiveLinkStates,
} from "@/server/queries/relationships";
import { getParentAllChildrenCareSummary } from "@/server/queries/care-notes-documents";
import { PageHeader } from "@/components/shell/PageHeader";
import { ParentChildCareTeam } from "@/components/care/ParentChildCareTeam";
import { AddChildButton } from "@/components/parent/AddChildButton";
import { ParentLinkRequestsPanel } from "@/components/parent/ParentLinkRequestsPanel";

export const dynamic = "force-dynamic";

export default async function ParentChildrenPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const session = await requireActivePersona(locale, "PARENT");
  const [_linkedStudents, nonActiveLinkStates, childrenSummaries] = await Promise.all([
    getLinkedStudentsForParent(session.user.id),
    getParentNonActiveLinkStates(session.user.id),
    getParentAllChildrenCareSummary(session.user.id),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        locale={locale}
        eyebrow={ar ? "مساحة الوالدين" : "Espace parent"}
        title={ar ? "أبنائي ومسار المتابعة" : "Mes enfants & suivi"}
        description={
          ar
            ? "فريق المتابعة المختص، الملاحظات الإكلينيكية المشتركة، والوثائق التأهيلية لأبنائكم."
            : "Équipe soignante, observations de séances et documents partagés pour vos enfants."
        }
        primaryAction={
          _linkedStudents.length > 0 ? (
            <AddChildButton
              locale={locale}
              label={ar ? "إضافة طفل" : "Ajouter un enfant"}
            />
          ) : undefined
        }
      />

      <ParentLinkRequestsPanel locale={locale} items={nonActiveLinkStates} />

      <ParentChildCareTeam
        locale={locale}
        childrenSummaries={childrenSummaries}
      />
    </div>
  );
}
