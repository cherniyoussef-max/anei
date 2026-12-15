import { z } from "zod";
import type { WebinarMeetingProvider } from "./webinars";
import { matchesAllowedDomain, parseStrictHttpsUrl } from "@/lib/security/url-allowlist";

export const ALLOWED_WEBINAR_HOSTS: Record<
  Exclude<WebinarMeetingProvider, "in_person">,
  (host: string) => boolean
> = {
  google_meet: (host) => host === "meet.google.com",
  teams: (host) =>
    host === "teams.microsoft.com" ||
    host === "teams.live.com" ||
    matchesAllowedDomain(host, "teams.microsoft.com"),
  zoom: (host) => matchesAllowedDomain(host, "zoom.us"),
  custom: () => true, // custom allows any valid HTTPS hostname without credentials or non-default port
};

/**
 * Validates webinar meeting URLs with strict protocol, userinfo, port, and host allowlist checks.
 * Rejects javascript:, data:, vbscript:, http:, non-443 ports, encoded host tricks, and unauthorized hosts.
 */
export function validateWebinarMeetingUrl(
  provider: WebinarMeetingProvider,
  urlStr?: string | null,
): { valid: boolean; error?: string } {
  if (provider === "in_person") {
    if (urlStr && urlStr.trim().length > 0) {
      return { valid: false, error: "IN_PERSON_CANNOT_HAVE_MEETING_URL" };
    }
    return { valid: true };
  }

  if (!urlStr || typeof urlStr !== "string" || !urlStr.trim()) {
    return { valid: false, error: "MEETING_URL_REQUIRED" };
  }

  const parsed = parseStrictHttpsUrl(urlStr);
  if (!parsed) {
    try {
      const candidate = new URL(urlStr.trim());
      if (candidate.protocol !== "https:") return { valid: false, error: "HTTPS_REQUIRED" };
      if (candidate.username || candidate.password) return { valid: false, error: "USERINFO_FORBIDDEN" };
    } catch {
      return { valid: false, error: "INVALID_URL" };
    }
    return { valid: false, error: "INVALID_URL" };
  }

  const hostValidator = ALLOWED_WEBINAR_HOSTS[provider];
  if (!hostValidator || !hostValidator(parsed.hostname.toLowerCase())) {
    return { valid: false, error: "HOST_NOT_ALLOWLISTED" };
  }

  return { valid: true };
}

/**
 * Validates replay URLs: strict https, no userinfo, no custom port, no control chars.
 */
export function validateWebinarReplayUrl(urlStr?: string | null): { valid: boolean; error?: string } {
  if (!urlStr || !urlStr.trim()) return { valid: true };
  const parsed = parseStrictHttpsUrl(urlStr);
  if (!parsed) {
    try {
      const candidate = new URL(urlStr.trim());
      if (candidate.protocol !== "https:") return { valid: false, error: "HTTPS_REQUIRED" };
      if (candidate.username || candidate.password) return { valid: false, error: "USERINFO_FORBIDDEN" };
    } catch {
      return { valid: false, error: "INVALID_URL" };
    }
    return { valid: false, error: "INVALID_URL" };
  }
  return { valid: true };
}

const baseWebinarFields = {
  slug: z.string().regex(/^[a-z0-9-]+$/).min(3).max(120),
  titleFr: z.string().min(3).max(180),
  titleAr: z.string().min(3).max(180),
  descriptionFr: z.string().min(3).max(2000),
  descriptionAr: z.string().min(3).max(2000),
  trainerName: z.string().min(2).max(120),
  startsAt: z.coerce.date().refine((d) => !Number.isNaN(d.getTime()), {
    message: "Invalid date format",
  }),
  durationMinutes: z.number().int().min(15).max(1440),
  meetingId: z.string().max(120).nullable().optional(),
  meetingPasscode: z.string().max(120).nullable().optional(),
  targetAudience: z.string().max(120).nullable().optional(),
  maxParticipants: z.number().int().min(1).max(5000).default(250),
  formFields: z.array(z.any()).optional().default([]),
  requireApproval: z.boolean().default(true),
  replayUrl: z.string().nullable().optional().refine((u) => !u || validateWebinarReplayUrl(u).valid, {
    message: "Replay URL must be a valid HTTPS URL",
  }),
  published: z.boolean().default(true),
};

export const adminWebinarCreateSchema = z.discriminatedUnion("meetingProvider", [
  z.object({
    ...baseWebinarFields,
    meetingProvider: z.literal("google_meet"),
    meetingUrl: z.string().refine((u) => validateWebinarMeetingUrl("google_meet", u).valid, {
      message: "Invalid Google Meet URL (must be https://meet.google.com/...)",
    }),
    location: z.string().nullable().optional(),
  }),
  z.object({
    ...baseWebinarFields,
    meetingProvider: z.literal("teams"),
    meetingUrl: z.string().refine((u) => validateWebinarMeetingUrl("teams", u).valid, {
      message: "Invalid Microsoft Teams URL (must be https://teams.microsoft.com/... or https://teams.live.com/...)",
    }),
    location: z.string().nullable().optional(),
  }),
  z.object({
    ...baseWebinarFields,
    meetingProvider: z.literal("zoom"),
    meetingUrl: z.string().refine((u) => validateWebinarMeetingUrl("zoom", u).valid, {
      message: "Invalid Zoom URL (must be https://*.zoom.us/...)",
    }),
    location: z.string().nullable().optional(),
  }),
  z.object({
    ...baseWebinarFields,
    meetingProvider: z.literal("custom"),
    meetingUrl: z.string().refine((u) => validateWebinarMeetingUrl("custom", u).valid, {
      message: "Invalid custom URL (must be valid HTTPS URL without credentials)",
    }),
    location: z.string().nullable().optional(),
  }),
  z.object({
    ...baseWebinarFields,
    meetingProvider: z.literal("in_person"),
    meetingUrl: z.null().optional(),
    location: z.string().trim().min(2, "Location is required for in-person sessions").max(500),
  }),
]);

export type AdminWebinarCreateInput = z.infer<typeof adminWebinarCreateSchema>;
