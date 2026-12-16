import { after, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { contactSchema, invalidContactFields } from "@/lib/contact-form";
import { db } from "@/server/db";
import { contactMessages } from "@/server/db/schema";
import { enqueueOutboxEvent } from "@/server/queue/outbox";
import { consumeRateLimit, requestFingerprint } from "@/server/security/rate-limit";
import { isTrustedMutation } from "@/server/security/origin";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { readLimitedJson } from "@/server/security/request-body";
import { contactEmailKey, contactEmailKinds, dispatchContactEmail } from "@/server/services/contact-delivery";

export const maxDuration = 60;

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const previewBlocked = await rejectIfPreviewReadOnly(request.headers);
  if (previewBlocked) return previewBlocked;
  const rate = await consumeRateLimit(`contact:${requestFingerprint(request)}`, 5, 600);
  if (!rate.allowed) return NextResponse.json({ ok: false, error: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });
  const parsed = contactSchema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "INVALID_INPUT", fields: invalidContactFields(parsed.error) }, { status: 400 });

  const { requestId, locale, ...data } = parsed.data;
  const emailKey = createHash("sha256").update(data.email.toLowerCase()).digest("hex");
  const recipientRate = await consumeRateLimit(`contact-recipient:${emailKey}`, 5, 600);
  if (!recipientRate.allowed) return NextResponse.json({ ok: false, error: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(recipientRate.retryAfterSeconds) } });

  const result = await db.transaction(async tx => {
    const [inserted] = await tx.insert(contactMessages).values({ ...data, id: requestId })
      .onConflictDoNothing({ target: contactMessages.id }).returning({ id: contactMessages.id });
    if (!inserted) {
      const [existing] = requestId ? await tx.select({
        id: contactMessages.id, name: contactMessages.name, email: contactMessages.email,
        subject: contactMessages.subject, message: contactMessages.message,
      }).from(contactMessages).where(eq(contactMessages.id, requestId)).limit(1) : [];
      if (existing && Object.entries(data).every(([key, value]) => existing[key as keyof typeof data] === value)) {
        return { id: existing.id, created: false };
      }
      return null;
    }
    for (const kind of contactEmailKinds) {
      await enqueueOutboxEvent(tx, {
        aggregateType: "contactMessage", aggregateId: inserted.id, eventType: "CONTACT_EMAIL_SEND",
        payload: { messageId: inserted.id, kind, locale }, idempotencyKey: contactEmailKey(inserted.id, kind),
      });
    }
    return { id: inserted.id, created: true };
  });

  if (!result) return NextResponse.json({ ok: false, error: "REFERENCE_CONFLICT" }, { status: 409 });
  after(() => dispatchContactEmail(result.id));
  return NextResponse.json({ ok: true, id: result.id }, { status: result.created ? 201 : 200 });
}
