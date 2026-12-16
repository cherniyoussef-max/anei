import crypto from "node:crypto";
import { env } from "@/server/env";

export const PRACTICAL_HOURS_TOKEN_BYTES = 32;
export const PRACTICAL_HOURS_TOKEN_TTL_DAYS = 14;
export const PRACTICAL_HOURS_TOKEN_TTL_MS = PRACTICAL_HOURS_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

/**
 * Generates a high-entropy URL-safe supervisor confirmation token.
 * Only its HMAC-SHA256 digest is ever stored in PostgreSQL; never log the raw token.
 */
export function generatePracticalHoursToken(): string {
  return crypto.randomBytes(PRACTICAL_HOURS_TOKEN_BYTES).toString("base64url");
}

/**
 * Keyed HMAC-SHA256 digest for practical hours confirmation tokens,
 * domain-separated from invitation/OTP tokens.
 */
export function hashPracticalHoursToken(
  rawToken: string,
  secret: string = env.BETTER_AUTH_SECRET,
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`practical-hours:v1:${rawToken}`)
    .digest("hex");
}

export function computePracticalHoursTokenExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + PRACTICAL_HOURS_TOKEN_TTL_MS);
}

export type TokenCheckResult = "VALID" | "ALREADY_USED" | "EXPIRED";

export function evaluatePracticalHoursTokenState(
  entry: {
    status: string;
    tokenUsedAt: Date | null;
    tokenExpiresAt: Date | null;
  },
  now: Date = new Date(),
): TokenCheckResult {
  if (entry.tokenUsedAt !== null || entry.status !== "SUBMITTED") {
    return "ALREADY_USED";
  }
  if (!entry.tokenExpiresAt || entry.tokenExpiresAt.getTime() <= now.getTime()) {
    return "EXPIRED";
  }
  return "VALID";
}

/**
 * Normalizes and compares supervisor email against the learner's account email
 * so learners cannot submit or self-confirm their own practical hours.
 */
export function isSupervisorSelfEmail(
  supervisorEmail: string | null | undefined,
  learnerEmail: string | null | undefined,
): boolean {
  const normalizedSupervisor = supervisorEmail?.trim().toLowerCase() ?? "";
  const normalizedLearner = learnerEmail?.trim().toLowerCase() ?? "";
  if (!normalizedSupervisor || !normalizedLearner) return false;
  return normalizedSupervisor === normalizedLearner;
}
