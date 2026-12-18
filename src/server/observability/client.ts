"use client";

import * as Sentry from "@sentry/nextjs";
import { resolveClientSentryDsn } from "./sentry-config";

export function captureClientException(
  error: unknown,
  boundary: string,
): void {
  try {
    if (!resolveClientSentryDsn()) return;
    if (!Sentry.getClient()) return;
    Sentry.captureException(error, {
      tags: { error_boundary: boundary },
    });
  } catch {
    // Never let error reporting break error boundary rendering.
  }
}
