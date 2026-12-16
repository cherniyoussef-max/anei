import "server-only";
import { hasActivePersona } from "@/server/queries/personas";
import {
  getPractitionerProfile,
  type PractitionerDirectoryType,
} from "@/server/practitioners/profile";
import type { PractitionerProfileRow } from "@/server/db/schema";

export type ResolvePractitionerResult =
  | { ok: true; profile: PractitionerProfileRow; directoryType: PractitionerDirectoryType }
  | { ok: false; status: 403 | 404; error: "FORBIDDEN" | "PROFILE_NOT_FOUND" };

/**
 * Resolves the practitioner profile for an authenticated caller and enforces
 * active persona + strict server-side ownership (`profile.userId === userId`).
 */
export async function resolveOwnedPractitionerProfile(params: {
  userId: string;
  requestedDirectoryType?: PractitionerDirectoryType | null;
  requestedProfileId?: string | null;
}): Promise<ResolvePractitionerResult> {
  const [hasSpecialist, hasAvs] = await Promise.all([
    hasActivePersona(params.userId, "SPECIALIST"),
    hasActivePersona(params.userId, "AVS"),
  ]);

  if (!hasSpecialist && !hasAvs) {
    return { ok: false, status: 403, error: "FORBIDDEN" };
  }

  if (params.requestedProfileId) {
    const profile = await getPractitionerProfile({ id: params.requestedProfileId });
    if (!profile) {
      return { ok: false, status: 404, error: "PROFILE_NOT_FOUND" };
    }
    if (profile.userId !== params.userId) {
      return { ok: false, status: 403, error: "FORBIDDEN" };
    }
    const dirType: PractitionerDirectoryType = profile.directoryType === "SPECIALIST" ? "SPECIALIST" : "AVS";
    if ((dirType === "SPECIALIST" && !hasSpecialist) || (dirType === "AVS" && !hasAvs)) {
      return { ok: false, status: 403, error: "FORBIDDEN" };
    }
    return { ok: true, profile, directoryType: dirType };
  }

  if (params.requestedDirectoryType === "SPECIALIST") {
    if (!hasSpecialist) return { ok: false, status: 403, error: "FORBIDDEN" };
    const profile = await getPractitionerProfile({ userId: params.userId, directoryType: "SPECIALIST" });
    if (!profile) return { ok: false, status: 404, error: "PROFILE_NOT_FOUND" };
    return { ok: true, profile, directoryType: "SPECIALIST" };
  }

  if (params.requestedDirectoryType === "AVS") {
    if (!hasAvs) return { ok: false, status: 403, error: "FORBIDDEN" };
    const profile = await getPractitionerProfile({ userId: params.userId, directoryType: "AVS" });
    if (!profile) return { ok: false, status: 404, error: "PROFILE_NOT_FOUND" };
    return { ok: true, profile, directoryType: "AVS" };
  }

  // Default precedence: SPECIALIST then AVS
  if (hasSpecialist) {
    const specProfile = await getPractitionerProfile({ userId: params.userId, directoryType: "SPECIALIST" });
    if (specProfile) return { ok: true, profile: specProfile, directoryType: "SPECIALIST" };
  }
  if (hasAvs) {
    const avsProf = await getPractitionerProfile({ userId: params.userId, directoryType: "AVS" });
    if (avsProf) return { ok: true, profile: avsProf, directoryType: "AVS" };
  }

  return { ok: false, status: 404, error: "PROFILE_NOT_FOUND" };
}
