import { stripHtmlTags } from "@/lib/security/plain-text";

const categoryPhotos: Record<string, string> = {
  FORMATION: "workshop",
  CERTIFICATION: "certification",
  PARTENARIAT: "classroom-team",
  EVENEMENT: "online-learning",
  COMMUNIQUE: "library",
};

export function newsPhoto(cover: string | null, category: string) {
  const localCover = cover?.replace(/^https:\/\/anei-six\.vercel\.app(?=\/)/, "");
  return (/^\/(?:media|api\/storage\/files)\/[a-z0-9/._-]+$/i.test(localCover ?? "") ? localCover : null) || `/media/home-photography/${categoryPhotos[category] ?? "library"}.webp`;
}

export function newsBodyText(content: string) {
  return stripHtmlTags(content.replace(/<\/(?:p|div|li|h[1-6])>/gi, "\n\n"));
}

// Editorial links are same-site paths. Article bodies are rendered as text by React.
export function newsLink(href: string, locale: string) {
  if (!/^\/(?:documents\/|(?:fr|ar|en)\/)?[a-z0-9][a-z0-9/._-]*$/i.test(href)) return null;
  if (href.split("/").some((segment) => segment === "." || segment === "..")) return null;
  return href.startsWith("/documents/") ? href : `/${locale}/${href.replace(/^\/(?:fr|ar|en)\//, "").replace(/^\//, "")}`;
}
