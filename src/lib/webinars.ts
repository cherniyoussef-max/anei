export * from "./webinar-meta";

import crypto from "node:crypto";
import { parseStrictHttpsUrl } from "@/lib/security/url-allowlist";

const ICS_CONTROL_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Generates a unique, cryptographically secure one-time access pass code.
 * Uses CSPRNG with 128 bits of entropy (16 bytes).
 * Example: "MEET-A1B2C3D4-E5F67890-12345678-90ABCDEF"
 */
export function generateAccessCode(prefix = "MEET"): string {
  const hex = crypto.randomBytes(16).toString("hex").toUpperCase();
  return `${prefix}-${hex.slice(0, 8)}-${hex.slice(8, 16)}-${hex.slice(16, 24)}-${hex.slice(24, 32)}`;
}

/**
 * Computes deterministic SHA-256 hash of an access code for secure database storage.
 */
export function hashAccessCode(code: string): string {
  return crypto.createHash("sha256").update(code.trim().toUpperCase()).digest("hex");
}

/**
 * Escapes RFC 5545 Section 3.3.11 TEXT values cleanly without double-escaping:
 * backslashes first, then semicolons, commas, and line breaks.
 */
export function escapeIcsText(value: string): string {
  return value
    .replace(ICS_CONTROL_REGEX, "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

function sanitizeSafeMeetingUrl(meetingUrl?: string | null): string | undefined {
  return parseStrictHttpsUrl(meetingUrl)?.toString();
}

/**
 * Generates an instant Google Calendar event creation URL.
 */
export function buildGoogleCalendarUrl(input: {
  title: string;
  description: string;
  startsAt: Date;
  durationMinutes: number;
  meetingUrl?: string | null;
  location?: string | null;
}): string {
  const start = new Date(input.startsAt);
  const end = new Date(start.getTime() + (input.durationMinutes || 60) * 60000);

  const formatGCalDate = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

  const safeMeetingUrl = sanitizeSafeMeetingUrl(input.meetingUrl);

  const safeLocation = (input.location || safeMeetingUrl || "En ligne (Webinaire ANEI)").slice(0, 250);

  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: input.title,
    dates: `${formatGCalDate(start)}/${formatGCalDate(end)}`,
    details: `${input.description}\n\n${safeMeetingUrl ? `Lien de connexion direct :\n${safeMeetingUrl}` : safeLocation}`,
    location: safeLocation,
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/**
 * Generates RFC 5545 compliant iCalendar content (.ics) for Outlook, Teams, and Apple Calendar.
 */
export function generateIcsCalendar(input: {
  id: string;
  title: string;
  description: string;
  startsAt: Date;
  durationMinutes: number;
  meetingUrl?: string | null;
  location?: string | null;
  organizerName?: string;
  organizerEmail?: string;
}): string {
  const start = new Date(input.startsAt);
  const end = new Date(start.getTime() + (input.durationMinutes || 60) * 60000);
  const now = new Date();

  const formatIcsDate = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

  const safeMeetingUrl = sanitizeSafeMeetingUrl(input.meetingUrl);
  const safeId = input.id.replace(/[^a-zA-Z0-9._-]/g, "-");

  const cleanSummary = escapeIcsText(input.title.replace(/\r?\n|\r/g, " "));
  const cleanDescription = escapeIcsText(
    input.description + (safeMeetingUrl ? `\n\nLien de connexion : ${safeMeetingUrl}` : ""),
  );
  const cleanLocation = escapeIcsText(input.location || safeMeetingUrl || "En ligne (Webinaire ANEI)");

  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ANEI Academy//Webinars//FR",
    "CALSCALE:GREGORIAN",
    "METHOD:REQUEST",
    "BEGIN:VEVENT",
    `UID:webinar-${safeId}@anei.education`,
    `DTSTAMP:${formatIcsDate(now)}`,
    `DTSTART:${formatIcsDate(start)}`,
    `DTEND:${formatIcsDate(end)}`,
    `SUMMARY:${cleanSummary}`,
    `DESCRIPTION:${cleanDescription}`,
    `LOCATION:${cleanLocation}`,
    safeMeetingUrl ? `URL:${safeMeetingUrl}` : "",
    "ORGANIZER;CN=Académie ANEI:mailto:contact@anei.education",
    "STATUS:CONFIRMED",
    "SEQUENCE:0",
    "BEGIN:VALARM",
    "TRIGGER:-PT15M",
    "ACTION:DISPLAY",
    `DESCRIPTION:Rappel : ${cleanSummary} commence dans 15 minutes`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ]
    .filter(Boolean)
    .join("\r\n");
}

export * from "./webinar-validation";
