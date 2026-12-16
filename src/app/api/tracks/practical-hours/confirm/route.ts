import { NextResponse } from "next/server";
import { z } from "zod";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { getSession } from "@/server/auth/session";
import { isTrustedMutation } from "@/server/security/origin";
import { consumeRateLimit, requestFingerprint } from "@/server/security/rate-limit";
import { readLimitedJson } from "@/server/security/request-body";
import { decidePracticalHoursByToken } from "@/server/tracks/service";
import { hashPracticalHoursToken } from "@/server/tracks/tokens";

const noStore = { "Cache-Control": "private, no-store" } as const;

const schema = z
  .object({
    token: z.string().trim().min(16).max(256),
    decision: z.enum(["CONFIRMED", "REJECTED"]),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403, headers: noStore });
  }
  const previewBlocked = await rejectIfPreviewReadOnly(request.headers);
  if (previewBlocked) return previewBlocked;

  const ipRate = await consumeRateLimit(
    `practical-hours-confirm:${requestFingerprint(request)}`,
    20,
    600,
    { fallbackLimit: 10 },
  );
  if (!ipRate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { ...noStore, "Retry-After": String(ipRate.retryAfterSeconds) } },
    );
  }

  const parsed = schema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400, headers: noStore });
  }

  const tokenHashPrefix = hashPracticalHoursToken(parsed.data.token).slice(0, 16);
  const tokenRate = await consumeRateLimit(`practical-hours-token:${tokenHashPrefix}`, 10, 600, {
    fallbackLimit: 5,
  });
  if (!tokenRate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { ...noStore, "Retry-After": String(tokenRate.retryAfterSeconds) } },
    );
  }

  const session = await getSession();
  const result = await decidePracticalHoursByToken(
    parsed.data.token,
    parsed.data.decision,
    parsed.data.reason,
    session?.user.id ?? null,
  );

  if (result.kind !== "ok") {
    const statusMap = {
      invalid: 404,
      supervisor_is_self: 403,
      already_used: 409,
      expired: 410,
    } as const;
    return NextResponse.json(
      {
        error: result.kind.toUpperCase(),
        ...(result.kind === "already_used" ? { status: result.status } : {}),
      },
      { status: statusMap[result.kind], headers: noStore },
    );
  }

  return NextResponse.json(
    { ok: true, status: result.status, confirmedVia: result.confirmedVia, hours: result.hours },
    { headers: noStore },
  );
}
