export const SAFE_PUBLIC_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

export const INLINE_MEDIA_MIME_TYPES = new Set([
  ...SAFE_PUBLIC_IMAGE_MIME_TYPES,
  "video/mp4",
  "video/webm",
  "video/ogg",
  "audio/mpeg",
  "audio/mp4",
  "audio/ogg",
  "audio/wav",
]);

export type StorageAccessPolicy =
  | { access: "public" }
  | { access: "video" }
  | { access: "course_document" }
  | { access: "resource" }
  | { access: "deny" };

export function normalizeMimeType(contentType: string | null | undefined): string {
  return (contentType ?? "").split(";")[0].trim().toLowerCase();
}

const ACTIVE_DENIED_MIME_TYPES = new Set([
  "image/svg+xml",
  "text/html",
  "application/xhtml+xml",
  "text/javascript",
  "application/javascript",
  "application/x-javascript",
]);

/**
 * Private-by-default authorization classification for /api/storage/files/[...key].
 * Active/scriptable MIME types (SVG, HTML, JS) are always denied; safe raster
 * images uploaded as cover images or avatars (course/, resource/, course-cover/,
 * news/, avatar/, general/) are public; course/ documents (e.g. PDF), video/,
 * and non-image resource/ keys require entitlement; care/ and certificate/ are
 * always denied.
 */
export function classifyStorageObjectAccess(
  objectKey: string,
  contentType: string | null | undefined,
): StorageAccessPolicy {
  const mime = normalizeMimeType(contentType);

  if (ACTIVE_DENIED_MIME_TYPES.has(mime)) {
    return { access: "deny" };
  }

  if (objectKey.startsWith("video/") || mime.startsWith("video/")) {
    return { access: "video" };
  }

  if (objectKey.startsWith("course/")) {
    return SAFE_PUBLIC_IMAGE_MIME_TYPES.has(mime)
      ? { access: "public" }
      : { access: "course_document" };
  }

  if (objectKey.startsWith("resource/")) {
    return SAFE_PUBLIC_IMAGE_MIME_TYPES.has(mime)
      ? { access: "public" }
      : { access: "resource" };
  }

  if (
    objectKey.startsWith("care/") ||
    objectKey.startsWith("certificate/") ||
    objectKey.startsWith("practitioner-applications/") ||
    objectKey.startsWith("staging/practitioner-applications/")
  ) {
    return { access: "deny" };
  }

  if (objectKey.startsWith("course-cover/") || objectKey.startsWith("news/")) {
    return SAFE_PUBLIC_IMAGE_MIME_TYPES.has(mime) ? { access: "public" } : { access: "deny" };
  }

  return SAFE_PUBLIC_IMAGE_MIME_TYPES.has(mime) ? { access: "public" } : { access: "deny" };
}

export function contentDispositionFor(
  contentType: string | null | undefined,
  filename: string,
): string {
  const mime = normalizeMimeType(contentType);
  const disposition = INLINE_MEDIA_MIME_TYPES.has(mime) ? "inline" : "attachment";
  const safeName = encodeURIComponent(filename || "download");
  return `${disposition}; filename="${safeName}"`;
}
