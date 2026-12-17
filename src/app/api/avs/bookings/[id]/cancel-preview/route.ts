import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/server/auth/session";
import { getBookingCancellationPreview } from "@/server/practitioners/booking-cancellation";
import { consumeRateLimit } from "@/server/security/rate-limit";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user) {
    return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401 });
  }

  const rate = await consumeRateLimit(`booking-cancel-preview:${session.user.id}`, 60, 60, { fallbackLimit: 30 });
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const bookingId = z.string().trim().min(1).max(64).safeParse((await params).id);
  if (!bookingId.success) {
    return NextResponse.json({ ok: false, error: "INVALID_INPUT" }, { status: 400 });
  }

  const preview = await getBookingCancellationPreview({
    bookingId: bookingId.data,
    actorId: session.user.id,
    actorRole: "FAMILY",
  });

  if (preview.kind === "missing") {
    return NextResponse.json({ ok: false, error: "BOOKING_NOT_FOUND" }, { status: 404 });
  }
  if (preview.kind === "forbidden") {
    return NextResponse.json({ ok: false, error: "FORBIDDEN" }, { status: 403 });
  }

  return NextResponse.json({ ok: true, preview });
}
