import * as Sentry from "@sentry/nextjs";
import type { Instrumentation } from "next";
import { buildSentryBaseOptions, resolveServerSentryDsn } from "@/server/observability/sentry-config";

export async function register(): Promise<void> {
  const dsn = resolveServerSentryDsn();
  if (!dsn) return;

  if (process.env.NEXT_RUNTIME === "nodejs" || process.env.NEXT_RUNTIME === "edge") {
    if (!Sentry.getClient()) {
      Sentry.init(buildSentryBaseOptions(dsn));
    }
  }
}

export const onRequestError: Instrumentation.onRequestError = async (
  err,
  request,
  context,
) => {
  if (!resolveServerSentryDsn()) return;
  await Sentry.captureRequestError(err, request, context);
};
