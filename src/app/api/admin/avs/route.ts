import { NextResponse } from "next/server";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";
import {
  createPractitionerProfileAdmin,
  listAllPractitionersAdmin,
} from "@/server/practitioners/profile";

export async function GET() {
  const session = await getAdminSessionFor("verification.manage");
  if (!session) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  const profiles = await listAllPractitionersAdmin();
  return NextResponse.json({ ok: true, profiles });
}

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const session = await getAdminSessionFor("verification.manage");
  if (!session) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const raw = await readLimitedJson(request).catch(() => null);
  const result = await createPractitionerProfileAdmin({
    adminUserId: session.user.id,
    input: raw,
  });

  if (!result.ok) {
    return NextResponse.json({ error: result.error, issues: result.issues }, { status: 400 });
  }

  return NextResponse.json({ profile: result.profile }, { status: 201 });
}
