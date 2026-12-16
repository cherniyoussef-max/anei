import "server-only";
import { and, desc, eq, gt, isNull, lte, ne, sql } from "drizzle-orm";
import { db } from "@/server/db";
import {
  auditLogs,
  certificates,
  courses,
  practitionerProfiles,
  publicCv,
  publicCvSlugRedirect,
  user,
} from "@/server/db/schema";
import { listCompletedTracks, type CompletedTrack } from "@/server/tracks/public";
import {
  getPractitionerPublicStatus,
  type PractitionerPublicStatus,
} from "@/server/practitioner-applications/public";
import {
  buildPublicCvProjection,
  sanitizePublicPhotoUrl,
  type PublicCvProjection,
} from "@/modules/public-cv/domain/projection";
import {
  publicCvUpdateSchema,
  validatePublicCvSlug,
  type PublicCvUpdateInput,
} from "@/modules/public-cv/domain/validation";

const SLUG_REDIRECT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MIN_VERIFY_DURATION_MS = 45;

export type OwnerCertificateOption = {
  id: string;
  code: string;
  verificationCode: string;
  courseTitleFr: string;
  courseTitleAr: string;
  issuedAt: Date;
};

export type PublicCvOwnerSettings = {
  displayName: string;
  photoUrl: string | null;
  cv: {
    id: string | null;
    enabled: boolean;
    indexingEnabled: boolean;
    slug: string;
    headlineFr: string;
    headlineAr: string;
    aboutFr: string;
    aboutAr: string;
    skills: string[];
    showCertificates: boolean;
    showTracks: boolean;
    showLevel: boolean;
    selectedCertificateIds: string[];
    updatedAt: Date | null;
  };
  availableCertificates: OwnerCertificateOption[];
  completedTracks: CompletedTrack[];
  practitionerStatus: PractitionerPublicStatus;
};

async function getHolderPhotoUrl(userId: string, userImage: string | null): Promise<string | null> {
  const sanitizedUserImg = sanitizePublicPhotoUrl(userImage);
  if (sanitizedUserImg) return sanitizedUserImg;

  const [practitioner] = await db
    .select({ image: practitionerProfiles.image })
    .from(practitionerProfiles)
    .where(eq(practitionerProfiles.userId, userId))
    .limit(1);

  return sanitizePublicPhotoUrl(practitioner?.image);
}

export async function getPublicCvSettingsForOwner(userId: string): Promise<PublicCvOwnerSettings | null> {
  const [owner] = await db
    .select({ id: user.id, name: user.name, image: user.image })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);

  if (!owner) return null;

  const [cvRow, certRows, completedTracks, practitionerStatus, photoUrl] = await Promise.all([
    db.select().from(publicCv).where(eq(publicCv.userId, userId)).limit(1).then((rows) => rows[0] ?? null),
    db
      .select({
        id: certificates.id,
        code: certificates.code,
        verificationCode: certificates.verificationCode,
        courseTitleFr: courses.titleFr,
        courseTitleAr: courses.titleAr,
        issuedAt: certificates.issuedAt,
      })
      .from(certificates)
      .innerJoin(courses, eq(certificates.courseId, courses.id))
      .where(and(eq(certificates.userId, userId), isNull(certificates.revokedAt)))
      .orderBy(desc(certificates.issuedAt)),
    listCompletedTracks(userId),
    getPractitionerPublicStatus(userId),
    getHolderPhotoUrl(userId, owner.image),
  ]);

  const validCertIds = new Set(certRows.map((c) => c.id));
  const selectedIds = cvRow
    ? (Array.isArray(cvRow.selectedCertificateIds) ? cvRow.selectedCertificateIds : []).filter((cid) =>
        validCertIds.has(cid),
      )
    : certRows.map((c) => c.id);

  return {
    displayName: owner.name,
    photoUrl,
    cv: {
      id: cvRow?.id ?? null,
      enabled: cvRow?.enabled ?? false,
      indexingEnabled: cvRow?.indexingEnabled ?? false,
      slug: cvRow?.slug ?? "",
      headlineFr: cvRow?.headlineFr ?? "",
      headlineAr: cvRow?.headlineAr ?? "",
      aboutFr: cvRow?.aboutFr ?? "",
      aboutAr: cvRow?.aboutAr ?? "",
      skills: Array.isArray(cvRow?.skills) ? cvRow.skills : [],
      showCertificates: cvRow?.showCertificates ?? true,
      showTracks: cvRow?.showTracks ?? true,
      showLevel: cvRow?.showLevel ?? true,
      selectedCertificateIds: selectedIds,
      updatedAt: cvRow?.updatedAt ?? null,
    },
    availableCertificates: certRows,
    completedTracks,
    practitionerStatus,
  };
}

export type SlugAvailabilityResult =
  | { valid: false; available: false; reason: "EMPTY" | "TOO_SHORT" | "TOO_LONG" | "INVALID_CHARS" | "RESERVED" }
  | { valid: true; available: boolean; reason?: "SLUG_TAKEN" };

export async function checkPublicCvSlugAvailability(
  userId: string,
  rawSlug: string,
): Promise<SlugAvailabilityResult> {
  const check = validatePublicCvSlug(rawSlug.trim().toLowerCase());
  if (!check.ok) {
    return { valid: false, available: false, reason: check.reason };
  }
  const slug = check.slug;

  const [existingOwnerCv] = await db
    .select({ id: publicCv.id })
    .from(publicCv)
    .where(eq(publicCv.userId, userId))
    .limit(1);

  const [takenByOther] = await db
    .select({ id: publicCv.id })
    .from(publicCv)
    .where(and(eq(publicCv.slug, slug), ne(publicCv.userId, userId)))
    .limit(1);

  if (takenByOther) {
    return { valid: true, available: false, reason: "SLUG_TAKEN" };
  }

  const now = new Date();
  const [activeRedirect] = await db
    .select({ publicCvId: publicCvSlugRedirect.publicCvId })
    .from(publicCvSlugRedirect)
    .where(and(eq(publicCvSlugRedirect.oldSlug, slug), gt(publicCvSlugRedirect.expiresAt, now)))
    .limit(1);

  if (activeRedirect && activeRedirect.publicCvId !== existingOwnerCv?.id) {
    return { valid: true, available: false, reason: "SLUG_TAKEN" };
  }

  return { valid: true, available: true };
}

function isPgUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  if (code === "23505") return true;
  const cause = (error as { cause?: unknown }).cause;
  return Boolean(cause && typeof cause === "object" && (cause as { code?: unknown }).code === "23505");
}

export type UpsertPublicCvResult =
  | { kind: "ok"; id: string; slug: string | null; enabled: boolean; indexingEnabled: boolean; updatedAt: Date }
  | { kind: "invalid_input"; issues: string[] }
  | { kind: "invalid_certificates" }
  | { kind: "slug_taken" };

export async function upsertPublicCvForOwner(
  userId: string,
  rawPayload: unknown,
): Promise<UpsertPublicCvResult> {
  const normalizedPayload =
    rawPayload && typeof rawPayload === "object" && "slug" in rawPayload && typeof (rawPayload as { slug?: unknown }).slug === "string"
      ? { ...(rawPayload as Record<string, unknown>), slug: ((rawPayload as { slug: string }).slug).trim().toLowerCase() }
      : rawPayload;

  const parsed = publicCvUpdateSchema.safeParse(normalizedPayload);
  if (!parsed.success) {
    return {
      kind: "invalid_input",
      issues: parsed.error.issues.map((i) => i.message),
    };
  }

  const data: PublicCvUpdateInput = parsed.data;

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`public_cv:${userId}`}))`);

      // Verify ownership & non-revoked status of selected certificates
      if (data.selectedCertificateIds.length > 0) {
        const owned = await tx
          .select({ id: certificates.id })
          .from(certificates)
          .where(and(eq(certificates.userId, userId), isNull(certificates.revokedAt)));
        const ownedSet = new Set(owned.map((c) => c.id));
        if (data.selectedCertificateIds.some((cid) => !ownedSet.has(cid))) {
          return { kind: "invalid_certificates" as const };
        }
      }

      const [existing] = await tx
        .select()
        .from(publicCv)
        .where(eq(publicCv.userId, userId))
        .limit(1);

      const now = new Date();

      if (data.slug !== null) {
        // Purge expired redirect for target slug
        await tx
          .delete(publicCvSlugRedirect)
          .where(and(eq(publicCvSlugRedirect.oldSlug, data.slug), lte(publicCvSlugRedirect.expiresAt, now)));

        const [takenCv] = await tx
          .select({ id: publicCv.id })
          .from(publicCv)
          .where(and(eq(publicCv.slug, data.slug), ne(publicCv.userId, userId)))
          .limit(1);

        if (takenCv) {
          return { kind: "slug_taken" as const };
        }

        const [activeRedirect] = await tx
          .select({ id: publicCvSlugRedirect.id, publicCvId: publicCvSlugRedirect.publicCvId })
          .from(publicCvSlugRedirect)
          .where(and(eq(publicCvSlugRedirect.oldSlug, data.slug), gt(publicCvSlugRedirect.expiresAt, now)))
          .limit(1);

        if (activeRedirect && activeRedirect.publicCvId !== existing?.id) {
          return { kind: "slug_taken" as const };
        }

        // If reclaiming own previous slug, remove its redirect row so it doesn't self-redirect
        if (activeRedirect && existing && activeRedirect.publicCvId === existing.id) {
          await tx.delete(publicCvSlugRedirect).where(eq(publicCvSlugRedirect.id, activeRedirect.id));
        }
      }

      let savedId: string;
      let savedUpdatedAt: Date;

      if (existing) {
        const [updated] = await tx
          .update(publicCv)
          .set({
            enabled: data.enabled,
            indexingEnabled: data.indexingEnabled,
            slug: data.slug,
            headlineFr: data.headlineFr,
            headlineAr: data.headlineAr,
            aboutFr: data.aboutFr,
            aboutAr: data.aboutAr,
            skills: data.skills,
            showCertificates: data.showCertificates,
            showTracks: data.showTracks,
            showLevel: data.showLevel,
            selectedCertificateIds: data.selectedCertificateIds,
            updatedAt: now,
          })
          .where(eq(publicCv.id, existing.id))
          .returning({ id: publicCv.id, updatedAt: publicCv.updatedAt });

        savedId = updated.id;
        savedUpdatedAt = updated.updatedAt;

        if (existing.slug && data.slug && existing.slug !== data.slug) {
          const expiresAt = new Date(now.getTime() + SLUG_REDIRECT_TTL_MS);
          await tx
            .insert(publicCvSlugRedirect)
            .values({
              oldSlug: existing.slug,
              publicCvId: existing.id,
              expiresAt,
            })
            .onConflictDoUpdate({
              target: publicCvSlugRedirect.oldSlug,
              set: {
                publicCvId: existing.id,
                expiresAt,
              },
            });
        }
      } else {
        const [inserted] = await tx
          .insert(publicCv)
          .values({
            userId,
            enabled: data.enabled,
            indexingEnabled: data.indexingEnabled,
            slug: data.slug,
            headlineFr: data.headlineFr,
            headlineAr: data.headlineAr,
            aboutFr: data.aboutFr,
            aboutAr: data.aboutAr,
            skills: data.skills,
            showCertificates: data.showCertificates,
            showTracks: data.showTracks,
            showLevel: data.showLevel,
            selectedCertificateIds: data.selectedCertificateIds,
            createdAt: now,
            updatedAt: now,
          })
          .returning({ id: publicCv.id, updatedAt: publicCv.updatedAt });

        savedId = inserted.id;
        savedUpdatedAt = inserted.updatedAt;
      }

      await tx.insert(auditLogs).values({
        actorUserId: userId,
        action: "public_cv.updated",
        entityType: "public_cv",
        entityId: savedId,
        metadata: {
          enabled: data.enabled,
          indexingEnabled: data.indexingEnabled,
          slugChanged: Boolean(existing?.slug && data.slug && existing.slug !== data.slug),
        },
      });

      return {
        kind: "ok" as const,
        id: savedId,
        slug: data.slug,
        enabled: data.enabled,
        indexingEnabled: data.indexingEnabled,
        updatedAt: savedUpdatedAt,
      };
    });
  } catch (error) {
    if (isPgUniqueViolation(error)) {
      return { kind: "slug_taken" };
    }
    throw error;
  }
}

export type ResolvePublicCvResult =
  | { kind: "ok"; cv: PublicCvProjection }
  | { kind: "redirect"; targetSlug: string }
  | { kind: "not_found" };

export async function resolvePublicCvBySlug(rawSlug: string): Promise<ResolvePublicCvResult> {
  const normalized = rawSlug.trim().toLowerCase();
  const check = validatePublicCvSlug(normalized);
  if (!check.ok) {
    return { kind: "not_found" };
  }
  const slug = check.slug;

  const [direct] = await db
    .select({
      cv: publicCv,
      holderName: user.name,
      holderImage: user.image,
    })
    .from(publicCv)
    .innerJoin(user, eq(publicCv.userId, user.id))
    .where(and(eq(publicCv.slug, slug), eq(publicCv.enabled, true)))
    .limit(1);

  if (!direct || !direct.cv.slug) {
    const now = new Date();
    const [redirectRow] = await db
      .select({
        targetSlug: publicCv.slug,
        enabled: publicCv.enabled,
      })
      .from(publicCvSlugRedirect)
      .innerJoin(publicCv, eq(publicCvSlugRedirect.publicCvId, publicCv.id))
      .where(
        and(
          eq(publicCvSlugRedirect.oldSlug, slug),
          gt(publicCvSlugRedirect.expiresAt, now),
          eq(publicCv.enabled, true),
        ),
      )
      .limit(1);

    if (redirectRow?.targetSlug && redirectRow.targetSlug !== slug) {
      return { kind: "redirect", targetSlug: redirectRow.targetSlug };
    }
    return { kind: "not_found" };
  }

  const userId = direct.cv.userId;
  const [certRows, completedTracks, practitionerStatus, photoUrl] = await Promise.all([
    direct.cv.showCertificates
      ? db
          .select({
            id: certificates.id,
            courseTitleFr: courses.titleFr,
            courseTitleAr: courses.titleAr,
            issuedAt: certificates.issuedAt,
            verificationCode: certificates.verificationCode,
            revokedAt: certificates.revokedAt,
          })
          .from(certificates)
          .innerJoin(courses, eq(certificates.courseId, courses.id))
          .where(and(eq(certificates.userId, userId), isNull(certificates.revokedAt)))
          .orderBy(desc(certificates.issuedAt))
      : Promise.resolve([]),
    direct.cv.showTracks ? listCompletedTracks(userId) : Promise.resolve([]),
    direct.cv.showLevel ? getPractitionerPublicStatus(userId) : Promise.resolve(null),
    getHolderPhotoUrl(userId, direct.holderImage),
  ]);

  const projection = buildPublicCvProjection({
    cv: {
      slug: direct.cv.slug,
      enabled: direct.cv.enabled,
      indexingEnabled: direct.cv.indexingEnabled,
      headlineFr: direct.cv.headlineFr,
      headlineAr: direct.cv.headlineAr,
      aboutFr: direct.cv.aboutFr,
      aboutAr: direct.cv.aboutAr,
      skills: Array.isArray(direct.cv.skills) ? direct.cv.skills : [],
      showCertificates: direct.cv.showCertificates,
      showTracks: direct.cv.showTracks,
      showLevel: direct.cv.showLevel,
      selectedCertificateIds: Array.isArray(direct.cv.selectedCertificateIds)
        ? direct.cv.selectedCertificateIds
        : [],
      updatedAt: direct.cv.updatedAt,
    },
    holder: {
      name: direct.holderName,
      photoUrl,
    },
    ownedCertificates: certRows,
    completedTracks,
    practitionerStatus,
  });

  if (!projection) return { kind: "not_found" };
  return { kind: "ok", cv: projection };
}

export async function listIndexablePublicCvSlugs(): Promise<Array<{ slug: string; updatedAt: Date }>> {
  const rows = await db
    .select({
      slug: publicCv.slug,
      updatedAt: publicCv.updatedAt,
    })
    .from(publicCv)
    .where(and(eq(publicCv.enabled, true), eq(publicCv.indexingEnabled, true)));

  return rows.filter((row): row is { slug: string; updatedAt: Date } => Boolean(row.slug));
}

export type CertificateVerificationResult =
  | {
      status: "valid";
      holderName: string;
      courseTitleFr: string;
      courseTitleAr: string;
      issuedAt: Date;
    }
  | {
      status: "revoked";
      holderName: string;
      courseTitleFr: string;
      courseTitleAr: string;
      issuedAt: Date;
    }
  | {
      status: "unknown";
    };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Looks up a certificate by its unguessable verification_code with a constant
 * minimum response time floor so unknown codes match known code timing.
 * Returns only status, holder's name, course title, and issue date — nothing else.
 */
export async function verifyCertificateByCodeConstantTime(
  rawCode: string,
): Promise<CertificateVerificationResult> {
  const startedAt = performance.now();
  const normalized = rawCode.trim();

  let result: CertificateVerificationResult = { status: "unknown" };

  try {
    const validFormat = /^[a-zA-Z0-9_-]{8,128}$/.test(normalized);
    if (validFormat) {
      const [row] = await db
        .select({
          holderName: user.name,
          courseTitleFr: courses.titleFr,
          courseTitleAr: courses.titleAr,
          issuedAt: certificates.issuedAt,
          revokedAt: certificates.revokedAt,
        })
        .from(certificates)
        .innerJoin(courses, eq(certificates.courseId, courses.id))
        .innerJoin(user, eq(certificates.userId, user.id))
        .where(eq(certificates.verificationCode, normalized))
        .limit(1);

      if (row) {
        result = row.revokedAt
          ? {
              status: "revoked",
              holderName: row.holderName,
              courseTitleFr: row.courseTitleFr,
              courseTitleAr: row.courseTitleAr,
              issuedAt: row.issuedAt,
            }
          : {
              status: "valid",
              holderName: row.holderName,
              courseTitleFr: row.courseTitleFr,
              courseTitleAr: row.courseTitleAr,
              issuedAt: row.issuedAt,
            };
      }
    }
  } finally {
    const elapsed = performance.now() - startedAt;
    if (elapsed < MIN_VERIFY_DURATION_MS) {
      await sleep(MIN_VERIFY_DURATION_MS - elapsed);
    }
  }

  return result;
}
