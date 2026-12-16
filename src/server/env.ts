import { z } from "zod";
import { isGoogleAuthConfigured } from "@/server/auth/google-config";

const boolString = z.string().optional().transform((value) => value === "true");
const optionalTrimmed = z.string().optional().transform((value) => value?.trim() || undefined);
const optionalUrl = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().url().optional(),
);
const clictopayBaseUrl = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().url().default("http://localhost:4010/payment/rest"),
);
const csvOrigins = z.string().optional().transform((value) =>
  (value ?? "").split(",").map((item) => item.trim()).filter(Boolean),
);

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  ANEI_DEPLOYMENT_ENV: z.enum(["development", "staging", "production"]).default("production"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  BETTER_AUTH_URL: z.string().url().default("http://localhost:3000"),
  BETTER_AUTH_SECRET: z.string().min(32).default("development-only-secret-change-me-123456789"),
  TRUSTED_ORIGINS: csvOrigins,
  TRUST_PROXY_HEADERS: boolString,
  AUTH_REQUIRE_EMAIL_VERIFICATION: boolString,
  ENABLE_GOOGLE_AUTH: boolString,
  ENABLE_CLICTOPAY: boolString,
  ENABLE_AI: boolString,
  ENABLE_WHATSAPP: boolString,
  ENABLE_WHATSAPP_AUTO_WELCOME: boolString,
  ENABLE_WHATSAPP_AI_REPLIES: boolString,
  WHATSAPP_WELCOME_TEMPLATE_NAME: z.string().default("anei_welcome"),
  WHATSAPP_AI_REPLY_MAX_PER_CONTACT_PER_DAY: z.coerce.number().int().min(1).max(200).default(20),
  CRM_BROADCAST_DAILY_ORG_LIMIT: z.coerce.number().int().min(1).max(100_000).default(500),
  CRM_BROADCAST_TIMEZONE: z
    .string()
    .trim()
    .min(1)
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat("en-CA", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, "Invalid IANA timezone")
    .default("Africa/Tunis"),
  ENABLE_ADMIN_MFA: boolString,
  ENABLE_MCP: boolString,
  N8N_WEBHOOK_BASE_URL: optionalTrimmed,
  ANEI_N8N_DISPATCH_TOKEN: optionalTrimmed,
  N8N_ANEI_SERVICE_TOKEN: optionalTrimmed,
  N8N_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  AUTOMATION_WATCHDOG_INTERVAL_MS: z.coerce.number().int().min(5_000).max(3_600_000).default(30_000),
  AUTOMATION_DISPATCH_SLA_MS: z.coerce.number().int().min(60_000).max(86_400_000).default(300_000),
  AUTOMATION_RUNNING_SLA_MS: z.coerce.number().int().min(60_000).max(604_800_000).default(1_800_000),
  AUTOMATION_WATCHDOG_BATCH_SIZE: z.coerce.number().int().min(1).max(200).default(50),
  N8N_ENCRYPTION_KEY: optionalTrimmed,
  DATABASE_URL: z.string().min(1).default("postgresql://anei:anei@localhost:5432/anei"),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
  GOOGLE_CLIENT_ID: optionalTrimmed,
  GOOGLE_CLIENT_SECRET: optionalTrimmed,
  SMTP_HOST: z.string().default("localhost"),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  SMTP_SECURE: boolString,
  SMTP_USER: optionalTrimmed,
  SMTP_PASS: optionalTrimmed,
  SMTP_FROM: z.string().default("ANEI <no-reply@anei.local>"),
  REDIS_URL: optionalTrimmed,
  CLICTOPAY_USERNAME: optionalTrimmed,
  CLICTOPAY_PASSWORD: optionalTrimmed,
  CLICTOPAY_BASE_URL: clictopayBaseUrl,
  CLICTOPAY_RETURN_BASE_URL: optionalUrl,
  PAYMENT_ALLOW_MOCK: boolString,
  PAYMENT_DEFAULT_PROVIDER: z.enum(["clictopay", "mock", "flouci"]).default("mock"),
  CONTACT_EMAIL: z.string().email().default("contact@anei.local"),
  CONTACT_PHONE: optionalTrimmed,
  CONTACT_ADDRESS: z.string().default("Tunis, Tunisie"),
  SECURITY_CONTACT_EMAIL: z.string().email().optional(),
  PLATFORM_INTRO_VIDEO_YOUTUBE_ID: optionalTrimmed,
  SOCIAL_LINKEDIN_URL: z.string().url().optional(),
  SOCIAL_FACEBOOK_URL: z.string().url().optional(),
  SOCIAL_INSTAGRAM_URL: z.string().url().optional(),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  SEED_DEMO_DATA: boolString,
  STORAGE_PROVIDER: z.enum(["local", "s3-compatible"]).default("local"),
  STORAGE_BUCKET: optionalTrimmed,
  STORAGE_ENDPOINT: optionalTrimmed,
  STORAGE_REGION: optionalTrimmed,
  STORAGE_FORCE_PATH_STYLE: boolString,
  STORAGE_DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(300),
  STORAGE_MEDIA_URL_TTL_SECONDS: z.coerce.number().int().min(300).max(14400).default(7200),
  R2_UPLOAD_EXPIRY_MS: z.coerce.number().int().min(60_000).max(7 * 86_400_000).default(6 * 60 * 60 * 1000),
  R2_LATE_COMMIT_GRACE_MS: z.coerce.number().int().min(60_000).max(86_400_000).default(30 * 60 * 1000),
  R2_CLEANUP_WATCHDOG_INTERVAL_MS: z.coerce.number().int().min(5_000).max(86_400_000).default(300_000),
  R2_CLEANUP_BATCH_SIZE: z.coerce.number().int().min(1).max(50).default(20),
  R2_CLEANUP_TIME_BUDGET_MS: z.coerce.number().int().min(200).max(120_000).default(45_000),
  R2_CLEANUP_MAX_OPS_PER_RUN: z.coerce.number().int().min(1).max(200).default(40),
  R2_CLEANUP_LEASE_MS: z.coerce.number().int().min(1_000).max(1_800_000).default(120_000),
  R2_CLEANUP_DB_RESERVE_MS: z.coerce.number().int().min(50).max(15_000).default(5_000),
  STORAGE_ACCESS_KEY_ID: optionalTrimmed,
  STORAGE_SECRET_ACCESS_KEY: optionalTrimmed,
  WHATSAPP_ACCESS_TOKEN: optionalTrimmed,
  WHATSAPP_APP_SECRET: optionalTrimmed,
  WHATSAPP_VERIFY_TOKEN: optionalTrimmed,
  META_APP_SECRET: optionalTrimmed,
  META_WEBHOOK_ALLOW_UNSIGNED: boolString,
  WHATSAPP_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default("v22.0"),
  WHATSAPP_API_BASE_URL: z.string().url().default("https://graph.facebook.com"),
  ENABLE_CLOUDFLARE_STREAM: boolString,
  CLOUDFLARE_ACCOUNT_ID: optionalTrimmed,
  CLOUDFLARE_STREAM_API_TOKEN: optionalTrimmed,
  CLOUDFLARE_API_TOKEN: optionalTrimmed,
  CLOUDFLARE_STREAM_CUSTOMER_CODE: optionalTrimmed,
  CLOUDFLARE_STREAM_SIGNING_KEY_ID: optionalTrimmed,
  CLOUDFLARE_STREAM_SIGNING_KEY_PEM: optionalTrimmed,
  CLOUDFLARE_STREAM_WEBHOOK_SECRET: optionalTrimmed,
  CLOUDFLARE_R2_BUCKET_NAME: optionalTrimmed,
  CLOUDFLARE_R2_ACCESS_KEY_ID: optionalTrimmed,
  CLOUDFLARE_R2_SECRET_ACCESS_KEY: optionalTrimmed,
  CLOUDFLARE_R2_PUBLIC_DOMAIN: optionalTrimmed,
  OPENAI_API_KEY: optionalTrimmed,
  OPENAI_API_BASE_URL: optionalTrimmed,
  OPENAI_MODEL: z.string().default("gpt-4o-mini"),
  AI_EMBEDDING_MODEL: z.string().default("text-embedding-3-small"),
  AI_EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().default(1536),
  AZURE_OPENAI_ENDPOINT: optionalTrimmed,
  AZURE_OPENAI_API_KEY: optionalTrimmed,
  AZURE_OPENAI_API_VERSION: z.string().default("2024-10-21"),
  AZURE_OPENAI_CHAT_DEPLOYMENT: z.string().default("anei-teacher-agent"),
  AZURE_OPENAI_EMBEDDING_DEPLOYMENT: z.string().default("anei-rag-embeddings"),
});

const parsed = schema.parse(process.env);
if (parsed.PAYMENT_DEFAULT_PROVIDER === "flouci") {
  throw new Error(
    "PAYMENT_DEFAULT_PROVIDER=flouci is no longer supported: set it to clictopay, or mock on a staging deployment",
  );
}
const isBuildPhase = process.env.ANEI_BUILD_PHASE === "1";
export const isLocalProductionSmoke = process.env.ANEI_LOCAL_PRODUCTION === "1";
const origins = Array.from(new Set([parsed.APP_URL, ...parsed.TRUSTED_ORIGINS]));

export const env = {
  ...parsed,
  PAYMENT_DEFAULT_PROVIDER: parsed.PAYMENT_DEFAULT_PROVIDER as "clictopay" | "mock",
  TRUSTED_ORIGINS: origins,
};

if (
  env.ANEI_N8N_DISPATCH_TOKEN
  && env.N8N_ANEI_SERVICE_TOKEN
  && env.ANEI_N8N_DISPATCH_TOKEN === env.N8N_ANEI_SERVICE_TOKEN
) {
  throw new Error("ANEI_N8N_DISPATCH_TOKEN and N8N_ANEI_SERVICE_TOKEN must be distinct secrets.");
}

function isLocalUrl(value: string) {
  const host = new URL(value).hostname.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function isLocalDatabaseUrl(value: string) {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

if (env.META_WEBHOOK_ALLOW_UNSIGNED) {
  if (env.NODE_ENV !== "development" || !isLocalUrl(env.APP_URL)) {
    throw new Error("META_WEBHOOK_ALLOW_UNSIGNED is strictly forbidden outside local development with localhost APP_URL.");
  }
}

if (env.NODE_ENV === "production" && isLocalProductionSmoke) {
  if (!isLocalUrl(env.APP_URL) || !isLocalUrl(env.BETTER_AUTH_URL)) {
    throw new Error("ANEI_LOCAL_PRODUCTION may only be used with loopback APP_URL/BETTER_AUTH_URL values.");
  }
  if (!isLocalDatabaseUrl(env.DATABASE_URL)) {
    throw new Error("ANEI_LOCAL_PRODUCTION may only be used with a loopback PostgreSQL connection.");
  }
  if (env.TRUSTED_ORIGINS.some((origin) => !isLocalUrl(origin))) {
    throw new Error("ANEI_LOCAL_PRODUCTION may only trust loopback origins.");
  }
}

// `next build` evaluates server modules while creating the artifact. Deployment-only
// requirements belong to runtime startup, not artifact compilation. The build wrapper
// sets ANEI_BUILD_PHASE=1; the normal production start command does not.
if (env.NODE_ENV === "production" && !isBuildPhase && !isLocalProductionSmoke) {
  if (env.BETTER_AUTH_SECRET.startsWith("development-only") || env.BETTER_AUTH_SECRET.length < 48) {
    throw new Error("BETTER_AUTH_SECRET must be a strong production secret of at least 48 characters.");
  }
  if (!process.env.DATABASE_URL || /postgresql:\/\/anei:anei@/i.test(env.DATABASE_URL)) {
    throw new Error("DATABASE_URL must be an explicit non-development database credential in production.");
  }
  if (!env.APP_URL.startsWith("https://") || !env.BETTER_AUTH_URL.startsWith("https://")) {
    throw new Error("APP_URL and BETTER_AUTH_URL must use HTTPS in production.");
  }
  if (env.TRUSTED_ORIGINS.some(isLocalUrl)) throw new Error("TRUSTED_ORIGINS must not contain localhost in production.");
  // Isolated staging deployments run with NODE_ENV=production (e.g. Vercel) but have no real
  // payment provider credentials yet. Mock payments stay forbidden unless the deployment is
  // explicitly marked ANEI_DEPLOYMENT_ENV=staging and mock is opted into on both flags.
  const stagingMockPaymentsEnabled =
    env.ANEI_DEPLOYMENT_ENV === "staging"
    && env.PAYMENT_ALLOW_MOCK
    && env.PAYMENT_DEFAULT_PROVIDER === "mock";
  if (!stagingMockPaymentsEnabled && (env.PAYMENT_ALLOW_MOCK || env.PAYMENT_DEFAULT_PROVIDER === "mock")) {
    throw new Error("Mock payments are forbidden in production.");
  }
  if (!env.AUTH_REQUIRE_EMAIL_VERIFICATION) {
    throw new Error("AUTH_REQUIRE_EMAIL_VERIFICATION must be enabled in production.");
  }
  if (env.SMTP_HOST === "localhost" || env.SMTP_HOST === "127.0.0.1") {
    throw new Error("Production email verification requires a real SMTP/provider host, not localhost.");
  }
  if (!env.SMTP_USER || !env.SMTP_PASS) {
    throw new Error("Production email verification requires SMTP_USER and SMTP_PASS.");
  }
  if (!process.env.SMTP_FROM || /@[^>\s]*\.local(?:>|\s|$)/i.test(env.SMTP_FROM)) {
    throw new Error("SMTP_FROM must be an explicit production sender on a real domain.");
  }
  if (!process.env.CONTACT_EMAIL || env.CONTACT_EMAIL.endsWith(".local")) {
    throw new Error("CONTACT_EMAIL must be an explicit production contact address on a real domain.");
  }
  if (!process.env.CONTACT_ADDRESS || env.CONTACT_ADDRESS.trim() === "Tunis, Tunisie") {
    throw new Error("CONTACT_ADDRESS must be an explicit academy-approved production value.");
  }
  if (env.SEED_DEMO_DATA) {
    throw new Error("SEED_DEMO_DATA must be false in production.");
  }
  if (env.ENABLE_GOOGLE_AUTH && (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET)) {
    throw new Error("Google auth is enabled but GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET are missing.");
  }
  if (env.ENABLE_CLICTOPAY && (!env.CLICTOPAY_USERNAME || !env.CLICTOPAY_PASSWORD || !env.CLICTOPAY_BASE_URL)) {
    throw new Error("ClicToPay is enabled but CLICTOPAY_USERNAME/CLICTOPAY_PASSWORD/CLICTOPAY_BASE_URL are missing.");
  }
  if (env.ENABLE_CLICTOPAY && (isLocalUrl(env.CLICTOPAY_BASE_URL) || !env.CLICTOPAY_BASE_URL.startsWith("https://"))) {
    throw new Error("CLICTOPAY_BASE_URL must be an HTTPS non-localhost URL in production.");
  }
  if (env.CLICTOPAY_RETURN_BASE_URL && (isLocalUrl(env.CLICTOPAY_RETURN_BASE_URL) || !env.CLICTOPAY_RETURN_BASE_URL.startsWith("https://"))) {
    throw new Error("CLICTOPAY_RETURN_BASE_URL must be an HTTPS non-localhost URL in production.");
  }
  if (env.ENABLE_AI) {
    throw new Error("ENABLE_AI cannot be true in production until the AI provider/retrieval security implementation is complete.");
  }
  if (env.ENABLE_ADMIN_MFA) {
    throw new Error("ENABLE_ADMIN_MFA cannot be true until the supported MFA flow and recovery UX are implemented.");
  }
  if (env.PAYMENT_DEFAULT_PROVIDER === "clictopay" && !env.ENABLE_CLICTOPAY) {
    throw new Error("ClicToPay is the default payment provider but ENABLE_CLICTOPAY is false.");
  }
  if (env.STORAGE_PROVIDER === "local") {
    throw new Error("Production protected media requires STORAGE_PROVIDER=s3-compatible.");
  }
  if (env.STORAGE_PROVIDER === "s3-compatible" && (!env.STORAGE_BUCKET || !env.STORAGE_REGION || !env.STORAGE_ACCESS_KEY_ID || !env.STORAGE_SECRET_ACCESS_KEY)) {
    throw new Error("S3-compatible storage is selected but required storage configuration is incomplete.");
  }
  if (env.ENABLE_WHATSAPP && (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_APP_SECRET || !env.WHATSAPP_VERIFY_TOKEN)) {
    throw new Error("WhatsApp is enabled but WHATSAPP_ACCESS_TOKEN/WHATSAPP_APP_SECRET/WHATSAPP_VERIFY_TOKEN are missing.");
  }
  if (
    (process.env.META_PAGE_ACCESS_TOKEN || process.env.META_INSTAGRAM_ACCESS_TOKEN) &&
    !(env.META_APP_SECRET || env.WHATSAPP_APP_SECRET)
  ) {
    throw new Error("Meta messaging is enabled but META_APP_SECRET (or WHATSAPP_APP_SECRET) is missing in production.");
  }
  if (env.ENABLE_WHATSAPP_AUTO_WELCOME && !env.ENABLE_WHATSAPP) {
    throw new Error("ENABLE_WHATSAPP_AUTO_WELCOME requires ENABLE_WHATSAPP.");
  }
  if (env.ENABLE_WHATSAPP_AI_REPLIES) {
    // Same conservative posture as ENABLE_AI: the WhatsApp auto-reply model
    // has no retrieval/quota/eval hardening yet (docs/premium/ROADMAP.md
    // Phase 10 boundary) — never enabled in production until that work lands.
    throw new Error("ENABLE_WHATSAPP_AI_REPLIES cannot be true in production until the AI reply implementation is reviewed and hardened.");
  }
  if (
    env.ENABLE_CLOUDFLARE_STREAM &&
    (!env.CLOUDFLARE_ACCOUNT_ID ||
      (!env.CLOUDFLARE_STREAM_API_TOKEN && !env.CLOUDFLARE_API_TOKEN) ||
      !env.CLOUDFLARE_STREAM_CUSTOMER_CODE)
  ) {
    throw new Error(
      "Cloudflare Stream is enabled but CLOUDFLARE_ACCOUNT_ID/(CLOUDFLARE_STREAM_API_TOKEN or CLOUDFLARE_API_TOKEN)/CLOUDFLARE_STREAM_CUSTOMER_CODE are missing.",
    );
  }
}

export const googleAuthConfigured = isGoogleAuthConfigured({
  enabled: env.ENABLE_GOOGLE_AUTH,
  clientId: env.GOOGLE_CLIENT_ID,
  clientSecret: env.GOOGLE_CLIENT_SECRET,
});
export const clictopayConfigured = Boolean(
  env.ENABLE_CLICTOPAY && env.CLICTOPAY_USERNAME && env.CLICTOPAY_PASSWORD && env.CLICTOPAY_BASE_URL,
);
export const whatsappConfigured = Boolean(
  env.ENABLE_WHATSAPP && env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_APP_SECRET && env.WHATSAPP_VERIFY_TOKEN,
);
export const whatsappAutoWelcomeConfigured = Boolean(env.ENABLE_WHATSAPP_AUTO_WELCOME && whatsappConfigured);
export const whatsappAiRepliesConfigured = Boolean(
  env.ENABLE_WHATSAPP_AI_REPLIES && whatsappConfigured && env.OPENAI_API_KEY,
);
export const cloudflareStreamConfigured = Boolean(
  env.ENABLE_CLOUDFLARE_STREAM &&
    env.CLOUDFLARE_ACCOUNT_ID &&
    (env.CLOUDFLARE_STREAM_API_TOKEN || env.CLOUDFLARE_API_TOKEN) &&
    env.CLOUDFLARE_STREAM_CUSTOMER_CODE,
);
export const cloudflareR2Configured = Boolean(
  env.CLOUDFLARE_R2_BUCKET_NAME &&
    env.CLOUDFLARE_R2_ACCESS_KEY_ID &&
    env.CLOUDFLARE_R2_SECRET_ACCESS_KEY,
);
