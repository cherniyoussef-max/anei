import type { MetadataRoute } from "next";
import { env } from "@/server/env";
import { listIndexablePublicCvSlugs } from "@/server/public-cv/service";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = env.APP_URL.replace(/\/$/, "");
  const routes = ["", "/formations", "/webinaires", "/bibliotheque", "/avs", "/actualites", "/contact"];
  const staticEntries: MetadataRoute.Sitemap = (["en", "ar", "fr"] as const).flatMap((locale) =>
    routes.map((route) => ({
      url: `${base}/${locale}${route}`,
      lastModified: new Date(),
      changeFrequency: route === "" ? ("weekly" as const) : ("daily" as const),
      priority: route === "" ? 1 : 0.7,
    })),
  );

  if (process.env.ANEI_BUILD_PHASE === "1") {
    return staticEntries;
  }

  try {
    const cvSlugs = await listIndexablePublicCvSlugs();
    const cvEntries: MetadataRoute.Sitemap = cvSlugs.flatMap((entry) =>
      (["fr", "ar"] as const).map((locale) => ({
        url: `${base}/${locale}/cv/${entry.slug}`,
        lastModified: entry.updatedAt,
        changeFrequency: "weekly" as const,
        priority: 0.6,
      })),
    );
    return [...staticEntries, ...cvEntries];
  } catch {
    return staticEntries;
  }
}
