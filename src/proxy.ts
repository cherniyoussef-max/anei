import { NextRequest, NextResponse } from "next/server";
import { evaluatePreviewReadOnlyGate } from "@/server/auth/impersonation-token";

/**
 * Strict per-request CSP for rendered pages. Next.js reads the nonce from the CSP
 * request header and applies it to framework scripts. This deliberately trades
 * static rendering for a stronger script policy on the authenticated LMS.
 */
export function proxy(request: NextRequest) {
  const previewGate = evaluatePreviewReadOnlyGate(request);
  if (previewGate.blocked) {
    return NextResponse.json(previewGate.body, {
      status: previewGate.status,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  if (request.nextUrl.pathname.startsWith("/api")) {
    return NextResponse.next();
  }

  if (
    request.method === "GET" &&
    (request.headers.has("next-router-prefetch") || request.headers.get("purpose") === "prefetch")
  ) {
    return NextResponse.next();
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV === "development";
  const connectSources = ["'self'"];
  const frameSources = [
    "'self'",
    "https://accounts.google.com",
    "https://iframe.videodelivery.net",
    "https://*.cloudflarestream.com",
    "https://meet.jit.si",
    "https://www.youtube-nocookie.com",
  ];
  const styleSources = ["'self'", `'nonce-${nonce}'`];
  const scriptSources = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'"];
  const googleAuthConfigured = process.env.ENABLE_GOOGLE_AUTH === "true"
    && Boolean(process.env.GOOGLE_CLIENT_ID?.trim())
    && Boolean(process.env.GOOGLE_CLIENT_SECRET?.trim());
  if (googleAuthConfigured) {
    connectSources.push("https://accounts.google.com");
    styleSources.push("https://accounts.google.com/gsi/style");
  }
  const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN?.trim() || process.env.SENTRY_DSN?.trim();
  if (sentryDsn) {
    try {
      const sentryOrigin = new URL(sentryDsn).origin;
      if (!connectSources.includes(sentryOrigin)) connectSources.push(sentryOrigin);
    } catch {
      // Invalid Sentry DSN is ignored so CSP stays strict.
    }
  }
  const imgSources = ["'self'", "blob:", "data:", "https:"];
  const mediaSources = ["'self'", "blob:", "https:"];
  if (process.env.STORAGE_PROVIDER === "s3-compatible") {
    try {
      if (process.env.STORAGE_ENDPOINT) {
        const storageOrigin = new URL(process.env.STORAGE_ENDPOINT).origin;
        connectSources.push(storageOrigin);
        imgSources.push(storageOrigin);
        mediaSources.push(storageOrigin);
      } else if (process.env.STORAGE_BUCKET && process.env.STORAGE_REGION) {
        connectSources.push(`https://${process.env.STORAGE_BUCKET}.s3.${process.env.STORAGE_REGION}.amazonaws.com`);
      }
    } catch {
      // Invalid production storage configuration is rejected by env validation.
    }
  }

  if (isDev) {
    scriptSources.push("'unsafe-eval'");
    styleSources.push("'unsafe-inline'");
  }

  const hostname = request.nextUrl.hostname.toLowerCase();
  const isLoopbackHttp =
    request.nextUrl.protocol === "http:" &&
    request.headers.get("x-forwarded-proto") !== "https" &&
    (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]");

  const csp = [
    "default-src 'self'",
    `script-src ${scriptSources.join(" ")}`,
    `style-src ${styleSources.join(" ")}`,
    "style-src-attr 'unsafe-inline'",
    `img-src ${imgSources.join(" ")}`,
    `media-src ${mediaSources.join(" ")}`,
    "font-src 'self' data:",
    `connect-src ${connectSources.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    `frame-src ${frameSources.join(" ")}`,
    ...(isDev || isLoopbackHttp ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  const pathLocale = request.nextUrl.pathname.split("/")[1];
  requestHeaders.set("x-anei-locale", pathLocale === "ar" ? "ar" : pathLocale === "en" ? "en" : "fr");
  requestHeaders.set("x-anei-pathname", request.nextUrl.pathname);
  requestHeaders.set("x-anei-search", request.nextUrl.search);
  requestHeaders.set("x-anei-url", `${request.nextUrl.pathname}${request.nextUrl.search}`);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Permissions-Policy", 'camera=(self "https://meet.jit.si"), microphone=(self "https://meet.jit.si"), geolocation=(), browsing-topics=()');
  response.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  if (!isDev) {
    response.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  }

  const pathname = request.nextUrl.pathname;
  const hasAuthCookie = request.cookies.getAll().some((c) => c.name.includes("session_token"));
  const isDynamicRoute =
    hasAuthCookie ||
    pathname.startsWith("/api") ||
    pathname.includes("/dashboard") ||
    pathname.includes("/admin") ||
    pathname.includes("/parent") ||
    pathname.includes("/teacher") ||
    pathname.includes("/apprendre") ||
    pathname.includes("/cv/") ||
    pathname.includes("/verifier/") ||
    pathname.includes("/auth");

  if (isDynamicRoute) {
    response.headers.set("Cache-Control", "private, no-cache, no-store, max-age=0, must-revalidate");
  } else {
    response.headers.set("Cache-Control", "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400");
  }

  return response;
}

export const config = {
  matcher: [
    {
      source: "/api/:path*",
      has: [{ type: "cookie", key: "anei_impersonation" }],
    },
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)",
      has: [{ type: "cookie", key: "anei_impersonation" }],
    },
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
