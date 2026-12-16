import { redirect } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export default async function AdminAuditPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const resolvedLocale = isLocale(locale) ? locale : "fr";
  await requireAdminPermission(resolvedLocale, "audit.read");
  redirect(`/${resolvedLocale}/admin`);
}
