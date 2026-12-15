import { NextResponse } from "next/server";
import { verifyStreamWebhookSignature, syncVideoAssetStatus } from "@/server/media/cloudflare-stream";
import { logger } from "@/server/security/logger";

const noStore = { "Cache-Control": "private, no-store" } as const;
const MAX_SIGNATURE_AGE_SECONDS = 5 * 60;

function extractSignatureTimestamp(signatureHeader: string | null): number | null {
  if (!signatureHeader) return null;
  for (const part of signatureHeader.split(",")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const value = part.slice(eqIndex + 1).trim();
    if (key === "time") {
      if (!/^\d{1,12}$/.test(value)) return null;
      const parsed = Number(value);
      return Number.isSafeInteger(parsed) ? parsed : null;
    }
  }
  return null;
}

export async function POST(request: Request) {
  const secret = process.env.CLOUDFLARE_STREAM_WEBHOOK_SECRET?.trim();
  if (!secret) {
    logger.error("cloudflare_stream_webhook.missing_secret");
    return NextResponse.json({ error: "WEBHOOK_NOT_CONFIGURED" }, { status: 503, headers: noStore });
  }

  let rawBody = "";
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json({ error: "INVALID_REQUEST_BODY" }, { status: 400, headers: noStore });
  }

  const signature = request.headers.get("Webhook-Signature") || request.headers.get("webhook-signature");
  const timestamp = extractSignatureTimestamp(signature);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (timestamp === null || Math.abs(nowSeconds - timestamp) > MAX_SIGNATURE_AGE_SECONDS) {
    logger.warn("cloudflare_stream_webhook.stale_or_missing_timestamp");
    return NextResponse.json({ error: "INVALID_SIGNATURE" }, { status: 401, headers: noStore });
  }

  const isValid = verifyStreamWebhookSignature(rawBody, signature, secret);
  if (!isValid) {
    logger.warn("cloudflare_stream_webhook.invalid_signature");
    return NextResponse.json({ error: "INVALID_SIGNATURE" }, { status: 401, headers: noStore });
  }

  let event: Record<string, unknown> = {};
  try {
    event = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400, headers: noStore });
  }

  const uid =
    (typeof event.uid === "string" ? event.uid : null) ||
    (typeof event.videoUid === "string" ? event.videoUid : null) ||
    (event.data && typeof (event.data as Record<string, unknown>).uid === "string"
      ? ((event.data as Record<string, unknown>).uid as string)
      : null);

  if (!uid) {
    // Acknowledge webhook even if event has no uid
    return NextResponse.json({ received: true, ignored: true }, { status: 200, headers: noStore });
  }

  try {
    await syncVideoAssetStatus({ cloudflareUid: uid });
    logger.info("cloudflare_stream_webhook.video_synced", { uid });
    return NextResponse.json({ success: true, uid }, { status: 200, headers: noStore });
  } catch (err) {
    logger.error("cloudflare_stream_webhook.sync_failed", { uid, error: String(err) });
    return NextResponse.json({ error: "SYNC_FAILED" }, { status: 500, headers: noStore });
  }
}
