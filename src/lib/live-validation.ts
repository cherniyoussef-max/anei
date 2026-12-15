import { z } from "zod";
import { matchesAllowedDomain, parseStrictHttpsUrl } from "@/lib/security/url-allowlist";

export const liveProviderEnum = z.enum(["GOOGLE_MEET", "JITSI", "ZOOM", "MICROSOFT_TEAMS", "CUSTOM_EMBED"]);
export const liveEmbedModeEnum = z.enum(["IFRAME_EMBED", "PORTAL_LAUNCH"]);
export const liveScopeEnum = z.enum(["GLOBAL_WEBINAR", "COURSE_SPECIFIC"]);
export const liveStatusEnum = z.enum(["SCHEDULED", "LIVE_NOW", "ENDED", "CANCELLED"]);
export type LiveProviderType = z.infer<typeof liveProviderEnum>;

export const liveCategoryEnum = z.enum([
  "EDUCATION_INCLUSIVE",
  "TROUBLES_APPRENTISSAGE",
  "SANTE_MENTALE",
  "PARENTALITE",
  "PRATIQUE_AVS",
]);

const ALLOWED_LIVE_PROVIDER_HOSTS: Record<
  Exclude<LiveProviderType, "CUSTOM_EMBED">,
  (host: string) => boolean
> = {
  GOOGLE_MEET: (host) => host === "meet.google.com",
  ZOOM: (host) => matchesAllowedDomain(host, "zoom.us"),
  MICROSOFT_TEAMS: (host) =>
    host === "teams.microsoft.com" ||
    host === "teams.live.com" ||
    matchesAllowedDomain(host, "teams.microsoft.com"),
  JITSI: (host) =>
    matchesAllowedDomain(host, "meet.jit.si") ||
    matchesAllowedDomain(host, "8x8.vc"),
};

/**
 * Validates a live meeting or replay URL using strict HTTPS URL parsing and
 * label-boundary host allowlists (rejecting credentials, custom ports,
 * encoded host tricks, non-HTTPS protocols, and subdomain lookalikes).
 */
export function validateLiveMeetingUrl(
  rawUrl: string | null | undefined,
  provider?: string | null,
): { valid: boolean; normalizedUrl?: string; error?: string } {
  const parsed = parseStrictHttpsUrl(rawUrl);
  if (!parsed) {
    return { valid: false, error: "INVALID_LIVE_URL" };
  }

  if (provider !== undefined && provider !== null) {
    const parsedProvider = liveProviderEnum.safeParse(provider);
    if (!parsedProvider.success) {
      return { valid: false, error: "INVALID_LIVE_PROVIDER" };
    }
    if (parsedProvider.data !== "CUSTOM_EMBED") {
      const matcher = ALLOWED_LIVE_PROVIDER_HOSTS[parsedProvider.data];
      if (!matcher || !matcher(parsed.hostname.toLowerCase())) {
        return { valid: false, error: "LIVE_HOST_NOT_ALLOWLISTED" };
      }
    }
  }

  return { valid: true, normalizedUrl: parsed.toString() };
}

export function sanitizeLiveIframeUrl(
  rawUrl: string | null | undefined,
  provider?: string | null,
): string | null {
  const targetProvider = provider ?? "JITSI";
  const result = validateLiveMeetingUrl(rawUrl, targetProvider === "CUSTOM_EMBED" ? "JITSI" : targetProvider);
  return result.valid ? (result.normalizedUrl ?? null) : null;
}

const liveSessionBaseSchema = z.object({
  titleFr: z.string().trim().min(2, "Le titre français est requis (min 2 caractères)"),
  titleAr: z.string().trim().min(2, "العنوان بالعربية مطلوب (على الأقل حرفين)"),
  descriptionFr: z.string().trim().max(5000).optional().nullable(),
  descriptionAr: z.string().trim().max(5000).optional().nullable(),
  provider: liveProviderEnum,
  externalMeetingUrl: z.string().trim().refine(
    (value) => validateLiveMeetingUrl(value).valid,
    "L'URL de la réunion doit être une URL HTTPS valide",
  ),
  embedMode: liveEmbedModeEnum,
  scope: liveScopeEnum,
  courseId: z.string().trim().optional().nullable().or(z.literal("")).transform((val) => val === "" ? null : val),
  category: liveCategoryEnum.default("EDUCATION_INCLUSIVE"),
  scheduledStartAt: z.coerce.date(),
  durationMinutes: z.coerce.number().int().min(5).max(480).default(60),
  isBroadcastPushed: z.boolean().default(false),
  speakerName: z.string().trim().max(255).optional().nullable(),
  replayUrl: z
    .string()
    .trim()
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((val) => (val === "" ? null : val))
    .refine((val) => val == null || validateLiveMeetingUrl(val).valid, {
      message: "L'URL de rediffusion doit être une URL HTTPS valide",
    }),
  status: liveStatusEnum.default("SCHEDULED"),
});

export const liveSessionCreateSchema = liveSessionBaseSchema.superRefine((data, ctx) => {
  const urlCheck = validateLiveMeetingUrl(data.externalMeetingUrl, data.provider);
  if (!urlCheck.valid) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["externalMeetingUrl"],
      message: "L'URL de la réunion ne correspond pas au fournisseur autorisé",
    });
  }
  if (data.embedMode === "IFRAME_EMBED" && data.provider !== "JITSI") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["embedMode"],
      message: "Seul le fournisseur Jitsi est autorisé en intégration iframe",
    });
  }
});

export const liveSessionUpdateSchema = liveSessionBaseSchema.partial();

export function detectProviderAndEmbedMode(rawUrl: string): {
  provider: "GOOGLE_MEET" | "JITSI" | "ZOOM" | "MICROSOFT_TEAMS" | "CUSTOM_EMBED";
  embedMode: "IFRAME_EMBED" | "PORTAL_LAUNCH";
} {
  const parsed = parseStrictHttpsUrl(rawUrl);
  if (!parsed) {
    return { provider: "CUSTOM_EMBED", embedMode: "PORTAL_LAUNCH" };
  }

  const host = parsed.hostname.toLowerCase();

  if (ALLOWED_LIVE_PROVIDER_HOSTS.GOOGLE_MEET(host)) {
    return { provider: "GOOGLE_MEET", embedMode: "PORTAL_LAUNCH" };
  }
  if (ALLOWED_LIVE_PROVIDER_HOSTS.ZOOM(host)) {
    return { provider: "ZOOM", embedMode: "PORTAL_LAUNCH" };
  }
  if (ALLOWED_LIVE_PROVIDER_HOSTS.MICROSOFT_TEAMS(host)) {
    return { provider: "MICROSOFT_TEAMS", embedMode: "PORTAL_LAUNCH" };
  }
  if (ALLOWED_LIVE_PROVIDER_HOSTS.JITSI(host)) {
    return { provider: "JITSI", embedMode: "IFRAME_EMBED" };
  }

  return { provider: "CUSTOM_EMBED", embedMode: "PORTAL_LAUNCH" };
}
