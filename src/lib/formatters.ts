import type { Locale } from "@/types";

/**
 * Formats a Tunisian or international phone number into a readable, consistent string:
 * e.g. "+216 71 840 100" or "+216 73 360 220"
 */
export function formatTunisianPhone(phone: string): string {
  if (!phone) return "";
  const cleaned = phone.replace(/[^\d+]/g, "");

  // Format +216XXXXXXXX (8 digits after +216)
  if (cleaned.startsWith("+216") && cleaned.length === 12) {
    const area = cleaned.slice(4, 6);
    const mid = cleaned.slice(6, 9);
    const end = cleaned.slice(9, 12);
    return `+216 ${area} ${mid} ${end}`;
  }

  // Format 216XXXXXXXX (without leading +)
  if (cleaned.startsWith("216") && cleaned.length === 11) {
    const area = cleaned.slice(3, 5);
    const mid = cleaned.slice(5, 8);
    const end = cleaned.slice(8, 11);
    return `+216 ${area} ${mid} ${end}`;
  }

  // Format 8-digit local number (e.g. 71840100)
  if (cleaned.length === 8 && /^\d+$/.test(cleaned)) {
    const area = cleaned.slice(0, 2);
    const mid = cleaned.slice(2, 5);
    const end = cleaned.slice(5, 8);
    return `+216 ${area} ${mid} ${end}`;
  }

  return phone;
}

/**
 * Returns localized currency ("50 DT" in FR, Arabic dinars in AR) or "Gratuit" / "مجاني" if value is 0.
 */
export function formatAccessiblePrice(millimes: number, locale: Locale): string {
  if (!millimes || millimes === 0) {
    if (locale === "ar") return "مجاني";
    if (locale === "en") return "Free";
    return "Gratuit";
  }

  const amount = millimes / 1000;
  if (locale === "ar") {
    const formatted = new Intl.NumberFormat("ar-TN", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 3,
    }).format(amount);
    return `${formatted} د.ت`;
  }

  const formatted = new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-TN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 3,
  }).format(amount);
  return `${formatted} DT`;
}

const LEADING_NAME_TITLES = new Set([
  "dr",
  "dre",
  "pr",
  "prof",
  "m",
  "mme",
  "mlle",
  "mr",
  "mrs",
  "ms",
  "د",
  "أ",
  "ا",
  "الدكتور",
  "الدكتورة",
  "الأستاذ",
  "الأستاذة",
  "الاستاذ",
  "الاستاذة",
  "البروفيسور",
]);

const DOTTED_TITLE_PREFIX_RE = /^(?:dr|dre|pr|prof|m|mme|mlle|mr|mrs|ms|د|أ)\.(?=\p{L})/iu;

function extractNameTokens(name: string | null | undefined): string[] {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return [];

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const result: string[] = [];
  let skippingTitles = true;

  for (const rawToken of tokens) {
    if (skippingTitles) {
      const token = rawToken.replace(DOTTED_TITLE_PREFIX_RE, "");
      const normalized = token.replace(/[.:،,]+$/g, "").toLowerCase();
      if (!normalized || LEADING_NAME_TITLES.has(normalized)) {
        continue;
      }
      skippingTitles = false;
      result.push(token);
    } else {
      result.push(rawToken);
    }
  }

  return result;
}

/**
 * Extracts a person's first given name while skipping leading academic or civil titles (FR/EN/AR).
 * Falls back to `fallback` when empty or when only titles are present.
 */
export function getFirstName(name: string | null | undefined, fallback = "ANEI"): string {
  const tokens = extractNameTokens(name);
  return tokens[0] ?? fallback;
}

/**
 * Computes two-character initials while skipping leading academic or civil titles (FR/EN/AR).
 * E.g. "Dr. Amina Trabelsi" -> "AT", "Mohamed Ali Jebali" -> "MJ".
 */
export function getInitials(
  name: string | null | undefined,
  locale: Locale = "fr",
  fallback = "AN",
): string {
  const tokens = extractNameTokens(name);
  if (tokens.length === 0) return fallback;
  const intlLocale = locale === "ar" ? "ar-TN" : locale === "en" ? "en" : "fr";
  if (tokens.length === 1) {
    return Array.from(tokens[0]).slice(0, 2).join("").toLocaleUpperCase(intlLocale);
  }
  const firstChar = Array.from(tokens[0])[0] ?? "";
  const lastChar = Array.from(tokens[tokens.length - 1])[0] ?? "";
  return `${firstChar}${lastChar}`.toLocaleUpperCase(intlLocale) || fallback;
}

/**
 * Formats a city + governorate display line without duplicating the governorate name
 * when it already appears in the city label (e.g. "Tunis (El Menzah)" + "Tunis").
 */
export function formatCityGovernorate(
  city: string | null | undefined,
  governorate?: string | null,
): string {
  const cleanCity = (city ?? "").trim();
  const cleanGov = (governorate ?? "").trim();
  if (!cleanCity) return cleanGov;
  if (!cleanGov) return cleanCity;
  if (cleanCity.toLowerCase().includes(cleanGov.toLowerCase())) {
    return cleanCity;
  }
  return `${cleanCity} (${cleanGov})`;
}


