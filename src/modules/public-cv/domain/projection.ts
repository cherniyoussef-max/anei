import type { CompletedTrack } from "@/server/tracks/public";
import type { PractitionerPublicStatus, PractitionerTarget } from "@/server/practitioner-applications/public";

export type PublicCvCertificateItem = {
  id: string;
  courseTitleFr: string;
  courseTitleAr: string;
  issuedAt: Date;
  verificationCode: string;
};

export type PublicCvTrackItem = {
  trackId: string;
  slug: string;
  field: "AVS" | "SPECIALIST";
  titleFr: string;
  titleAr: string;
  completedAt: Date;
};

export type PublicCvPractitionerBadge = {
  status: "ACTIVE" | "RENEWAL_DUE";
  target: PractitionerTarget;
  level: 1 | 2 | 3;
  levelLabelFr: string | null;
  levelLabelAr: string | null;
  approvedAt: Date | null;
  renewalDueAt: Date | null;
};

export type PublicCvProjection = {
  slug: string;
  indexingEnabled: boolean;
  displayName: string;
  photoUrl: string | null;
  headlineFr: string;
  headlineAr: string;
  aboutFr: string;
  aboutAr: string;
  skills: string[];
  showCertificates: boolean;
  showTracks: boolean;
  showLevel: boolean;
  certificates: PublicCvCertificateItem[];
  completedTracks: PublicCvTrackItem[];
  practitionerBadge: PublicCvPractitionerBadge | null;
  updatedAt: Date;
};

export function sanitizePublicPhotoUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Allow only safe relative root paths (never protocol-relative //) or HTTPS URLs
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return parsed.toString();
  } catch {
    return null;
  }
  return null;
}

export type BuildPublicCvProjectionInput = {
  cv: {
    slug: string;
    enabled: boolean;
    indexingEnabled: boolean;
    headlineFr: string;
    headlineAr: string;
    aboutFr: string;
    aboutAr: string;
    skills: string[];
    showCertificates: boolean;
    showTracks: boolean;
    showLevel: boolean;
    selectedCertificateIds: string[];
    updatedAt: Date;
  };
  holder: {
    name: string;
    photoUrl?: string | null;
  };
  ownedCertificates: ReadonlyArray<{
    id: string;
    courseTitleFr: string;
    courseTitleAr: string;
    issuedAt: Date;
    verificationCode: string;
    revokedAt: Date | null;
  }>;
  completedTracks: ReadonlyArray<CompletedTrack>;
  practitionerStatus: PractitionerPublicStatus | null;
};

/**
 * Pure allow-listed public projection builder.
 * Guarantees private data (email, phone, city, birth date, documents, children, internal IDs)
 * is never included in the returned object, even if extra fields are present on inputs.
 */
export function buildPublicCvProjection(input: BuildPublicCvProjectionInput): PublicCvProjection | null {
  if (!input.cv.enabled || !input.cv.slug) return null;

  const selectedSet = new Set(input.cv.selectedCertificateIds);
  const certificates: PublicCvCertificateItem[] = input.cv.showCertificates
    ? input.ownedCertificates
        .filter((cert) => cert.revokedAt === null && selectedSet.has(cert.id))
        .map((cert) => ({
          id: String(cert.id),
          courseTitleFr: String(cert.courseTitleFr),
          courseTitleAr: String(cert.courseTitleAr),
          issuedAt: new Date(cert.issuedAt),
          verificationCode: String(cert.verificationCode),
        }))
    : [];

  const completedTracks: PublicCvTrackItem[] = input.cv.showTracks
    ? input.completedTracks.map((track) => ({
        trackId: String(track.trackId),
        slug: String(track.slug),
        field: track.field,
        titleFr: String(track.titleFr),
        titleAr: String(track.titleAr),
        completedAt: new Date(track.completedAt),
      }))
    : [];

  const st = input.practitionerStatus;
  const practitionerBadge: PublicCvPractitionerBadge | null =
    input.cv.showLevel &&
    st &&
    (st.status === "ACTIVE" || st.status === "RENEWAL_DUE") &&
    st.target !== null &&
    st.level !== null
      ? {
          status: st.status,
          target: st.target,
          level: st.level,
          levelLabelFr: st.levelLabelFr ?? null,
          levelLabelAr: st.levelLabelAr ?? null,
          approvedAt: st.approvedAt ? new Date(st.approvedAt) : null,
          renewalDueAt: st.renewalDueAt ? new Date(st.renewalDueAt) : null,
        }
      : null;

  return {
    slug: String(input.cv.slug),
    indexingEnabled: Boolean(input.cv.indexingEnabled),
    displayName: String(input.holder.name),
    photoUrl: sanitizePublicPhotoUrl(input.holder.photoUrl),
    headlineFr: String(input.cv.headlineFr),
    headlineAr: String(input.cv.headlineAr),
    aboutFr: String(input.cv.aboutFr),
    aboutAr: String(input.cv.aboutAr),
    skills: Array.isArray(input.cv.skills) ? input.cv.skills.map((s) => String(s)) : [],
    showCertificates: Boolean(input.cv.showCertificates),
    showTracks: Boolean(input.cv.showTracks),
    showLevel: Boolean(input.cv.showLevel),
    certificates,
    completedTracks,
    practitionerBadge,
    updatedAt: new Date(input.cv.updatedAt),
  };
}

export function formatPractitionerLevelBadge(
  badge: {
    target: PractitionerTarget;
    level: 1 | 2 | 3;
    levelLabelFr?: string | null;
    levelLabelAr?: string | null;
  },
  locale: "fr" | "ar" | "en",
): string {
  if (locale === "ar") {
    const role = badge.target === "AVS" ? "مرافق حياة مدرسية معتمد" : "أخصائي معتمد";
    const levelText = badge.levelLabelAr?.trim() || `المستوى ${badge.level}`;
    return `${role} · ${levelText}`;
  }
  if (locale === "en") {
    const role = badge.target === "AVS" ? "Certified AVS" : "Certified Specialist";
    return `${role} · Level ${badge.level}`;
  }
  const role = badge.target === "AVS" ? "AVS certifié" : "Spécialiste certifié";
  const levelText = badge.levelLabelFr?.trim() || `Niveau ${badge.level}`;
  return `${role} · ${levelText}`;
}
