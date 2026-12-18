import { notFound } from "next/navigation";
import type { Locale } from "@/types";
import { env } from "@/server/env";
import { isPreviewModeActive } from "@/server/auth/impersonation";
import { getPublicCvSettingsForOwner } from "@/server/public-cv/service";
import { PublicCvSettingsClient } from "@/components/public-cv/PublicCvSettingsClient";

export type PublicCvPersonaHint = "STUDENT" | "AVS" | "SPECIALIST";

export async function PublicCvSettingsView({
  locale,
  userId,
  persona = "STUDENT",
}: {
  locale: Locale;
  userId: string;
  persona?: PublicCvPersonaHint;
}) {
  const [settings, readOnly] = await Promise.all([
    getPublicCvSettingsForOwner(userId),
    isPreviewModeActive(),
  ]);

  if (!settings) notFound();

  return (
    <div className="w-full">
      <PublicCvSettingsClient
        locale={locale}
        initialSettings={settings}
        appUrl={env.APP_URL.replace(/\/$/, "")}
        readOnly={readOnly}
        persona={persona}
      />
    </div>
  );
}
