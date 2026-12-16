import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { db } from "@/server/db";
import { auditLogs } from "@/server/db/schema";
import { getSession } from "@/server/auth/session";
import { hasActivePersona } from "@/server/queries/personas";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { consumeRateLimit, requestFingerprint } from "@/server/security/rate-limit";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import {
  getPractitionerProfile,
  updatePractitionerProfile,
  upsertPractitionerProfileForUserTx,
} from "@/server/practitioners/profile";

const profileSchema = z
  .object({
    displayName: z.string().trim().min(2).max(120).optional(),
    cityFr: z.string().trim().min(2).max(120),
    cityAr: z.string().trim().min(2).max(120),
    governorateFr: z.string().trim().min(2).max(100),
    governorateAr: z.string().trim().min(2).max(100),
    specialtyFr: z.string().trim().min(2).max(180),
    specialtyAr: z.string().trim().min(2).max(180),
    availabilityFr: z.string().trim().min(2).max(180),
    availabilityAr: z.string().trim().min(2).max(180),
    interventionDomains: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    pedagogicalMethods: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    schoolsCoveredFr: z.string().trim().max(300).optional(),
    schoolsCoveredAr: z.string().trim().max(300).optional(),
    hourlyRateTnd: z.coerce.number().min(5).max(300).optional(),
    experienceYears: z.coerce.number().int().min(0).max(50).optional(),
    phone: z.string().trim().max(30).optional(),
    email: z.string().trim().email().max(200).optional(),
    bioFr: z.string().trim().max(3000).optional(),
    bioAr: z.string().trim().max(3000).optional(),
    addressFr: z.string().trim().max(200).optional(),
    addressAr: z.string().trim().max(200).optional(),
  })
  .strict();

export async function GET() {
  const session = await getSession();
  if (!session?.user) {
    return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401 });
  }

  if (!(await hasActivePersona(session.user.id, "AVS"))) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const profile = await getPractitionerProfile({
    userId: session.user.id,
    directoryType: "AVS",
  });

  return NextResponse.json({ ok: true, profile: profile ?? null });
}

export async function PATCH(request: Request) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ ok: false, error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }

  const rate = await consumeRateLimit(`avs-profile-update:${requestFingerprint(request)}`, 30, 3600);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const session = await getSession();
  if (!session?.user) {
    return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401 });
  }

  if (!(await hasActivePersona(session.user.id, "AVS")) || (await isImpersonationActive(await headers()))) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const body = await readLimitedJson(request).catch(() => null);
  const parsed = profileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "INVALID_INPUT", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const existing = await getPractitionerProfile({
    userId: session.user.id,
    directoryType: "AVS",
  });

  const hourlyRateMillimes =
    parsed.data.hourlyRateTnd !== undefined ? Math.round(parsed.data.hourlyRateTnd * 1000) : undefined;

  const dataToSave = {
    displayName: parsed.data.displayName || session.user.name,
    cityFr: parsed.data.cityFr,
    cityAr: parsed.data.cityAr,
    governorateFr: parsed.data.governorateFr,
    governorateAr: parsed.data.governorateAr,
    specialtyFr: parsed.data.specialtyFr,
    specialtyAr: parsed.data.specialtyAr,
    availabilityFr: parsed.data.availabilityFr,
    availabilityAr: parsed.data.availabilityAr,
    interventionDomains: parsed.data.interventionDomains,
    pedagogicalMethods: parsed.data.pedagogicalMethods,
    schoolsCoveredFr: parsed.data.schoolsCoveredFr ?? "",
    schoolsCoveredAr: parsed.data.schoolsCoveredAr ?? "",
    hourlyRateMillimes: hourlyRateMillimes ?? 25000,
    experienceYears: parsed.data.experienceYears ?? 3,
    phone: parsed.data.phone || null,
    email: parsed.data.email || session.user.email,
    bioFr: parsed.data.bioFr ?? "",
    bioAr: parsed.data.bioAr ?? "",
    addressFr: parsed.data.addressFr ?? "",
    addressAr: parsed.data.addressAr ?? "",
  };

  if (existing) {
    const result = await updatePractitionerProfile({
      profileId: existing.id,
      actor: { mode: "self", userId: session.user.id },
      input: dataToSave,
    });
    if (!result.ok) {
      const status = result.error === "FORBIDDEN" ? 403 : result.error === "NOT_FOUND" ? 404 : 400;
      return NextResponse.json({ ok: false, error: result.error, issues: result.issues }, { status });
    }
    return NextResponse.json({ ok: true, profile: result.profile });
  }

  const created = await db.transaction(async (tx) => {
    const profile = await upsertPractitionerProfileForUserTx(tx, {
      userId: session.user.id,
      directoryType: "AVS",
      values: {
        ...dataToSave,
        certified: false,
        visible: false,
      },
      slugBase: dataToSave.displayName,
    });
    await tx.insert(auditLogs).values({
      actorUserId: session.user.id,
      action: "practitioner.profile.create",
      entityType: "avs_profiles",
      entityId: profile.id,
      metadata: { directoryType: "AVS" },
    });
    return profile;
  });

  return NextResponse.json({ ok: true, profile: created });
}
