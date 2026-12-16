import { notFound } from "next/navigation";
import type { Locale } from "@/types";
import { env } from "@/server/env";
import { isPreviewModeActive } from "@/server/auth/impersonation";
import { getPublicCvSettingsForOwner } from "@/server/public-cv/service";
import { PublicCvSettingsClient } from "@/components/public-cv/PublicCvSettingsClient";

export async function PublicCvSettingsView({
  locale,
  userId,
}: {
  locale: Locale;
  userId: string;
}) {
  const [settings, readOnly] = await Promise.all([
    getPublicCvSettingsForOwner(userId),
    isPreviewModeActive(),
  ]);

  if (!settings) notFound();

  return (
    <div className="mx-auto max-w-6xl">
      <PublicCvSettingsClient
        locale={locale}
        initialSettings={settings}
        appUrl={env.APP_URL.replace(/\/$/, "")}
        readOnly={readOnly}
      />
    </div>
  );
}
