import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { getSession } from "@/server/auth/session";
import { isTrustedMutation } from "@/server/security/origin";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { resolveOwnedPractitionerProfile } from "@/server/practitioners/auth";
import {
  computeFreeSlots,
  deletePractitionerAvailabilityException,
  type PractitionerDirectoryType,
} from "@/server/practitioners/profile";
import { addDaysIso, getTunisNowParts } from "@/server/practitioners/availability-math";

export const dynamic = "force-dynamic";

function revalidatePractitionerPaths(slug: string | null, directoryType: string | null) {
  try {
    revalidatePath("/fr/avs");
    revalidatePath("/ar/avs");
    revalidatePath("/fr/specialistes");
    revalidatePath("/ar/specialistes");
    if (slug) {
      const base = directoryType === "SPECIALIST" ? "specialistes" : "avs";
      revalidatePath(`/fr/${base}/${slug}`);
      revalidatePath(`/ar/${base}/${slug}`);
    }
  } catch {
    // Non-fatal in worker/test context
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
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

  const rate = await consumeRateLimit(`practitioner-availability-exc-del:${session.user.id}`, 30, 60, {
    fallbackLimit: 15,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const { id: exceptionId } = await params;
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

  const result = await deletePractitionerAvailabilityException({
    profileId: resolved.profile.id,
    exceptionId,
    actor: { mode: "self", userId: session.user.id },
  });

  if (!result.ok) {
    const status =
      result.error === "FORBIDDEN"
        ? 403
        : result.error === "NOT_FOUND" || result.error === "EXCEPTION_NOT_FOUND"
          ? 404
          : 400;
    return NextResponse.json({ ok: false, error: result.error }, { status });
  }

  revalidatePractitionerPaths(result.profile.slug, result.profile.directoryType);

  const { dateIso: today } = getTunisNowParts();
  const previewSlots = await computeFreeSlots(resolved.profile.id, today, addDaysIso(today, 7));

  return NextResponse.json({ ok: true, previewSlots });
}
