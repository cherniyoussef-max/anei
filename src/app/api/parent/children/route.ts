import { NextResponse } from "next/server";
import { z } from "zod";
import { getFreshSession } from "@/server/auth/session";
import { rejectIfPreviewReadOnly } from "@/server/auth/api-session";
import { isImpersonationActive } from "@/server/auth/impersonation";
import { hasActivePersona } from "@/server/queries/personas";
import {
  getLinkedStudentsForParent,
  getParentNonActiveLinkStates,
} from "@/server/queries/relationships";
import {
  createNewChildProfileLink,
  requestExistingStudentLink,
} from "@/server/services/relationships";
import { isTrustedMutation } from "@/server/security/origin";
import { consumeRateLimit } from "@/server/security/rate-limit";
import { readLimitedJson } from "@/server/security/request-body";
import { parentRelationshipTypes } from "@/modules/relationships/domain/permissions";

const createChildSchema = z
  .object({
    mode: z.enum(["new", "existing"]).default("new"),
    firstName: z.string().trim().min(2).max(50).optional(),
    lastName: z.string().trim().min(2).max(50).optional(),
    relationshipType: z.enum(parentRelationshipTypes).default("FATHER"),
    birthDate: z.string().max(40).optional(),
    schoolName: z.string().trim().max(120).optional(),
    educationLevel: z.string().trim().max(60).optional(),
    specialNeeds: z.string().trim().max(500).optional(),
    notes: z.string().trim().max(1000).optional(),
    existingStudentEmail: z.string().trim().email().optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.mode === "new") {
      if (!val.firstName) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["firstName"],
          message: "Prénom requis",
        });
      }
      if (!val.lastName) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["lastName"],
          message: "Nom requis",
        });
      }
    } else if (!val.existingStudentEmail) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["existingStudentEmail"],
        message: "Adresse e-mail de l'apprenant requise",
      });
    }
  });

export async function GET() {
  const session = await getFreshSession();
  if (!session) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const isParent = await hasActivePersona(session.user.id, "PARENT");
  const isAdmin = ["ADMIN", "SUPER_ADMIN"].includes(String(session.user.role));
  if (!isParent && !isAdmin) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const [activeLinks, nonActiveLinks] = await Promise.all([
    getLinkedStudentsForParent(session.user.id),
    getParentNonActiveLinkStates(session.user.id),
  ]);

  return NextResponse.json(
    {
      ok: true,
      activeLinks,
      nonActiveLinks,
    },
    { status: 200 },
  );
}

export async function POST(request: Request) {
  if (!isTrustedMutation(request)) {
    return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }

  const session = await getFreshSession();
  if (!session) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const previewBlocked = await rejectIfPreviewReadOnly(request.headers);
  if (previewBlocked) return previewBlocked;

  if (await isImpersonationActive(request.headers)) {
    return NextResponse.json({ error: "IMPERSONATION_READ_ONLY" }, { status: 403 });
  }

  const isParent = await hasActivePersona(session.user.id, "PARENT");
  const isAdmin = ["ADMIN", "SUPER_ADMIN"].includes(String(session.user.role));
  if (!isParent && !isAdmin) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const rate = await consumeRateLimit(`parent-add-child:${session.user.id}`, 10, 60);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const parsed = createChildSchema.safeParse(
    await readLimitedJson(request).catch(() => null),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: "INVALID_INPUT", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const data = parsed.data;

  if (data.mode === "existing") {
    const result = await requestExistingStudentLink({
      parentUserId: session.user.id,
      parentEmail: session.user.email,
      existingStudentEmail: data.existingStudentEmail!,
      relationshipType: data.relationshipType,
    });

    if (result.kind === "self_link") {
      return NextResponse.json({ error: "CANNOT_LINK_SELF" }, { status: 400 });
    }
    if (result.kind === "already_active") {
      return NextResponse.json({ error: "LINK_ALREADY_EXISTS" }, { status: 409 });
    }
    if (result.kind === "revoked") {
      return NextResponse.json({ error: "LINK_REVOKED" }, { status: 409 });
    }

    return NextResponse.json(
      {
        ok: true,
        status: "PENDING_VERIFICATION",
        replayed: Boolean(result.replayed),
      },
      { status: 202 },
    );
  }

  const created = await createNewChildProfileLink(
    session.user.id,
    (session.user as { locale?: string }).locale,
    {
      firstName: data.firstName!,
      lastName: data.lastName!,
      relationshipType: data.relationshipType,
      birthDate: data.birthDate,
      schoolName: data.schoolName,
      educationLevel: data.educationLevel,
      specialNeeds: data.specialNeeds,
      notes: data.notes,
    },
  );

  return NextResponse.json(
    {
      ok: true,
      linkId: created.linkId,
      studentId: created.studentId,
      name: created.name,
    },
    { status: 201 },
  );
}
