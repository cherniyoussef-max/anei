import { z } from "zod";

export const PUBLIC_CV_SLUG_MIN = 3;
export const PUBLIC_CV_SLUG_MAX = 40;
export const PUBLIC_CV_HEADLINE_MAX = 140;
export const PUBLIC_CV_ABOUT_MAX = 600;
export const PUBLIC_CV_SKILLS_MAX = 15;
export const PUBLIC_CV_SKILL_MAX = 40;

export const RESERVED_PUBLIC_CV_SLUGS: ReadonlySet<string> = new Set([
  "admin",
  "anei",
  "anei-admin",
  "anei-official",
  "anei-staff",
  "anei-support",
  "api",
  "app",
  "apprendre",
  "ar",
  "auth",
  "avs",
  "bibliotheque",
  "blog",
  "certificat",
  "certificats",
  "conditions",
  "confidentialite",
  "connexion",
  "contact",
  "cv",
  "dashboard",
  "edit",
  "en",
  "espace",
  "formations",
  "fr",
  "help",
  "index",
  "inscription",
  "learning",
  "login",
  "logout",
  "me",
  "mes-rendez-vous",
  "new",
  "null",
  "organization",
  "parent",
  "pending-review",
  "portal",
  "profil",
  "profile",
  "public",
  "recherche",
  "register",
  "root",
  "search",
  "settings",
  "sitemap",
  "specialist",
  "specialistes",
  "staff",
  "static",
  "student",
  "support",
  "system",
  "teacher",
  "undefined",
  "user",
  "users",
  "verifier",
  "verify",
  "webinaires",
  "www",
]);

const SLUG_FORMAT_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SINGLE_LINE_CONTROL_REGEX = /[\u0000-\u001f\u007f]/;
const MULTI_LINE_CONTROL_REGEX = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

export type SlugValidationResult =
  | { ok: true; slug: string }
  | { ok: false; reason: "EMPTY" | "TOO_SHORT" | "TOO_LONG" | "INVALID_CHARS" | "RESERVED" };

/**
 * Validates a public CV slug strictly: lowercase ASCII [a-z0-9-], no leading/trailing
 * or consecutive hyphens, 3..40 characters, and not on the reserved words list.
 */
export function validatePublicCvSlug(rawSlug: string): SlugValidationResult {
  const slug = rawSlug.trim();
  if (!slug) return { ok: false, reason: "EMPTY" };
  if (slug.length < PUBLIC_CV_SLUG_MIN) return { ok: false, reason: "TOO_SHORT" };
  if (slug.length > PUBLIC_CV_SLUG_MAX) return { ok: false, reason: "TOO_LONG" };
  if (!SLUG_FORMAT_REGEX.test(slug)) return { ok: false, reason: "INVALID_CHARS" };
  if (RESERVED_PUBLIC_CV_SLUGS.has(slug)) return { ok: false, reason: "RESERVED" };
  return { ok: true, slug };
}

/**
 * Converts a display name or typed input into a slug suggestion without bypassing validation.
 */
export function suggestSlugFromInput(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, PUBLIC_CV_SLUG_MAX);
}

const singleLineText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((val) => !SINGLE_LINE_CONTROL_REGEX.test(val), "INVALID_CONTROL_CHARS");

const multiLineText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((val) => !MULTI_LINE_CONTROL_REGEX.test(val), "INVALID_CONTROL_CHARS");

export const publicCvUpdateSchema = z
  .object({
    enabled: z.boolean(),
    indexingEnabled: z.boolean(),
    slug: z
      .string()
      .trim()
      .max(PUBLIC_CV_SLUG_MAX)
      .nullable()
      .transform((v) => (v === "" ? null : v)),
    headlineFr: singleLineText(PUBLIC_CV_HEADLINE_MAX),
    headlineAr: singleLineText(PUBLIC_CV_HEADLINE_MAX),
    aboutFr: multiLineText(PUBLIC_CV_ABOUT_MAX),
    aboutAr: multiLineText(PUBLIC_CV_ABOUT_MAX),
    skills: z
      .array(singleLineText(PUBLIC_CV_SKILL_MAX).refine((v) => v.length >= 1, "EMPTY_SKILL"))
      .max(PUBLIC_CV_SKILLS_MAX)
      .transform((items) => {
        const seen = new Set<string>();
        const deduped: string[] = [];
        for (const item of items) {
          const key = item.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          deduped.push(item);
        }
        return deduped;
      }),
    showCertificates: z.boolean(),
    showTracks: z.boolean(),
    showLevel: z.boolean(),
    selectedCertificateIds: z
      .array(z.string().uuid())
      .max(50)
      .transform((ids) => Array.from(new Set(ids))),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.slug !== null) {
      const check = validatePublicCvSlug(data.slug);
      if (!check.ok) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["slug"],
          message: `INVALID_SLUG_${check.reason}`,
        });
      }
    } else if (data.enabled) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["slug"],
        message: "SLUG_REQUIRED_TO_ENABLE",
      });
    }
  });

export type PublicCvUpdateInput = z.infer<typeof publicCvUpdateSchema>;
