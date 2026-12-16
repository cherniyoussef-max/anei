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
  computeFreeSlots,
  createPractitionerAvailabilityException,
} from "@/server/practitioners/profile";
import {
  addDaysIso,
  availabilityExceptionInputSchema,
  getTunisNowParts,
} from "@/server/practitioners/availability-math";

export const dynamic = "force-dynamic";

const createExceptionBodySchema = availabilityExceptionInputSchema.extend({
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
      const base = directoryType === "SPECIALIST" ? "specialistes" : "avs";
      revalidatePath(`/fr/${base}/${slug}`);
      revalidatePath(`/ar/${base}/${slug}`);
    }
  } catch {
    // Non-fatal in worker/test context
  }
}

export async function POST(request: Request) {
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

  const rate = await consumeRateLimit(`practitioner-availability-exc:${session.user.id}`, 30, 60, {
    fallbackLimit: 15,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const rawBody = await readLimitedJson(request).catch(() => null);
  const parsed = createExceptionBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "INVALID_INPUT", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { profileId, directoryType, ...exceptionInput } = parsed.data;
  const resolved = await resolveOwnedPractitionerProfile({
    userId: session.user.id,
    requestedDirectoryType: directoryType ?? null,
    requestedProfileId: profileId ?? null,
  });

  if (!resolved.ok) {
    return NextResponse.json({ ok: false, error: resolved.error }, { status: resolved.status });
  }

  const result = await createPractitionerAvailabilityException({
    profileId: resolved.profile.id,
    actor: { mode: "self", userId: session.user.id },
    input: exceptionInput,
  });

  if (!result.ok) {
    const status = result.error === "FORBIDDEN" ? 403 : result.error === "NOT_FOUND" ? 404 : 400;
    return NextResponse.json({ ok: false, error: result.error, issues: "issues" in result ? result.issues : undefined }, { status });
  }

  revalidatePractitionerPaths(result.profile.slug, result.profile.directoryType);

  const { dateIso: today } = getTunisNowParts();
  const previewSlots = await computeFreeSlots(resolved.profile.id, today, addDaysIso(today, 7));

  return NextResponse.json(
    { ok: true, exception: result.exception, previewSlots },
    { status: 201 },
  );
}
