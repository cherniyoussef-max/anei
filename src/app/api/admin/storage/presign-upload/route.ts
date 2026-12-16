import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession, getAdminSessionFor, adminMutationRateLimit } from "@/server/auth/admin";
import type { AdminPermission } from "@/modules/admin/domain/permissions";
import { env } from "@/server/env";
import { isTrustedMutation } from "@/server/security/origin";
import { signedPutUploadUrl, signedUploadUrl } from "@/server/storage";
import { readLimitedJson } from "@/server/security/request-body";

const schema = z.object({
  category: z.enum(["resource", "course", "avatar", "certificate"]),
  contentType: z.enum(["application/pdf", "image/jpeg", "image/png", "image/webp", "video/mp4", "text/vtt"]),
  contentLength: z.number().int().positive().max(500 * 1024 * 1024),
  mode: z.enum(["post", "put"]).optional(),
});

const CATEGORY_PERMISSION: Record<z.infer<typeof schema>["category"], AdminPermission> = {
  resource: "resources.manage",
  course: "courses.update",
  avatar: "users.manage",
  certificate: "users.manage",
};

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  if (env.STORAGE_PROVIDER !== "s3-compatible") return NextResponse.json({ error: "STORAGE_NOT_CONFIGURED" }, { status: 503 });

  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });

  const parsed = schema.safeParse(await readLimitedJson(request).catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400 });

  const requiredPermission = CATEGORY_PERMISSION[parsed.data.category];
  if (!(await getAdminSessionFor(requiredPermission))) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  try {
    const signed = parsed.data.mode === "put"
      ? await signedPutUploadUrl(parsed.data)
      : await signedUploadUrl(parsed.data);
    return NextResponse.json(signed, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const code = error instanceof Error ? error.message : "UPLOAD_SIGNING_FAILED";
    return NextResponse.json({ error: code }, { status: code === "UNSUPPORTED_MEDIA_TYPE" ? 415 : 400 });
  }
}
