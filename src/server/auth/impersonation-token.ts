import "server-only";
import crypto from "node:crypto";
import { env } from "@/server/env";
import { isPersona, type Persona } from "@/modules/personas/domain/permissions";

export const IMPERSONATION_COOKIE_NAME = "anei_impersonation";
export const IMPERSONATION_TTL_MS = 30 * 60 * 1000; // 30 minutes max session

export type ImpersonationMode = "impersonate" | "preview";

export interface ImpersonationPayload {
  impersonatorId: string;
  impersonatorName: string;
  impersonatorEmail: string;
  targetUserId: string;
  targetUserName: string;
  targetUserEmail: string;
  startedAt: number;
  expiresAt: number;
  mode?: ImpersonationMode;
  previewPersona?: Persona;
}

function timingSafeHexEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function signImpersonationToken(payload: ImpersonationPayload): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto
    .createHmac("sha256", env.BETTER_AUTH_SECRET)
    .update(`anei:impersonate:v1:${payloadB64}`)
    .digest("hex");

  return `${payloadB64}.${signature}`;
}

export function verifyImpersonationToken(token: string): ImpersonationPayload | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, signature] = parts;
  if (!payloadB64 || !signature) return null;

  const expectedSig = crypto
    .createHmac("sha256", env.BETTER_AUTH_SECRET)
    .update(`anei:impersonate:v1:${payloadB64}`)
    .digest("hex");

  if (!timingSafeHexEqual(signature, expectedSig)) return null;

  try {
    const raw = Buffer.from(payloadB64, "base64url").toString("utf-8");
    const payload = JSON.parse(raw) as ImpersonationPayload;
    if (!payload || typeof payload !== "object") return null;
    if (typeof payload.impersonatorId !== "string" || typeof payload.targetUserId !== "string") return null;
    if (typeof payload.expiresAt !== "number" || !Number.isFinite(payload.expiresAt)) return null;
    if (Date.now() > payload.expiresAt) return null;
    if (payload.mode !== undefined && payload.mode !== "impersonate" && payload.mode !== "preview") {
      return null;
    }
    if (payload.mode === "preview") {
      if (typeof payload.previewPersona !== "string" || !isPersona(payload.previewPersona)) {
        return null;
      }
    }
    return payload;
  } catch {
    return null;
  }
}

export function extractImpersonationCookie(cookieHeader: string | null | undefined): string | undefined {
  if (!cookieHeader) return undefined;
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${IMPERSONATION_COOKIE_NAME}=([^;]+)`));
  if (!match?.[1]) return undefined;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return undefined;
  }
}

const READ_ONLY_SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const PREVIEW_ALLOWED_MUTATION_PATHS = new Set([
  "/api/admin/view-as",
  "/api/admin/view-as/exit",
  "/api/admin/impersonate/exit",
]);

export type PreviewGateVerdict =
  | { blocked: false }
  | {
      blocked: true;
      status: 403;
      body: { error: "PREVIEW_READ_ONLY"; message: string };
    };

/**
 * Pure, DB-free read-only gate for active `mode: "preview"` sessions.
 * Blocks every non-GET/HEAD/OPTIONS request (all `/api/**` routes including Better Auth,
 * payments, progress, uploads, AI, bookings, messages, plus page form POSTs and Server Actions)
 * except the preview control routes (`/api/admin/view-as`, `/api/admin/view-as/exit`,
 * `/api/admin/impersonate/exit`).
 */
export function evaluatePreviewReadOnlyGate(request: {
  method: string;
  url: string;
  headers: Headers;
  cookies?: { get(name: string): { value: string } | undefined };
}): PreviewGateVerdict {
  const method = request.method.toUpperCase();
  if (READ_ONLY_SAFE_METHODS.has(method)) {
    return { blocked: false };
  }

  const token =
    request.cookies?.get(IMPERSONATION_COOKIE_NAME)?.value ??
    extractImpersonationCookie(request.headers.get("cookie"));
  if (!token) {
    return { blocked: false };
  }

  const payload = verifyImpersonationToken(token);
  if (!payload || payload.mode !== "preview") {
    return { blocked: false };
  }

  let pathname: string;
  try {
    pathname = new URL(request.url, "http://localhost").pathname;
  } catch {
    pathname = "/";
  }

  if (PREVIEW_ALLOWED_MUTATION_PATHS.has(pathname)) {
    return { blocked: false };
  }

  return {
    blocked: true,
    status: 403,
    body: {
      error: "PREVIEW_READ_ONLY",
      message: "Action bloquée en mode prévisualisation (lecture seule).",
    },
  };
}
