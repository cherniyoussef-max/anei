import * as Sentry from "@sentry/nextjs";
import { buildSentryBrowserOptions, resolveClientSentryDsn } from "@/server/observability/sentry-config";

const dsn = resolveClientSentryDsn();

if (dsn && !Sentry.getClient()) {
  Sentry.init(buildSentryBrowserOptions(dsn));
}

export const onRouterTransitionStart: (
  url: string,
  navigationType: "push" | "replace" | "traverse",
) => void = dsn ? Sentry.captureRouterTransitionStart : () => {};
