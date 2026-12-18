import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const isProduction = process.env.NODE_ENV === "production";
const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN?.trim() || undefined;
const publicSentryDsn =
  process.env.NEXT_PUBLIC_SENTRY_DSN?.trim() ||
  process.env.SENTRY_DSN?.trim() ||
  undefined;
const allowedDevOrigins = (process.env.DEV_ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  { key: "Permissions-Policy", value: 'camera=(self "https://meet.jit.si"), microphone=(self "https://meet.jit.si"), geolocation=(), browsing-topics=()' },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(isProduction ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }] : []),
];

const nextConfig: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
  output: "standalone",
  outputFileTracingRoot: process.cwd(),
  turbopack: {
    root: process.cwd(),
  },
  compress: true,
  ...(publicSentryDsn ? { env: { NEXT_PUBLIC_SENTRY_DSN: publicSentryDsn } } : {}),
  ...(allowedDevOrigins.length ? { allowedDevOrigins } : {}),
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  async rewrites() {
    return {
      beforeFiles: [
        {
          source: "/:locale(fr|ar|en)/cv/:slug",
          destination: "/cv-public/:locale/:slug",
        },
      ],
    };
  },
  async redirects() {
    return [
      {
        source: "/:locale(fr|ar)/login",
        destination: "/:locale/connexion",
        permanent: true,
      },
      {
        source: "/login",
        destination: "/fr/connexion",
        permanent: true,
      },
      {
        source: "/:locale(fr|ar|en)/dashboard/boutique",
        destination: "/:locale/dashboard",
        permanent: true,
      },
      {
        source: "/:locale(fr|ar|en)/dashboard/classement",
        destination: "/:locale/dashboard",
        permanent: true,
      },
      {
        source: "/:locale(fr|ar|en)/dashboard/rendez-vous",
        destination: "/:locale/dashboard",
        permanent: true,
      },
    ];
  },
};

const exportedConfig: NextConfig = sentryAuthToken
  ? (withSentryConfig(nextConfig, {
      org: process.env.SENTRY_ORG?.trim() || undefined,
      project: process.env.SENTRY_PROJECT?.trim() || undefined,
      authToken: sentryAuthToken,
      telemetry: false,
      sourcemaps: {
        deleteSourcemapsAfterUpload: true,
      },
      release: {
        create: true,
        finalize: true,
      },
    }) as NextConfig)
  : nextConfig;

export default exportedConfig;
