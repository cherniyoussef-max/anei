import { NextResponse } from "next/server";
import { verifyCertificateByCodeConstantTime } from "@/server/public-cv/service";
import { consumeRateLimit, requestFingerprint } from "@/server/security/rate-limit";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const ipKey = requestFingerprint(request);
  const rate = await consumeRateLimit(`cert-verify-ip:${ipKey}`, 30, 60);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      {
        status: 429,
        headers: {
          "Retry-After": String(rate.retryAfterSeconds),
          "Cache-Control": "private, no-store",
        },
      },
    );
  }

  const { code } = await params;
  const verification = await verifyCertificateByCodeConstantTime(code);

  if (verification.status === "unknown") {
    return NextResponse.json(
      { status: "unknown" },
      { status: 200, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  return NextResponse.json(
    {
      status: verification.status,
      holderName: verification.holderName,
      courseTitleFr: verification.courseTitleFr,
      courseTitleAr: verification.courseTitleAr,
      issuedAt: verification.issuedAt.toISOString(),
    },
    { status: 200, headers: { "Cache-Control": "private, no-store" } },
  );
}
