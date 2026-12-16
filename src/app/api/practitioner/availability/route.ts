import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSession } from "@/server/auth/session";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { resolveOwnedPractitionerProfile } from "@/server/practitioners/auth";
import {
  availabilityUpdateSchema,
  computeFreeSlots,
  getPractitionerAvailability,
  replacePractitionerAvailabilityRules,
  type PractitionerDirectoryType,
} from "@/server/practitioners/profile";
import { addDaysIso, getTunisNowParts } from "@/server/practitioners/availability-math";

export const dynamic = "force-dynamic";

const availabilityPutBodySchema = availabilityUpdateSchema.extend({
  profileId: z.string().min(1).max(64).optional(),
  directoryType: z.enum(["AVS", "SPECIALIST"]).optional(),
}).strict();

function revalidatePractitionerPaths(slug: string | null, directoryType: string | null) {
  try {
    revalidatePath("/fr/avs");
    revalidatePath("/ar/avs");
    revalidatePath("/fr/specialistes");
    revalidatePath("/ar/specialistes");
    if (slug) {
      if (directoryType === "SPECIALIST") {
        revalidatePath(`/fr/specialistes/${slug}`);
        revalidatePath(`/ar/specialistes/${slug}`);
      } else {
        revalidatePath(`/fr/avs/${slug}`);
        revalidatePath(`/ar/avs/${slug}`);
      }
    }
  } catch {
    // Non-fatal in worker/test context
  }
}

export async function GET(request: Request) {
  const session = await getSession();
  if (!session?.user) {
    return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401 });
  }

  const url = new URL(request.url);
  const dirParam = url.searchParams.get("directoryType");
  const requestedDirectoryType: PractitionerDirectoryType | null =
    dirParam === "AVS" || dirParam === "SPECIALIST" ? dirParam : null;
  const requestedProfileId = url.searchParams.get("profileId");

  const resolved = await resolveOwnedPractitionerProfile({
    userId: session.user.id,
    requestedDirectoryType,
    requestedProfileId,
  });

  if (!resolved.ok) {
    return NextResponse.json({ ok: false, error: resolved.error }, { status: resolved.status });
  }

  const availability = await getPractitionerAvailability(resolved.profile.id);
  if (!availability) {
    return NextResponse.json({ ok: false, error: "PROFILE_NOT_FOUND" }, { status: 404 });
  }

  const { dateIso: today } = getTunisNowParts();
  const previewSlots = await computeFreeSlots(resolved.profile.id, today, addDaysIso(today, 7));

  return NextResponse.json({
    ok: true,
    profile: availability.profile,
    rules: availability.rules,
    effectiveRules: availability.effectiveRules,
    exceptions: availability.exceptions,
    previewSlots,
  });
}

export async function PUT(request: Request) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ ok: false, error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }

  const session = await getSession();
  if (!session?.user) {
    return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401 });
  }

  if (await isImpersonationActive(await headers())) {
    return NextResponse.json(
      { ok: false, error: "MUTATION_BLOCKED_IN_IMPERSONATION" },
      { status: 403 },
    );
  }

  const rate = await consumeRateLimit(`practitioner-availability:${session.user.id}`, 20, 60, {
    fallbackLimit: 10,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const rawBody = await readLimitedJson(request).catch(() => null);
  const parsed = availabilityPutBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "INVALID_INPUT", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { profileId, directoryType, ...availabilityInput } = parsed.data;
  const resolved = await resolveOwnedPractitionerProfile({
    userId: session.user.id,
    requestedDirectoryType: directoryType ?? null,
    requestedProfileId: profileId ?? null,
  });

  if (!resolved.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: resolved.error,
        message:
          resolved.status === 404
            ? "Aucun profil praticien associé à ce compte."
            : "Accès refusé.",
      },
      { status: resolved.status },
    );
  }

  const result = await replacePractitionerAvailabilityRules({
    profileId: resolved.profile.id,
    actor: { mode: "self", userId: session.user.id },
    input: availabilityInput,
  });

  if (!result.ok) {
    if (result.error === "OVERLAPPING_AVAILABILITY_RULES") {
      return NextResponse.json(
        {
          ok: false,
          error: result.error,
          conflict: result.conflict,
          message: "Deux plages horaires se chevauchent pour le même jour et la même modalité.",
        },
        { status: 400 },
      );
    }
    const status = result.error === "FORBIDDEN" ? 403 : result.error === "NOT_FOUND" ? 404 : 400;
    return NextResponse.json({ ok: false, error: result.error, issues: "issues" in result ? result.issues : undefined }, { status });
  }

  revalidatePractitionerPaths(result.profile.slug, result.profile.directoryType);

  const { dateIso: today } = getTunisNowParts();
  const previewSlots = await computeFreeSlots(result.profile.id, today, addDaysIso(today, 7));

  return NextResponse.json({
    ok: true,
    profile: result.profile,
    rules: result.rules,
    previewSlots,
  });
}
