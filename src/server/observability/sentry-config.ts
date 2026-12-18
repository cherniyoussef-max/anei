import type { Breadcrumb, ErrorEvent, TransactionEvent } from "@sentry/core";
import {
  resolveSentryDsn,
  scrubSentryBreadcrumb,
  scrubSentryEvent,
  type SentryScrubbableBreadcrumb,
  type SentryScrubbableEvent,
} from "./sentry-scrub";

export const SENTRY_TRACES_SAMPLE_RATE = 0.05;

export function isBuildPhase(): boolean {
  return (
    process.env.ANEI_BUILD_PHASE === "1" ||
    process.env.NEXT_PHASE === "phase-production-build"
  );
}

export function resolveServerSentryDsn(): string | undefined {
  if (isBuildPhase()) return undefined;
  return resolveSentryDsn(process.env.SENTRY_DSN);
}

export function resolveClientSentryDsn(): string | undefined {
  return resolveSentryDsn(
    process.env.NEXT_PUBLIC_SENTRY_DSN ?? process.env.SENTRY_DSN,
  );
}

function resolveEnvironment(): string {
  return (
    process.env.ANEI_DEPLOYMENT_ENV?.trim() ||
    process.env.NODE_ENV?.trim() ||
    "development"
  );
}

export function buildSentryBaseOptions(dsn: string) {
  return {
    dsn,
    enabled: true,
    environment: resolveEnvironment(),
    sendDefaultPii: false,
    tracesSampleRate: SENTRY_TRACES_SAMPLE_RATE,
    beforeSend(event: ErrorEvent): ErrorEvent {
      return scrubSentryEvent(event as unknown as SentryScrubbableEvent) as unknown as ErrorEvent;
    },
    beforeSendTransaction(event: TransactionEvent): TransactionEvent {
      return scrubSentryEvent(event as unknown as SentryScrubbableEvent) as unknown as TransactionEvent;
    },
    beforeBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
      return scrubSentryBreadcrumb(breadcrumb as unknown as SentryScrubbableBreadcrumb) as unknown as Breadcrumb;
    },
  };
}

export function buildSentryBrowserOptions(dsn: string) {
  return {
    ...buildSentryBaseOptions(dsn),
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
  };
}
