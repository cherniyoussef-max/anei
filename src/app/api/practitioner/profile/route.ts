import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { getSession } from "@/server/auth/session";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { resolveOwnedPractitionerProfile } from "@/server/practitioners/auth";
import {
  practitionerSelfUpdateSchema,
  updatePractitionerProfile,
  type PractitionerDirectoryType,
} from "@/server/practitioners/profile";

const profilePatchBodySchema = practitionerSelfUpdateSchema.extend({
  profileId: z.string().min(1).max(64).optional(),
  directoryType: z.enum(["AVS", "SPECIALIST"]).optional(),
}).strict();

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

  return NextResponse.json({ ok: true, profile: resolved.profile });
}

export async function PATCH(request: Request) {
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

  const rate = await consumeRateLimit(`practitioner-profile-update:${session.user.id}`, 20, 60, {
    fallbackLimit: 10,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const rawBody = await readLimitedJson(request).catch(() => null);
  const parsed = profilePatchBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "INVALID_INPUT", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { profileId, directoryType, ...updatePayload } = parsed.data;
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

  const result = await updatePractitionerProfile({
    profileId: resolved.profile.id,
    actor: { mode: "self", userId: session.user.id },
    input: updatePayload,
  });

  if (!result.ok) {
    const status = result.error === "FORBIDDEN" ? 403 : result.error === "NOT_FOUND" ? 404 : 400;
    return NextResponse.json({ ok: false, error: result.error, issues: result.issues }, { status });
  }

  return NextResponse.json({ ok: true, profile: result.profile });
}
