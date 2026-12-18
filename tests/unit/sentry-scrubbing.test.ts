import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as Sentry from "@sentry/nextjs";
import {
  getSentryOrigin,
  resolveSentryDsn,
  scrubSentryBreadcrumb,
  scrubSentryEvent,
  scrubString,
  type SentryScrubbableEvent,
} from "@/server/observability/sentry-scrub";
import {
  buildSentryBaseOptions,
  buildSentryBrowserOptions,
  resolveClientSentryDsn,
  resolveServerSentryDsn,
  SENTRY_TRACES_SAMPLE_RATE,
} from "@/server/observability/sentry-config";
import { register, onRequestError } from "@/instrumentation";
import { logger } from "@/server/security/logger";

test("sentry options enforce privacy-first defaults and sample rate <= 0.05", () => {
  assert.ok(SENTRY_TRACES_SAMPLE_RATE <= 0.05);

  const serverOpts = buildSentryBaseOptions("https://public@example.invalid/1");
  assert.equal(serverOpts.sendDefaultPii, false);
  assert.ok(serverOpts.tracesSampleRate <= 0.05);
  assert.equal(typeof serverOpts.beforeSend, "function");
  assert.equal(typeof serverOpts.beforeSendTransaction, "function");
  assert.equal(typeof serverOpts.beforeBreadcrumb, "function");

  const browserOpts = buildSentryBrowserOptions("https://public@example.invalid/1");
  assert.equal(browserOpts.sendDefaultPii, false);
  assert.ok(browserOpts.tracesSampleRate <= 0.05);
  assert.equal(browserOpts.replaysSessionSampleRate, 0);
  assert.equal(browserOpts.replaysOnErrorSampleRate, 0);
});

test("scrubSentryEvent strips cookies, Authorization headers, query strings, request bodies, emails, phones, and user PII", () => {
  const dirtyEvent: SentryScrubbableEvent = {
    message: "Failed webhook for parent@example.tn phone +216 20 123 456 at https://anei.tn/api/auth/verify?token=secret123&email=child@example.org",
    transaction: "GET /fr/apprendre?access_token=jwt_abc",
    user: {
      id: "usr_123",
      email: "family.parent@example.tn",
      username: "parent_user",
      ip_address: "196.203.10.5",
    },
    request: {
      method: "POST",
      url: "https://anei.tn/api/avs/bookings?bookingToken=secret_xyz&phone=20123456",
      query_string: "bookingToken=secret_xyz&email=parent@example.tn",
      cookies: { better_auth_session: "sess_super_secret" },
      data: JSON.stringify({
        childName: "Sensitive Child",
        parentEmail: "parent@example.tn",
        password: "mySecretPassword123!",
      }),
      env: { DATABASE_URL: "postgresql://user:pass@host/db" },
      headers: {
        cookie: "anei.session_token=secret_cookie_value",
        "set-cookie": "anei.session_token=abc; HttpOnly",
        authorization: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig",
        "proxy-authorization": "Basic dXNlcjpwYXNz",
        "x-api-key": "ak_live_999",
        "x-forwarded-for": "203.0.113.10",
        "content-type": "application/json",
        "user-agent": "Mozilla/5.0",
      },
    },
    exception: {
      values: [
        {
          type: "Error",
          value:
            "Delivery failed to guardian@school.tn (tel:+21620123456, mobile: 55 987 654) on /api/reset?code=998877 with Bearer abc.def.ghi",
          stacktrace: {
            frames: [
              {
                filename: "/app/src/route.ts?secret=1",
                abs_path: "https://anei.tn/_next/static/chunk.js?v=1&token=leak",
                vars: { password: "secret", email: "child@example.tn" },
              },
            ],
          },
        },
      ],
    },
    contexts: {
      nextjs: {
        request_path: "/fr/reset-password?token=reset_secret_123",
        route_type: "route",
      },
      trace: {
        data: {
          "http.query": "?secret=1",
          "url.query": "email=a@b.com",
          "http.request.body": "{\"password\":\"secret\"}",
          "url.full": "https://anei.tn/fr/dashboard?code=abc",
        },
      },
    },
    extra: {
      recipient: "mother@example.tn",
      parentPhone: "+216 98 765 432",
      whatsappNumber: "00216 20 111 222",
      body: { secretField: "should_not_leak" },
      payload: { email: "family@example.tn" },
      nested: {
        cookie: "session=xyz",
        authorization: "Bearer topsecret",
        safeCode: "COURSE_LOAD_FAILED",
      },
      emailVerified: true,
    },
    breadcrumbs: [
      {
        category: "fetch",
        message: "Called https://anei.tn/api/contact?email=user@example.com for +33 6 12 34 56 78",
        data: {
          url: "https://anei.tn/api/contact?token=xyz",
          from: "/fr/connexion?next=/fr/admin&token=abc",
          to: "/fr/dashboard?code=123",
          requestBody: "secret body",
          responseBody: "secret response",
          query: "token=xyz",
        },
      },
    ],
  };

  const scrubbed = scrubSentryEvent(dirtyEvent);
  const serialized = JSON.stringify(scrubbed);

  assert.equal(scrubbed.user, undefined, "User PII object must be removed");
  assert.equal(scrubbed.request?.cookies, undefined, "request.cookies must be removed");
  assert.equal(scrubbed.request?.data, undefined, "request.data (body) must be removed");
  assert.equal(scrubbed.request?.query_string, undefined, "request.query_string must be removed");
  assert.equal(scrubbed.request?.env, undefined, "request.env must be removed");
  assert.equal(scrubbed.request?.url, "https://anei.tn/api/avs/bookings");

  const headers = scrubbed.request?.headers as Record<string, string>;
  assert.equal(headers.cookie, undefined);
  assert.equal(headers["set-cookie"], undefined);
  assert.equal(headers.authorization, undefined);
  assert.equal(headers["proxy-authorization"], undefined);
  assert.equal(headers["x-api-key"], undefined);
  assert.equal(headers["x-forwarded-for"], undefined);
  assert.equal(headers["content-type"], "application/json");

  assert.equal(
    (scrubbed.contexts?.nextjs as Record<string, unknown>)?.request_path,
    "/fr/reset-password",
  );
  assert.equal((scrubbed.extra as Record<string, unknown>)?.emailVerified, true);
  assert.equal(
    ((scrubbed.extra as Record<string, unknown>)?.nested as Record<string, unknown>)?.safeCode,
    "COURSE_LOAD_FAILED",
  );

  // Assert none of the sensitive values survive anywhere in the scrubbed event.
  for (const forbidden of [
    "parent@example.tn",
    "child@example.org",
    "family.parent@example.tn",
    "guardian@school.tn",
    "mother@example.tn",
    "family@example.tn",
    "user@example.com",
    "+216 20 123 456",
    "20123456",
    "55 987 654",
    "+216 98 765 432",
    "00216 20 111 222",
    "+33 6 12 34 56 78",
    "secret_cookie_value",
    "sess_super_secret",
    "Sensitive Child",
    "mySecretPassword123",
    "secret_xyz",
    "reset_secret_123",
    "bookingToken",
    "access_token",
    "jwt_abc",
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
    "ak_live_999",
    "should_not_leak",
    "secret body",
    "secret response",
    "196.203.10.5",
  ]) {
    assert.equal(serialized.includes(forbidden), false, `Forbidden secret/PII leaked: ${forbidden}`);
  }
});

test("scrubString preserves ISO dates, versions, and safe identifiers while redacting phones", () => {
  const safe = "Build 16.5.0 on 2026-12-18 at 127.0.0.1 failed with ETIMEDOUT";
  assert.equal(scrubString(safe), safe);

  const withPhone = scrubString("Call (216) 71-123-456 or +216 20 123 456 or 06 12 34 56 78");
  assert.equal(withPhone.includes("71-123-456"), false);
  assert.equal(withPhone.includes("20 123 456"), false);
  assert.equal(withPhone.includes("12 34 56 78"), false);
});

test("scrubSentryBreadcrumb strips query strings and sensitive data", () => {
  const crumb = scrubSentryBreadcrumb({
    category: "navigation",
    message: "User parent@example.tn navigated to /fr/dashboard?token=abc",
    data: {
      from: "/fr/login?code=123",
      to: "/fr/dashboard?session=456",
      phone: "20 123 456",
    },
  });
  const serialized = JSON.stringify(crumb);
  assert.equal(serialized.includes("parent@example.tn"), false);
  assert.equal(serialized.includes("token=abc"), false);
  assert.equal(serialized.includes("code=123"), false);
  assert.equal(serialized.includes("session=456"), false);
  assert.equal(serialized.includes("20 123 456"), false);
});

test("DSN resolution stays off by default, ignores build phase, and extracts origin safely", () => {
  const prevDsn = process.env.SENTRY_DSN;
  const prevPubDsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  const prevBuild = process.env.ANEI_BUILD_PHASE;
  const prevPhase = process.env.NEXT_PHASE;

  try {
    delete process.env.SENTRY_DSN;
    delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    delete process.env.ANEI_BUILD_PHASE;
    delete process.env.NEXT_PHASE;

    assert.equal(resolveServerSentryDsn(), undefined);
    assert.equal(resolveClientSentryDsn(), undefined);
    assert.equal(resolveSentryDsn("   "), undefined);
    assert.equal(resolveSentryDsn("not-a-url"), undefined);
    assert.equal(resolveSentryDsn("ftp://example.invalid/1"), undefined);

    process.env.SENTRY_DSN = "https://public@example.invalid/1";
    assert.equal(resolveServerSentryDsn(), "https://public@example.invalid/1");
    assert.equal(getSentryOrigin(process.env.SENTRY_DSN), "https://example.invalid");

    process.env.ANEI_BUILD_PHASE = "1";
    assert.equal(resolveServerSentryDsn(), undefined, "Sentry must stay disabled during build phase");

    delete process.env.ANEI_BUILD_PHASE;
    process.env.NEXT_PHASE = "phase-production-build";
    assert.equal(resolveServerSentryDsn(), undefined, "Sentry must stay disabled during NEXT_PHASE build");
  } finally {
    if (prevDsn === undefined) delete process.env.SENTRY_DSN;
    else process.env.SENTRY_DSN = prevDsn;
    if (prevPubDsn === undefined) delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    else process.env.NEXT_PUBLIC_SENTRY_DSN = prevPubDsn;
    if (prevBuild === undefined) delete process.env.ANEI_BUILD_PHASE;
    else process.env.ANEI_BUILD_PHASE = prevBuild;
    if (prevPhase === undefined) delete process.env.NEXT_PHASE;
    else process.env.NEXT_PHASE = prevPhase;
  }
});

test("instrumentation register(), onRequestError, and logger.error do nothing with Sentry when SENTRY_DSN is unset", async () => {
  const prevDsn = process.env.SENTRY_DSN;
  const prevRuntime = process.env.NEXT_RUNTIME;

  try {
    delete process.env.SENTRY_DSN;
    process.env.NEXT_RUNTIME = "nodejs";

    await register();
    assert.equal(Sentry.getClient(), undefined, "Sentry client must not initialize without SENTRY_DSN");

    await onRequestError(
      new Error("test error"),
      { path: "/fr", method: "GET", headers: {} },
      {
        routerKind: "App Router",
        routePath: "/[locale]",
        routeType: "render",
        renderSource: "react-server-components",
        revalidateReason: undefined,
      },
    );
    assert.equal(Sentry.getClient(), undefined);

    const originalConsoleError = console.error;
    const logged: string[] = [];
    console.error = (msg?: unknown) => {
      logged.push(String(msg ?? ""));
    };
    try {
      logger.error("test.logger_without_sentry", {
        token: "secret_token_123",
        safeField: "ok",
      });
    } finally {
      console.error = originalConsoleError;
    }

    assert.equal(logged.length, 1);
    assert.equal(logged[0].includes("secret_token_123"), false);
    assert.equal(Sentry.getClient(), undefined);
  } finally {
    if (prevDsn === undefined) delete process.env.SENTRY_DSN;
    else process.env.SENTRY_DSN = prevDsn;
    if (prevRuntime === undefined) delete process.env.NEXT_RUNTIME;
    else process.env.NEXT_RUNTIME = prevRuntime;
  }
});

test("uptime workflow configuration obeys free-tier and permission rules", async () => {
  const workflow = await readFile(".github/workflows/uptime.yml", "utf8");
  assert.match(workflow, /cron:\s*["']\*\/15 \* \* \* \*["']/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /permissions:\s*\n\s*issues:\s*write/);
  assert.doesNotMatch(workflow, /contents:\s*write/);
  assert.match(workflow, /vars\.ANEI_PRODUCTION_URL != ''/);
  assert.match(workflow, /\/api\/health/);
  assert.match(workflow, /labels:\s*\["uptime"\]/);
});

test("proxy CSP keeps connect-src strict when Sentry DSN is unset and allows DSN origin when set", async () => {
  const { NextRequest } = await import("next/server");
  const { proxy } = await import("@/proxy");

  const prevDsn = process.env.SENTRY_DSN;
  const prevPubDsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

  try {
    delete process.env.SENTRY_DSN;
    delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    const withoutRes = proxy(new NextRequest("https://anei.tn/fr"));
    const withoutCsp = withoutRes.headers.get("content-security-policy") ?? "";
    const withoutConnect = withoutCsp.match(/connect-src ([^;]+)/)?.[1] ?? "";
    assert.equal(withoutConnect.includes("example.invalid"), false);

    process.env.SENTRY_DSN = "https://public@example.invalid/1";
    const withRes = proxy(new NextRequest("https://anei.tn/fr"));
    const withCsp = withRes.headers.get("content-security-policy") ?? "";
    const withConnect = withCsp.match(/connect-src ([^;]+)/)?.[1] ?? "";
    assert.match(withConnect, /'self'/);
    assert.match(withConnect, /https:\/\/example\.invalid/);
  } finally {
    if (prevDsn === undefined) delete process.env.SENTRY_DSN;
    else process.env.SENTRY_DSN = prevDsn;
    if (prevPubDsn === undefined) delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    else process.env.NEXT_PUBLIC_SENTRY_DSN = prevPubDsn;
  }
});
