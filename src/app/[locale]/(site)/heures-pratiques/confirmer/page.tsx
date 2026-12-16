import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { getSession } from "@/server/auth/session";
import { getPracticalHoursConfirmationPreview } from "@/server/tracks/service";
import { PracticalHoursConfirmClient } from "@/components/tracks/PracticalHoursConfirmClient";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function PracticalHoursConfirmPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { token = "" } = await searchParams;
  const session = await getSession();
  const preview = await getPracticalHoursConfirmationPreview(token, session?.user.id ?? null);

  const serializedPreview =
    preview.state === "VALID"
      ? {
          ...preview,
          entry: {
            ...preview.entry,
            expiresAt: preview.entry.expiresAt.toISOString(),
          },
        }
      : preview;

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:py-16">
      <PracticalHoursConfirmClient
        locale={locale}
        token={token}
        preview={serializedPreview}
      />
    </div>
  );
}
