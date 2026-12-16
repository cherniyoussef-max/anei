import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/server/auth/session";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { mapProgressRouteError, updateLessonProgress } from "@/server/services/progress";
import { isTrustedMutation } from "@/server/security/origin";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { readLimitedJson } from "@/server/security/request-body";

const playbackEventSchema = z.enum(["play", "heartbeat", "pause", "seek", "ended", "complete"]);

const singleTelemetrySchema = z
  .object({
    lessonId: z.string().uuid(),
    eventId: z.string().trim().min(1).max(128).optional(),
    watchedSeconds: z.number().int().nonnegative().max(24 * 60 * 60).optional(),
    positionSeconds: z.number().int().nonnegative().max(24 * 60 * 60).optional(),
    playbackDeltaSeconds: z.number().nonnegative().max(300).optional(),
    event: playbackEventSchema.optional(),
    completed: z.boolean().optional(),
  })
  .refine((data) => data.positionSeconds !== undefined || data.watchedSeconds !== undefined, {
    message: "POSITION_OR_WATCHED_REQUIRED",
  });

const batchTelemetrySchema = z.object({
  lessonId: z.string().uuid(),
  events: z
    .array(
      z.object({
        eventId: z.string().trim().min(1).max(128),
        positionSeconds: z.number().int().nonnegative().max(24 * 60 * 60),
        playbackDeltaSeconds: z.number().nonnegative().max(300),
        event: playbackEventSchema,
        completed: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(50),
});

const schema = z.union([batchTelemetrySchema, singleTelemetrySchema]);

export async function PUT(request: Request) {
  if (!isTrustedMutation(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const previewBlocked = await rejectIfPreviewReadOnly(request.headers);
  if (previewBlocked) return previewBlocked;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const rate = await consumeRateLimit(`progress:${session.user.id}`, 120, 60);
  if (!rate.allowed) return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });
  const parsed = schema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400 });
  try {
    return NextResponse.json(await updateLessonProgress({ userId: session.user.id, ...parsed.data }));
  } catch (error) {
    const mapped = mapProgressRouteError(error, { lessonId: parsed.data.lessonId });
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
}
