import "server-only";
import * as Sentry from "@sentry/nextjs";
import { buildSentryBaseOptions, resolveServerSentryDsn } from "./sentry-config";
import { scrubUnknown } from "./sentry-scrub";

export function isServerSentryEnabled(): boolean {
  return Boolean(resolveServerSentryDsn());
}

export function ensureServerSentryInitialized(): boolean {
  const dsn = resolveServerSentryDsn();
  if (!dsn) return false;
  if (!Sentry.getClient()) {
    Sentry.init(buildSentryBaseOptions(dsn));
  }
  return true;
}

export function reportLoggerErrorToSentry(
  event: string,
  metadata: Record<string, unknown>,
  rawError?: Error,
): void {
  try {
    if (!ensureServerSentryInitialized()) return;
    const extra = scrubUnknown(metadata) as Record<string, unknown>;
    if (rawError instanceof Error) {
      Sentry.captureException(rawError, {
        tags: { log_event: event },
        extra,
      });
      return;
    }
    Sentry.captureMessage(event, {
      level: "error",
      tags: { log_event: event },
      extra,
    });
  } catch {
    // Observability failures must never interrupt logging or request handling.
  }
}
