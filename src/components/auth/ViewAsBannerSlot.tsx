import { cookies } from "next/headers";
import { getActivePreviewBannerData, IMPERSONATION_COOKIE_NAME } from "@/server/auth/impersonation";
import { ViewAsBanner } from "@/components/auth/ViewAsBanner";
import type { Locale } from "@/types";

export async function ViewAsBannerSlot({ locale }: { locale: Locale }) {
  const cookieStore = await cookies();
  const hasCookie = Boolean(cookieStore.get(IMPERSONATION_COOKIE_NAME)?.value);
  if (!hasCookie) return null;

  const preview = await getActivePreviewBannerData();
  if (!preview) return null;

  return (
    <ViewAsBanner
      locale={locale}
      persona={preview.persona}
      expiresAt={preview.expiresAt}
      initialRemainingMs={preview.initialRemainingMs}
    />
  );
}
