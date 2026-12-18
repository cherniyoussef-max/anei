import { stripHtmlTags } from "@/lib/security/plain-text";

const categoryPhotos: Record<string, string> = {
  FORMATION: "workshop",
  CERTIFICATION: "certification",
  PARTENARIAT: "classroom-team",
  EVENEMENT: "online-learning",
  COMMUNIQUE: "library",
};

const fallbackPhotoPool = [
  "workshop",
  "certification",
  "classroom-team",
  "online-learning",
  "library",
  "schoolwork",
  "tutoring",
] as const;

export function newsPhoto(cover: string | null, category: string, hint?: string | null) {
  const localCover = cover?.replace(/^https:\/\/anei-six\.vercel\.app(?=\/)/, "");
  const verifiedCover = /^\/(?:media|api\/storage\/files)\/[a-z0-9/._-]+$/i.test(localCover ?? "")
    ? localCover
    : null;
  if (verifiedCover) return verifiedCover;

  const normalizeKey = (raw: string) =>
    raw
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toUpperCase();

  const catKey = normalizeKey(category);
  const hintKey = hint ? normalizeKey(hint) : "";
  const matched =
    (hintKey ? categoryPhotos[hintKey] : undefined) ||
    categoryPhotos[catKey];

  if (matched) {
    return `/media/home-photography/${matched}.webp`;
  }

  const seed = hint || category || "news";
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return `/media/home-photography/${fallbackPhotoPool[hash % fallbackPhotoPool.length]}.webp`;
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
