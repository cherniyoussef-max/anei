import crypto from "node:crypto";
import { DOCUMENT_SIGNED_URL_TTL_SECONDS } from "./constants";

export type DocumentSignedTokenPayload = {
  docId: string;
  actorId: string;
  exp: number;
};

/**
 * Signs a short-lived HMAC-SHA256 token authorizing a single actor to open a private application document.
 */
export function signDocumentOpenToken(
  input: {
    docId: string;
    actorId: string;
    ttlSeconds?: number;
    nowMs?: number;
  },
  secret: string,
): { token: string; expiresAt: Date } {
  const nowMs = input.nowMs ?? Date.now();
  const ttlSeconds = Math.min(300, Math.max(10, Math.trunc(input.ttlSeconds ?? DOCUMENT_SIGNED_URL_TTL_SECONDS)));
  const exp = Math.floor(nowMs / 1000) + ttlSeconds;
  const payload: DocumentSignedTokenPayload = {
    docId: input.docId,
    actorId: input.actorId,
    exp,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  return {
    token: `${encoded}.${sig}`,
    expiresAt: new Date(exp * 1000),
  };
}

export type VerifyDocumentTokenResult =
  | { ok: true; payload: DocumentSignedTokenPayload }
  | { ok: false; reason: "MALFORMED" | "INVALID_SIGNATURE" | "EXPIRED" | "DOCUMENT_MISMATCH" };

/**
 * Verifies an HMAC-SHA256 document access token using timing-safe comparison and checks expiration.
 */
export function verifyDocumentOpenToken(
  token: string,
  expectedDocId: string,
  secret: string,
  nowMs = Date.now(),
): VerifyDocumentTokenResult {
  if (!token || typeof token !== "string") {
    return { ok: false, reason: "MALFORMED" };
  }
  const dotIndex = token.indexOf(".");
  if (dotIndex <= 0 || dotIndex !== token.lastIndexOf(".")) {
    return { ok: false, reason: "MALFORMED" };
  }
  const encoded = token.slice(0, dotIndex);
  const sig = token.slice(dotIndex + 1);
  if (!encoded || !sig) {
    return { ok: false, reason: "MALFORMED" };
  }

  const expectedSig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return { ok: false, reason: "INVALID_SIGNATURE" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "MALFORMED" };
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    typeof (parsed as DocumentSignedTokenPayload).docId !== "string" ||
    typeof (parsed as DocumentSignedTokenPayload).actorId !== "string" ||
    typeof (parsed as DocumentSignedTokenPayload).exp !== "number"
  ) {
    return { ok: false, reason: "MALFORMED" };
  }

  const payload = parsed as DocumentSignedTokenPayload;
  if (payload.docId !== expectedDocId) {
    return { ok: false, reason: "DOCUMENT_MISMATCH" };
  }
  const nowSec = Math.floor(nowMs / 1000);
  if (!Number.isFinite(payload.exp) || payload.exp < nowSec) {
    return { ok: false, reason: "EXPIRED" };
  }

  return { ok: true, payload };
}
