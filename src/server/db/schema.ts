import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  vector,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { WebinarFormField } from "@/lib/webinars";

const now = () => new Date();
const id = () => crypto.randomUUID();
const verificationCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

export const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

// -----------------------------------------------------------------------------
// Better Auth core tables + ANEI-safe user fields.
// Field names intentionally match Better Auth's public schema contract.
// -----------------------------------------------------------------------------
export const user = pgTable(
  "user",
  {
    id: text("id").primaryKey().$defaultFn(id),
    name: text("name").notNull(),
    email: text("email").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    role: text("role").notNull().default("USER"),
    locale: text("locale").notNull().default("fr"),
    profileType: text("profile_type").notNull().default("learner"),
    referredByCode: text("referred_by_code"),
    phone: text("phone"),
    professionalPostStatus: text("professional_post_status").notNull().default("LEARNER_ONLY"),
    isPreviewAccount: boolean("is_preview_account").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("user_email_unique").on(table.email),
    uniqueIndex("user_phone_unique").on(table.phone).where(sql`${table.phone} IS NOT NULL AND ${table.phone} != ''`),
    index("user_role_idx").on(table.role),
    index("user_created_at_idx").on(table.createdAt),
    index("user_is_preview_account_idx").on(table.isPreviewAccount).where(sql`${table.isPreviewAccount} = true`),
    check("user_role_check", sql`${table.role} in ('USER','ADMIN','SUPER_ADMIN')`),
    check("user_locale_check", sql`${table.locale} in ('fr','ar')`),
    check("user_profile_type_check", sql`${table.profileType} in ('learner','teacher','avs','parent','specialist','institution')`),
    check("user_professional_post_status_check", sql`${table.professionalPostStatus} in ('LEARNER_ONLY','CANDIDATE_UNDER_REVIEW','APPROVED_AVS','APPROVED_SPECIALIST')`),
  ],
);

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey().$defaultFn(id),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    uniqueIndex("session_token_unique").on(table.token),
    index("session_user_idx").on(table.userId),
    index("session_expires_idx").on(table.expiresAt),
  ],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey().$defaultFn(id),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("account_user_idx").on(table.userId),
    uniqueIndex("account_provider_unique").on(table.providerId, table.accountId),
  ],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey().$defaultFn(id),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

export const userProfile = pgTable(
  "user_profile",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    birthDate: timestamp("birth_date", { withTimezone: true }),
    birthYear: integer("birth_year"),
    phoneNumber: text("phone_number"),
    phoneVerifiedAt: timestamp("phone_verified_at", { withTimezone: true }),
    country: text("country"),
    governorate: text("governorate"),
    city: text("city"),
    preferredLocale: text("preferred_locale").notNull().default("fr"),
    requestedPersona: text("requested_persona"),
    educationLevel: text("education_level"),
    institutionName: text("institution_name"),
    onboardingCompletedAt: timestamp("onboarding_completed_at", { withTimezone: true }),
    termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
    privacyAcceptedAt: timestamp("privacy_accepted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("user_profile_user_unique").on(table.userId),
    index("user_profile_phone_idx").on(table.phoneNumber),
    check("user_profile_locale_check", sql`${table.preferredLocale} in ('fr','ar')`),
    check(
      "user_profile_requested_persona_check",
      sql`${table.requestedPersona} is null or ${table.requestedPersona} in ('STUDENT','AVS','PARENT','TEACHER','SPECIALIST','ORGANIZATION')`,
    ),
    check(
      "user_profile_birth_year_bounds_check",
      sql`${table.birthYear} is null or (${table.birthYear} >= 1900 and ${table.birthYear} <= 2100)`,
    ),
  ],
);

export const authSessionAssurance = pgTable(
  "auth_session_assurance",
  {
    id: text("id").primaryKey().$defaultFn(id),
    sessionId: text("session_id")
      .notNull()
      .references(() => session.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    method: text("method").notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("auth_session_assurance_session_unique").on(table.sessionId),
    index("auth_session_assurance_user_idx").on(table.userId),
    index("auth_session_assurance_expires_idx").on(table.expiresAt),
    check("auth_session_assurance_method_check", sql`${table.method} in ('EMAIL','WHATSAPP')`),
  ],
);

export const authVerificationChallenge = pgTable(
  "auth_verification_challenge",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    sessionId: text("session_id").references(() => session.id, { onDelete: "cascade" }),
    purpose: text("purpose").notNull(),
    channel: text("channel").notNull(),
    destination: text("destination").notNull(),
    destinationMasked: text("destination_masked").notNull(),
    codeHash: text("code_hash").notNull(),
    status: text("status").notNull().default("ACTIVE"),
    attemptCount: integer("attempt_count").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    resendAvailableAt: timestamp("resend_available_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    deliveryVersion: integer("delivery_version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("auth_verification_challenge_user_idx").on(table.userId, table.status, table.createdAt),
    index("auth_verification_challenge_session_idx").on(table.sessionId, table.purpose, table.status),
    index("auth_verification_challenge_destination_idx").on(table.destination, table.createdAt),
    check(
      "auth_verification_challenge_purpose_check",
      sql`${table.purpose} in ('LOGIN','PASSWORD_RESET','ACCOUNT_RECOVERY','VERIFY_EMAIL','VERIFY_PHONE','CHANGE_EMAIL','CHANGE_PHONE','SENSITIVE_ACTION')`,
    ),
    check("auth_verification_challenge_channel_check", sql`${table.channel} in ('EMAIL','WHATSAPP')`),
    check(
      "auth_verification_challenge_status_check",
      sql`${table.status} in ('ACTIVE','VERIFIED','LOCKED','SUPERSEDED','EXPIRED','CANCELLED')`,
    ),
    check("auth_verification_challenge_attempt_nonnegative", sql`${table.attemptCount} >= 0`),
    check("auth_verification_challenge_max_attempt_positive", sql`${table.maxAttempts} > 0`),
    check("auth_verification_challenge_delivery_version_positive", sql`${table.deliveryVersion} > 0`),
  ],
);

export const authResetAuthorization = pgTable(
  "auth_reset_authorization",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    challengeId: text("challenge_id")
      .notNull()
      .references(() => authVerificationChallenge.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    status: text("status").notNull().default("ACTIVE"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("auth_reset_authorization_token_hash_unique").on(table.tokenHash),
    uniqueIndex("auth_reset_authorization_active_user_unique")
      .on(table.userId)
      .where(sql`${table.status} = 'ACTIVE'`),
    check("auth_reset_authorization_status_check", sql`${table.status} in ('ACTIVE','CONSUMED','EXPIRED','REVOKED')`),
  ],
);

export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull(),
    status: text("status").notNull().default("ACTIVE"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("password_reset_tokens_token_hash_unique").on(table.tokenHash),
    index("password_reset_tokens_user_status_idx").on(table.userId, table.status),
    index("password_reset_tokens_email_idx").on(table.email),
    check("password_reset_tokens_status_check", sql`${table.status} in ('ACTIVE','CONSUMED','EXPIRED','REVOKED')`),
  ],
);

export const authEvent = pgTable(
  "auth_event",
  {
    id: text("id").primaryKey().$defaultFn(id),
    requestId: text("request_id").notNull(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    provider: text("provider"),
    channel: text("channel"),
    purpose: text("purpose"),
    eventType: text("event_type").notNull(),
    safeReasonCode: text("safe_reason_code"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("auth_event_created_idx").on(table.createdAt),
    index("auth_event_user_created_idx").on(table.userId, table.createdAt),
    check("auth_event_channel_check", sql`${table.channel} is null or ${table.channel} in ('EMAIL','WHATSAPP')`),
    check(
      "auth_event_purpose_check",
      sql`${table.purpose} is null or ${table.purpose} in ('LOGIN','PASSWORD_RESET','ACCOUNT_RECOVERY','VERIFY_EMAIL','VERIFY_PHONE','CHANGE_EMAIL','CHANGE_PHONE','SENSITIVE_ACTION')`,
    ),
  ],
);

export const rateLimit = pgTable(
  "rateLimit",
  {
    id: text("id").primaryKey().$defaultFn(id),
    key: text("key").notNull(),
    count: integer("count").notNull(),
    lastRequest: bigint("last_request", { mode: "number" }).notNull(),
  },
  (table) => [uniqueIndex("rate_limit_key_unique").on(table.key)],
);

export const userOnboardingAnalytics = pgTable(
  "user_onboarding_analytics",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    subRole: text("sub_role"),
    specialty: text("specialty"),
    governorate: text("governorate").notNull(),
    city: text("city").notNull(),
    acquisitionSource: text("acquisition_source"),
    ageGroup: text("age_group"),
    pathologies: text("pathologies").array(),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    lastLoginDevice: text("last_login_device"),
    lastLoginLocale: text("last_login_locale"),
    loginCount: integer("login_count").notNull().default(1),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("user_onboarding_analytics_user_unique").on(table.userId),
    index("user_onboarding_analytics_category_idx").on(table.category),
    index("user_onboarding_analytics_governorate_idx").on(table.governorate),
    index("user_onboarding_analytics_source_idx").on(table.acquisitionSource),
  ],
);

export type UserOnboardingAnalyticsRow = typeof userOnboardingAnalytics.$inferSelect;

// -----------------------------------------------------------------------------
// Domain tables.
// Monetary values are stored as millimes to avoid floating-point errors.
// -----------------------------------------------------------------------------
export const courses = pgTable(
  "courses",
  {
    id: text("id").primaryKey().$defaultFn(id),
    slug: text("slug").notNull(),
    titleFr: text("title_fr").notNull(),
    titleAr: text("title_ar").notNull(),
    summaryFr: text("summary_fr").notNull(),
    summaryAr: text("summary_ar").notNull(),
    descriptionFr: text("description_fr").notNull(),
    descriptionAr: text("description_ar").notNull(),
    category: text("category").notNull(),
    level: text("level").notNull().default("beginner"),
    mode: text("mode").notNull().default("online"),
    trainerName: text("trainer_name").notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    priceMillimes: integer("price_millimes").notNull().default(0),
    startAt: timestamp("start_at", { withTimezone: true }),
    coverImage: text("cover_image"),
    published: boolean("published").notNull().default(false),
    featured: boolean("featured").notNull().default(false),
    qualifiesForProfessionalPromotion: boolean("qualifies_for_professional_promotion").notNull().default(false),
    qualifyingTargetType: text("qualifying_target_type"),
    qualifyingTargetCategory: text("qualifying_target_category"),
    objectives: jsonb("objectives").$type<{ fr: string[]; ar: string[] }>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("courses_slug_unique").on(table.slug),
    index("courses_category_idx").on(table.category),
    index("courses_published_idx").on(table.published),
    index("courses_published_created_idx").on(table.published, table.createdAt),
    index("courses_published_price_idx").on(table.published, table.priceMillimes),
    check("courses_duration_positive", sql`${table.durationMinutes} > 0`),
    check("courses_price_nonnegative", sql`${table.priceMillimes} >= 0`),
    check("courses_level_check", sql`${table.level} in ('beginner','intermediate','advanced')`),
    check("courses_mode_check", sql`${table.mode} in ('online','hybrid','onsite')`),
  ],
);

export const courseModules = pgTable(
  "course_modules",
  {
    id: text("id").primaryKey().$defaultFn(id),
    courseId: text("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    titleFr: text("title_fr").notNull(),
    titleAr: text("title_ar").notNull(),
    descriptionFr: text("description_fr").notNull().default(""),
    descriptionAr: text("description_ar").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("course_modules_course_position_unique").on(table.courseId, table.position),
    index("course_modules_course_idx").on(table.courseId),
    check("course_modules_position_positive", sql`${table.position} > 0`),
  ],
);

export const lessons = pgTable(
  "lessons",
  {
    id: text("id").primaryKey().$defaultFn(id),
    courseId: text("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    moduleId: text("module_id").references(() => courseModules.id, { onDelete: "set null" }),
    position: integer("position").notNull(),
    titleFr: text("title_fr").notNull(),
    titleAr: text("title_ar").notNull(),
    descriptionFr: text("description_fr").notNull().default(""),
    descriptionAr: text("description_ar").notNull().default(""),
    durationSeconds: integer("duration_seconds").notNull().default(0),
    videoUrl: text("video_url"),
    documentUrl: text("document_url"),
    preview: boolean("preview").notNull().default(false),
    // Phase 8: media provider abstraction. 'internal' (default) preserves the
    // existing videoUrl/signedMediaUrl() path unchanged. 'youtube' is for
    // public/preview lessons (embed by canonical video id, no signing).
    // 'cloudflare_stream' is for protected paid video (mediaRef is the Stream
    // video UID; a short-lived playback token is requested server-side only
    // after the same enrollment/entitlement check getLearningCourse() uses).
    mediaProvider: text("media_provider").notNull().default("internal"),
    mediaRef: text("media_ref"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("lessons_course_position_unique").on(table.courseId, table.position),
    index("lessons_course_idx").on(table.courseId),
    index("lessons_module_idx").on(table.moduleId),
    check("lessons_position_positive", sql`${table.position} > 0`),
    check("lessons_duration_nonnegative", sql`${table.durationSeconds} >= 0`),
    check("lessons_media_provider_check", sql`${table.mediaProvider} in ('internal','youtube','cloudflare_stream')`),
  ],
);

export const videoAssets = pgTable(
  "video_assets",
  {
    id: text("id").primaryKey().$defaultFn(id),
    lessonId: text("lesson_id").references(() => lessons.id, { onDelete: "set null" }),
    courseId: text("course_id").references(() => courses.id, { onDelete: "set null" }),
    provider: text("provider").notNull().default("LOCAL_DEV"),
    cloudflareUid: text("cloudflare_uid").notNull(),
    originalFilename: text("original_filename").notNull().default(""),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }).notNull().default(0),
    mimeType: text("mime_type").notNull().default("video/mp4"),
    status: text("status").notNull().default("UPLOADING"),
    encodingProgressPercent: integer("encoding_progress_percent").notNull().default(0),
    durationSeconds: integer("duration_seconds").notNull().default(0),
    playbackHlsUrl: text("playback_hls_url"),
    playbackDashUrl: text("playback_dash_url"),
    thumbnailUrl: text("thumbnail_url"),
    requireSignedUrls: boolean("require_signed_urls").notNull().default(true),
    uploadedByAdminId: text("uploaded_by_admin_id").references(() => user.id, { onDelete: "set null" }),
    storageCleanupStatus: text("storage_cleanup_status").notNull().default("PENDING"),
    storageCleanupAttempts: integer("storage_cleanup_attempts").notNull().default(0),
    storageCleanupLastError: text("storage_cleanup_last_error"),
    storageCleanupNextRetryAt: timestamp("storage_cleanup_next_retry_at", { withTimezone: true }),
    storageCleanedAt: timestamp("storage_cleaned_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("video_assets_cloudflare_uid_unique").on(table.cloudflareUid),
    index("video_assets_lesson_idx").on(table.lessonId),
    index("video_assets_course_idx").on(table.courseId),
    index("video_assets_status_idx").on(table.status),
    index("video_assets_created_at_idx").on(table.createdAt),
    index("video_assets_r2_cleanup_idx").on(
      table.provider,
      table.status,
      table.storageCleanupStatus,
      table.storageCleanupNextRetryAt,
      table.updatedAt,
    ),
    check("video_assets_provider_check", sql`${table.provider} in ('CLOUDFLARE_STREAM','CLOUDFLARE_R2','LOCAL_DEV')`),
    check("video_assets_status_check", sql`${table.status} in ('UPLOADING','PROCESSING','READY','ERROR')`),
    check(
      "video_assets_storage_cleanup_status_check",
      sql`${table.storageCleanupStatus} in ('PENDING','RETRY','CLEANED')`,
    ),
  ],
);

export const enrollments = pgTable(
  "enrollments",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    courseId: text("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("active"),
    progressPercent: integer("progress_percent").notNull().default(0),
    // Phase 7: descriptive metadata only, never a second entitlement path —
    // every existing entitlement check (hasEntitlement, getLearningCourse)
    // continues to check only for the presence of an enrollments row, not
    // its source. See docs/premium/ROADMAP.md Phase 7, DATA_MODEL.md §8.
    source: text("source").notNull().default("PAYMENT"),
    enrolledAt: timestamp("enrolled_at", { withTimezone: true }).notNull().$defaultFn(now),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("enrollment_user_course_unique").on(table.userId, table.courseId),
    index("enrollment_user_idx").on(table.userId),
    index("enrollment_course_idx").on(table.courseId),
    index("enrollment_status_idx").on(table.status),
    check("enrollment_progress_range", sql`${table.progressPercent} between 0 and 100`),
    check("enrollment_status_check", sql`${table.status} in ('active','completed','cancelled')`),
    check(
      "enrollment_source_check",
      sql`${table.source} in ('PAYMENT','TEST_PASS','ORGANIZATION','ADMIN','MANUAL')`,
    ),
  ],
);

export const lessonProgress = pgTable(
  "lesson_progress",
  {
    id: text("id").primaryKey().$defaultFn(id),
    enrollmentId: text("enrollment_id")
      .notNull()
      .references(() => enrollments.id, { onDelete: "cascade" }),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    watchedSeconds: integer("watched_seconds").notNull().default(0),
    resumeSeconds: integer("resume_seconds").notNull().default(0),
    watchedBudgetMs: integer("watched_budget_ms").notNull().default(0),
    playbackActive: boolean("playback_active").notNull().default(false),
    lastTelemetryAt: timestamp("last_telemetry_at", { withTimezone: true }),
    completed: boolean("completed").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("lesson_progress_unique").on(table.enrollmentId, table.lessonId),
    check("lesson_progress_watched_nonnegative", sql`${table.watchedSeconds} >= 0`),
    check("lesson_progress_resume_nonnegative", sql`${table.resumeSeconds} >= 0`),
    check("lesson_progress_budget_nonnegative", sql`${table.watchedBudgetMs} >= 0`),
  ],
);

export const lessonProgressEvents = pgTable(
  "lesson_progress_events",
  {
    id: text("id").primaryKey().$defaultFn(id),
    enrollmentId: text("enrollment_id")
      .notNull()
      .references(() => enrollments.id, { onDelete: "cascade" }),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    positionSeconds: integer("position_seconds").notNull().default(0),
    playbackDeltaMs: integer("playback_delta_ms").notNull().default(0),
    responseSnapshot: jsonb("response_snapshot").$type<{
      percent: number;
      lessonCompleted: boolean;
      courseCompleted: boolean;
      certificateCode: string | null;
      watchedSeconds: number;
      resumeSeconds: number;
      acceptedBudgetMs: number;
      playbackActive: boolean;
    }>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("lesson_progress_events_unique").on(table.enrollmentId, table.lessonId, table.eventId),
    index("lesson_progress_events_lookup_idx").on(table.enrollmentId, table.lessonId, table.createdAt),
  ],
);

export const videoCheckpoint = pgTable(
  "video_checkpoint",
  {
    id: text("id").primaryKey().$defaultFn(id),
    lessonId: text("lesson_id").notNull().references(() => lessons.id, { onDelete: "cascade" }),
    // triggerSeconds >= the lesson's durationSeconds marks a post-video (formative) question
    // rather than an in-stream pause point.
    triggerSeconds: integer("trigger_seconds").notNull(),
    kind: text("kind").notNull().default("REFLECTION"),
    promptFr: text("prompt_fr").notNull(),
    promptAr: text("prompt_ar").notNull(),
    options: jsonb("options").$type<{ id: string; textFr: string; textAr: string }[]>(),
    correctOptionId: text("correct_option_id"),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("video_checkpoint_lesson_idx").on(table.lessonId, table.triggerSeconds),
    check("video_checkpoint_kind_check", sql`${table.kind} in ('REFLECTION','QUIZ')`),
    check("video_checkpoint_trigger_check", sql`${table.triggerSeconds} >= 0`),
  ],
);

export const videoCheckpointResponse = pgTable(
  "video_checkpoint_response",
  {
    id: text("id").primaryKey().$defaultFn(id),
    enrollmentId: text("enrollment_id").notNull().references(() => enrollments.id, { onDelete: "cascade" }),
    checkpointId: text("checkpoint_id").notNull().references(() => videoCheckpoint.id, { onDelete: "cascade" }),
    responseText: text("response_text"),
    selectedOptionId: text("selected_option_id"),
    correct: boolean("correct"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("video_checkpoint_response_unique").on(table.enrollmentId, table.checkpointId),
  ],
);

export const courseDiscussionPosts = pgTable(
  "course_discussion_posts",
  {
    id: text("id").primaryKey().$defaultFn(id),
    courseId: text("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    authorUserId: text("author_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    parentId: text("parent_id"),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    foreignKey({ columns: [table.parentId], foreignColumns: [table.id] }).onDelete("cascade"),
    index("course_discussion_course_created_idx").on(table.courseId, table.createdAt),
    index("course_discussion_parent_idx").on(table.parentId),
    index("course_discussion_author_idx").on(table.authorUserId, table.createdAt),
    check("course_discussion_body_length_check", sql`char_length(btrim(${table.body})) between 2 and 2000`),
  ],
);

// LMS assessments are intentionally separate from the organization-scoped
// `assessment` table below, which represents a CRM/admission evaluation.
export const learningAssessment = pgTable(
  "learning_assessment",
  {
    id: text("id").primaryKey().$defaultFn(id),
    courseId: text("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
    moduleId: text("module_id").references(() => courseModules.id, { onDelete: "cascade" }),
    titleFr: text("title_fr").notNull(),
    titleAr: text("title_ar").notNull(),
    instructionsFr: text("instructions_fr").notNull().default(""),
    instructionsAr: text("instructions_ar").notNull().default(""),
    timeLimitSeconds: integer("time_limit_seconds").notNull().default(900),
    passingScore: integer("passing_score").notNull().default(70),
    maxAttempts: integer("max_attempts").notNull().default(3),
    published: boolean("published").notNull().default(false),
    revealAnswersAfterPass: boolean("reveal_answers_after_pass").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("learning_assessment_course_idx").on(table.courseId, table.published),
    index("learning_assessment_module_idx").on(table.moduleId),
    check("learning_assessment_time_limit_check", sql`${table.timeLimitSeconds} between 60 and 14400`),
    check("learning_assessment_passing_score_check", sql`${table.passingScore} between 0 and 100`),
    check("learning_assessment_max_attempts_check", sql`${table.maxAttempts} between 1 and 10`),
  ],
);

export const learningQuestion = pgTable(
  "learning_question",
  {
    id: text("id").primaryKey().$defaultFn(id),
    assessmentId: text("assessment_id").notNull().references(() => learningAssessment.id, { onDelete: "cascade" }),
    promptFr: text("prompt_fr").notNull(),
    promptAr: text("prompt_ar").notNull(),
    type: text("type").notNull(),
    position: integer("position").notNull(),
    points: integer("points").notNull(),
    explanationFr: text("explanation_fr"),
    explanationAr: text("explanation_ar"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("learning_question_assessment_position_unique").on(table.assessmentId, table.position),
    index("learning_question_assessment_idx").on(table.assessmentId),
    check("learning_question_type_check", sql`${table.type} in ('SINGLE_CHOICE','MULTIPLE_CHOICE','TRUE_FALSE')`),
    check("learning_question_position_check", sql`${table.position} between 1 and 1000`),
    check("learning_question_points_check", sql`${table.points} between 1 and 100`),
  ],
);

export const learningQuestionOption = pgTable(
  "learning_question_option",
  {
    id: text("id").primaryKey().$defaultFn(id),
    questionId: text("question_id").notNull().references(() => learningQuestion.id, { onDelete: "cascade" }),
    textFr: text("text_fr").notNull(),
    textAr: text("text_ar").notNull(),
    position: integer("position").notNull(),
    isCorrect: boolean("is_correct").notNull().default(false),
  },
  (table) => [
    uniqueIndex("learning_question_option_position_unique").on(table.questionId, table.position),
    index("learning_question_option_question_idx").on(table.questionId),
    check("learning_question_option_position_check", sql`${table.position} between 1 and 20`),
  ],
);

export const learningAttempt = pgTable(
  "learning_attempt",
  {
    id: text("id").primaryKey().$defaultFn(id),
    assessmentId: text("assessment_id").notNull().references(() => learningAssessment.id, { onDelete: "cascade" }),
    enrollmentId: text("enrollment_id").notNull().references(() => enrollments.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    attemptNumber: integer("attempt_number").notNull(),
    status: text("status").notNull().default("IN_PROGRESS"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().$defaultFn(now),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    rawPoints: integer("raw_points"),
    maxPoints: integer("max_points"),
    percentage: integer("percentage"),
    passed: boolean("passed"),
  },
  (table) => [
    uniqueIndex("learning_attempt_user_number_unique").on(table.assessmentId, table.userId, table.attemptNumber),
    uniqueIndex("learning_attempt_one_active_unique").on(table.assessmentId, table.userId).where(sql`${table.status} = 'IN_PROGRESS'`),
    index("learning_attempt_assessment_submitted_idx").on(table.assessmentId, table.submittedAt),
    index("learning_attempt_user_idx").on(table.userId, table.startedAt),
    check("learning_attempt_number_check", sql`${table.attemptNumber} between 1 and 10`),
    check("learning_attempt_status_check", sql`${table.status} in ('IN_PROGRESS','SUBMITTED','EXPIRED','GRADED')`),
    check("learning_attempt_points_check", sql`${table.rawPoints} is null or ${table.rawPoints} >= 0`),
    check("learning_attempt_max_points_check", sql`${table.maxPoints} is null or ${table.maxPoints} > 0`),
    check("learning_attempt_percentage_check", sql`${table.percentage} is null or ${table.percentage} between 0 and 100`),
  ],
);

export const learningAnswer = pgTable(
  "learning_answer",
  {
    id: text("id").primaryKey().$defaultFn(id),
    attemptId: text("attempt_id").notNull().references(() => learningAttempt.id, { onDelete: "cascade" }),
    questionId: text("question_id").notNull().references(() => learningQuestion.id, { onDelete: "cascade" }),
    selectedOptionIds: jsonb("selected_option_ids").$type<string[]>().notNull(),
    pointsAwarded: integer("points_awarded").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("learning_answer_attempt_question_unique").on(table.attemptId, table.questionId),
    index("learning_answer_attempt_idx").on(table.attemptId),
    check("learning_answer_points_check", sql`${table.pointsAwarded} >= 0`),
  ],
);

// Gamification: virtual points economy (no real currency, no payment
// integration). Balance is always SUM(delta) over this ledger — never a
// separately stored counter — to avoid drift between a cached balance and
// the transactions that produced it. The partial unique index on
// (userId, reason, referenceId) is what makes grantPoints() idempotent: a
// retried/duplicate call for the same lesson/course/attempt/etc. is a safe
// no-op rather than a double award.
export const pointsLedger = pgTable(
  "points_ledger",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    delta: integer("delta").notNull(),
    reason: text("reason").notNull(),
    referenceType: text("reference_type"),
    referenceId: text("reference_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("points_ledger_user_idx").on(table.userId, table.createdAt),
    uniqueIndex("points_ledger_idempotency_unique").on(table.userId, table.reason, table.referenceId).where(sql`${table.referenceId} is not null`),
    check("points_ledger_reason_check", sql`${table.reason} in ('LESSON_COMPLETE','COURSE_COMPLETE','QUIZ_PASSED','REFERRAL_BONUS','REWARD_REDEMPTION','ADMIN_ADJUSTMENT','TRACK_MILESTONE')`),
  ],
);

export const rewardItem = pgTable(
  "reward_item",
  {
    id: text("id").primaryKey().$defaultFn(id),
    titleFr: text("title_fr").notNull(),
    titleAr: text("title_ar").notNull(),
    descriptionFr: text("description_fr").notNull().default(""),
    descriptionAr: text("description_ar").notNull().default(""),
    costPoints: integer("cost_points").notNull(),
    stock: integer("stock"),
    coverImage: text("cover_image"),
    published: boolean("published").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    check("reward_item_cost_positive", sql`${table.costPoints} > 0`),
    check("reward_item_stock_nonnegative", sql`${table.stock} is null or ${table.stock} >= 0`),
  ],
);

export const rewardRedemption = pgTable(
  "reward_redemption",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    rewardItemId: text("reward_item_id").notNull().references(() => rewardItem.id, { onDelete: "cascade" }),
    costPoints: integer("cost_points").notNull(),
    status: text("status").notNull().default("PENDING"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    fulfilledAt: timestamp("fulfilled_at", { withTimezone: true }),
  },
  (table) => [
    index("reward_redemption_user_idx").on(table.userId, table.createdAt),
    check("reward_redemption_status_check", sql`${table.status} in ('PENDING','FULFILLED','CANCELLED')`),
  ],
);

// One referral code per user (lazily created on first visit to the referral
// page). referralConversion.referredUserId is unique: a given account can be
// the "referred" party of at most one referral, ever.
export const referralCode = pgTable(
  "referral_code",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("referral_code_user_unique").on(table.userId),
    uniqueIndex("referral_code_code_unique").on(table.code),
  ],
);

export const referralConversion = pgTable(
  "referral_conversion",
  {
    id: text("id").primaryKey().$defaultFn(id),
    referralCodeId: text("referral_code_id").notNull().references(() => referralCode.id, { onDelete: "cascade" }),
    referredUserId: text("referred_user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("PENDING"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    rewardedAt: timestamp("rewarded_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("referral_conversion_referred_user_unique").on(table.referredUserId),
    index("referral_conversion_code_idx").on(table.referralCodeId),
    check("referral_conversion_status_check", sql`${table.status} in ('PENDING','REWARDED')`),
  ],
);

// Automated content-publish notifications (news/webinar/course). One row per
// publish event; the outbox BROADCAST_EMAIL_SEND handler resolves the
// audience itself at send time rather than trusting a snapshot here.
export const broadcastNotification = pgTable(
  "broadcast_notification",
  {
    id: text("id").primaryKey().$defaultFn(id),
    kind: text("kind").notNull(),
    entityId: text("entity_id").notNull(),
    titleFr: text("title_fr").notNull(),
    titleAr: text("title_ar").notNull(),
    ctaUrl: text("cta_url").notNull(),
    createdBy: text("created_by").notNull().references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    status: text("status").notNull().default("PENDING"),
    recipientCount: integer("recipient_count"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (table) => [
    check("broadcast_notification_kind_check", sql`${table.kind} in ('NEWS','WEBINAR','COURSE')`),
    check("broadcast_notification_status_check", sql`${table.status} in ('PENDING','SENT','FAILED')`),
  ],
);

// Phase 7: minimal organization-scoped cohort. A cohort belongs to one
// organization (nullable — ANEI-direct courses may run cohort-free) and one
// course. Cohort membership references an enrollment rather than
// duplicating student/course truth: `cohortMembership.enrollmentId` is the
// single source of "who is in this cohort," and the partial UNIQUE below
// guarantees at most one cohort per enrollment. See docs/premium/
// DATA_MODEL.md §4, ROADMAP.md Phase 7.
export const cohort = pgTable(
  "cohort",
  {
    id: text("id").primaryKey().$defaultFn(id),
    courseId: text("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").references(() => organization.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    status: text("status").notNull().default("DRAFT"),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    capacity: integer("capacity"),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("cohort_org_course_idx").on(table.organizationId, table.courseId),
    index("cohort_course_idx").on(table.courseId),
    check("cohort_status_check", sql`${table.status} in ('DRAFT','ACTIVE','CLOSED','ARCHIVED')`),
    check("cohort_capacity_positive", sql`${table.capacity} is null or ${table.capacity} > 0`),
  ],
);

export const cohortMembership = pgTable(
  "cohort_membership",
  {
    id: text("id").primaryKey().$defaultFn(id),
    cohortId: text("cohort_id")
      .notNull()
      .references(() => cohort.id, { onDelete: "cascade" }),
    enrollmentId: text("enrollment_id")
      .notNull()
      .references(() => enrollments.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("cohort_membership_cohort_enrollment_unique").on(table.cohortId, table.enrollmentId),
    // One cohort per enrollment — prevents a single enrollment being
    // double-counted in two cohorts' rosters/capacity.
    uniqueIndex("cohort_membership_enrollment_unique").on(table.enrollmentId),
    index("cohort_membership_cohort_idx").on(table.cohortId),
  ],
);

export const resources = pgTable(
  "resources",
  {
    id: text("id").primaryKey().$defaultFn(id),
    slug: text("slug").notNull(),
    titleFr: text("title_fr").notNull(),
    titleAr: text("title_ar").notNull(),
    descriptionFr: text("description_fr").notNull(),
    descriptionAr: text("description_ar").notNull(),
    audienceFr: text("audience_fr").notNull(),
    audienceAr: text("audience_ar").notNull(),
    type: text("type").notNull(),
    level: text("level").notNull().default("beginner"),
    priceMillimes: integer("price_millimes").notNull(),
    coverImage: text("cover_image"),
    downloadUrl: text("download_url"),
    published: boolean("published").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("resources_slug_unique").on(table.slug),
    index("resources_published_created_idx").on(table.published, table.createdAt),
    index("resources_published_type_idx").on(table.published, table.type),
    check("resources_price_nonnegative", sql`${table.priceMillimes} >= 0`),
    check("resources_level_check", sql`${table.level} in ('beginner','intermediate','advanced')`),
  ],
);

export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    itemType: text("item_type").notNull(),
    itemId: text("item_id").notNull(),
    itemLabel: text("item_label").notNull(),
    amountMillimes: integer("amount_millimes").notNull(),
    currency: text("currency").notNull().default("TND"),
    status: text("status").notNull().default("pending"),
    provider: text("provider").notNull().default("mock"),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("orders_user_idempotency_unique").on(table.userId, table.idempotencyKey),
    index("orders_user_idx").on(table.userId),
    index("orders_status_idx").on(table.status),
    index("orders_status_created_idx").on(table.status, table.createdAt),
    index("orders_user_created_idx").on(table.userId, table.createdAt),
    check("orders_amount_nonnegative", sql`${table.amountMillimes} >= 0`),
    check("orders_currency_check", sql`${table.currency} in ('TND')`),
    check("orders_status_check", sql`${table.status} in ('pending','paid','failed','expired','cancelled','partially_refunded','refunded')`),
    check("orders_provider_check", sql`${table.provider} in ('mock','flouci','clictopay','free')`),
    check("orders_item_type_check", sql`${table.itemType} in ('course','resource','booking')`),
  ],
);

export const payments = pgTable(
  "payments",
  {
    id: text("id").primaryKey().$defaultFn(id),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    externalPaymentId: text("external_payment_id"),
    status: text("status").notNull().default("pending"),
    amountMillimes: integer("amount_millimes").notNull(),
    refundedMillimes: integer("refunded_millimes").notNull().default(0),
    checkoutUrl: text("checkout_url"),
    raw: jsonb("raw").$type<Record<string, unknown>>(),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("payments_order_idx").on(table.orderId),
    index("payments_status_created_idx").on(table.status, table.createdAt),
    uniqueIndex("payments_provider_external_unique").on(table.provider, table.externalPaymentId),
    check("payments_amount_nonnegative", sql`${table.amountMillimes} >= 0`),
    check("payments_refunded_range", sql`${table.refundedMillimes} >= 0 and ${table.refundedMillimes} <= ${table.amountMillimes}`),
    check("payments_status_check", sql`${table.status} in ('pending','paid','failed','expired','cancelled','partially_refunded','refunded')`),
    check("payments_provider_check", sql`${table.provider} in ('mock','flouci','clictopay')`),
  ],
);

export const paymentRefunds = pgTable(
  "payment_refunds",
  {
    id: text("id").primaryKey().$defaultFn(id),
    paymentId: text("payment_id")
      .notNull()
      .references(() => payments.id, { onDelete: "cascade" }),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
    provider: text("provider").notNull(),
    externalRefundId: text("external_refund_id"),
    amountMillimes: integer("amount_millimes").notNull(),
    reason: text("reason").notNull(),
    status: text("status").notNull().default("pending"),
    idempotencyKey: text("idempotency_key"),
    raw: jsonb("raw").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("payment_refunds_payment_idx").on(table.paymentId),
    index("payment_refunds_order_idx").on(table.orderId),
    uniqueIndex("payment_refunds_idempotency_key_unique")
      .on(table.idempotencyKey)
      .where(sql`${table.idempotencyKey} is not null`),
    check("payment_refunds_amount_positive", sql`${table.amountMillimes} > 0`),
    check("payment_refunds_provider_check", sql`${table.provider} in ('mock','clictopay')`),
    check("payment_refunds_status_check", sql`${table.status} in ('pending','succeeded','failed')`),
  ],
);

export const purchases = pgTable(
  "purchases",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    resourceId: text("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("purchases_order_unique").on(table.orderId),
    uniqueIndex("purchases_user_resource_unique").on(table.userId, table.resourceId),
    index("purchases_user_idx").on(table.userId),
  ],
);

export const webinars = pgTable(
  "webinars",
  {
    id: text("id").primaryKey().$defaultFn(id),
    slug: text("slug").notNull(),
    titleFr: text("title_fr").notNull(),
    titleAr: text("title_ar").notNull(),
    descriptionFr: text("description_fr").notNull(),
    descriptionAr: text("description_ar").notNull(),
    trainerName: text("trainer_name").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    durationMinutes: integer("duration_minutes").notNull().default(60),
    meetingProvider: text("meeting_provider").notNull().default("google_meet"),
    location: text("location"),
    meetingUrl: text("meeting_url"),
    meetingId: text("meeting_id"),
    meetingPasscode: text("meeting_passcode"),
    targetAudience: text("target_audience").default("ALL"),
    maxParticipants: integer("max_participants").default(250),
    formFields: jsonb("form_fields").$type<WebinarFormField[]>().default([]),
    requireApproval: boolean("require_approval").notNull().default(true),
    replayUrl: text("replay_url"),
    published: boolean("published").notNull().default(true),
    category: text("category").notNull().default("EDUCATION_INCLUSIVE"),
    courseId: text("course_id").references(() => courses.id, { onDelete: "set null" }),
  },
  (table) => [
    uniqueIndex("webinars_slug_unique").on(table.slug),
    index("webinars_published_starts_idx").on(table.published, table.startsAt),
    index("webinars_category_idx").on(table.category),
    index("webinars_course_idx").on(table.courseId),
    check("webinars_duration_positive", sql`${table.durationMinutes} > 0`),
  ],
);

export const webinarRegistrations = pgTable(
  "webinar_registrations",
  {
    id: text("id").primaryKey().$defaultFn(id),
    webinarId: text("webinar_id")
      .notNull()
      .references(() => webinars.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .references(() => user.id, { onDelete: "cascade" }),
    guestName: text("guest_name"),
    guestEmail: text("guest_email"),
    guestPhone: text("guest_phone"),
    answers: jsonb("answers").$type<Record<string, string>>().default({}),
    status: text("status").notNull().default("PENDING_APPROVAL"),
    joinToken: text("join_token"),
    accessCode: text("access_code"),
    accessCodeVersion: integer("access_code_version").notNull().default(2),
    joinedAt: timestamp("joined_at", { withTimezone: true }),
    registeredAt: timestamp("registered_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("webinar_registration_unique").on(table.webinarId, table.userId),
    uniqueIndex("webinar_registration_join_token_unique").on(table.joinToken),
    uniqueIndex("webinar_registration_access_code_unique").on(table.accessCode),
    uniqueIndex("webinar_registration_guest_unique").on(table.webinarId, table.guestEmail),
    check(
      "webinar_registrations_status_check",
      sql`${table.status} in ('REGISTERED', 'PENDING_APPROVAL', 'ACCEPTED', 'REJECTED', 'ATTENDED', 'CANCELLED')`,
    ),
  ],
);

export const avsProfiles = pgTable(
  "avs_profiles",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    displayName: text("display_name").notNull(),
    slug: text("slug"),
    cityFr: text("city_fr").notNull(),
    cityAr: text("city_ar").notNull(),
    governorateFr: text("governorate_fr").notNull().default("Tunis"),
    governorateAr: text("governorate_ar").notNull().default("تونس"),
    specialtyFr: text("specialty_fr").notNull(),
    specialtyAr: text("specialty_ar").notNull(),
    interventionDomains: text("intervention_domains").array(),
    pedagogicalMethods: text("pedagogical_methods").array(),
    schoolsCoveredFr: text("schools_covered_fr").notNull().default(""),
    schoolsCoveredAr: text("schools_covered_ar").notNull().default(""),
    hourlyRateMillimes: integer("hourly_rate_millimes").notNull().default(25000),
    experienceYears: integer("experience_years").notNull().default(3),
    availabilityFr: text("availability_fr").notNull(),
    availabilityAr: text("availability_ar").notNull(),
    phone: text("phone"),
    email: text("email"),
    addressFr: text("address_fr").notNull().default(""),
    addressAr: text("address_ar").notNull().default(""),
    rating: integer("rating").notNull().default(49),
    reviewCount: integer("review_count").notNull().default(12),
    bioFr: text("bio_fr").notNull().default(""),
    bioAr: text("bio_ar").notNull().default(""),
    certified: boolean("certified").notNull().default(false),
    visible: boolean("visible").notNull().default(true),
    image: text("image"),
    directoryType: text("directory_type").notNull().default("AVS"),
    category: text("category"),
    contactPhone: text("contact_phone"),
    showPhonePublicly: boolean("show_phone_publicly").notNull().default(true),
    whatsappPhone: text("whatsapp_phone"),
    workplaceName: text("workplace_name"),
    workplaceAddress: text("workplace_address"),
    licenseOrOrderNumber: text("license_or_order_number"),
    universityDegree: text("university_degree"),
    consultationDurationMinutes: integer("consultation_duration_minutes").notNull().default(45),
    inPersonPriceMillimes: integer("in_person_price_millimes").notNull().default(40000),
    onlineVisioPriceMillimes: integer("online_visio_price_millimes").notNull().default(35000),
    availabilityRegime: text("availability_regime").notNull().default("FULL_TIME"),
    availabilityStatusLabel: text("availability_status_label").notNull().default("IMMEDIATE_FULL_TIME"),
    acceptedModalities: text("accepted_modalities").notNull().default("BOTH"),
    availableLocationsText: text("available_locations_text").notNull().default(""),
    /** @deprecated Replaced by practitioner_availability_rule / practitioner_availability_exception. Kept synced for legacy readers. */
    weeklySchedule: jsonb("weekly_schedule").$type<Record<string, { enabled: boolean; slots: string[] }>>().notNull().default({
      "0": { enabled: false, slots: ["09:00", "10:30", "14:00", "15:30"] },
      "1": { enabled: true, slots: ["09:00", "10:30", "14:00", "15:30", "17:00"] },
      "2": { enabled: true, slots: ["09:00", "10:30", "14:00", "15:30", "17:00"] },
      "3": { enabled: true, slots: ["09:00", "10:30", "14:00", "15:30", "17:00"] },
      "4": { enabled: true, slots: ["09:00", "10:30", "14:00", "15:30", "17:00"] },
      "5": { enabled: true, slots: ["09:00", "10:30", "14:00", "15:30", "17:00"] },
      "6": { enabled: true, slots: ["09:00", "10:30", "12:00"] },
    }),
    categoryDetails: jsonb("category_details").notNull().default({}),
    uniqueIdentifier: text("unique_identifier"),
    educationLevel: text("education_level"),
    qualification: text("qualification"),
    subSpecialties: text("sub_specialties").array(),
    languages: text("languages").array().$defaultFn(() => ["fr", "ar"]),
    practiceStructure: text("practice_structure"),
    personaMembershipId: text("persona_membership_id").references((): AnyPgColumn => personaMembership.id, { onDelete: "set null" }),
    specialtiesJson: jsonb("specialties_json").$type<string[]>().default([]),
    methodsJson: jsonb("methods_json").$type<string[]>().default([]),
    coveredSchoolsOrZones: text("covered_schools_or_zones").default(""),
    verificationStatus: text("verification_status").notNull().default("PENDING_TRAINING"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    verifiedByAdminId: text("verified_by_admin_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("avs_city_idx").on(table.cityFr),
    index("avs_governorate_idx").on(table.governorateFr),
    uniqueIndex("avs_slug_unique").on(table.slug),
    uniqueIndex("avs_unique_identifier_unique").on(table.uniqueIdentifier),
    uniqueIndex("avs_profiles_persona_membership_unique").on(table.personaMembershipId).where(sql`${table.personaMembershipId} is not null`),
    index("avs_profiles_user_directory_idx").on(table.userId, table.directoryType),
    index("avs_certified_idx").on(table.certified),
    index("avs_visible_certified_idx").on(table.visible, table.certified),
    index("avs_directory_type_idx").on(table.directoryType),
    index("avs_category_idx").on(table.category),
    index("avs_verification_status_idx").on(table.verificationStatus),
    check("avs_directory_type_check", sql`${table.directoryType} in ('AVS', 'SPECIALIST')`),
    check(
      "avs_verification_status_check",
      sql`${table.verificationStatus} in ('PENDING_TRAINING', 'CERTIFIED_ACTIVE', 'SUSPENDED')`
    ),
  ],
);

/** Canonical practitioner profile table alias (backed by `avs_profiles`). */
export const practitionerProfiles = avsProfiles;

export const practitionerAvailabilityRule = pgTable(
  "practitioner_availability_rule",
  {
    id: text("id").primaryKey().$defaultFn(id),
    practitionerProfileId: text("practitioner_profile_id")
      .notNull()
      .references(() => avsProfiles.id, { onDelete: "cascade" }),
    weekday: integer("weekday").notNull(),
    startMinute: integer("start_minute").notNull(),
    endMinute: integer("end_minute").notNull(),
    slotMinutes: integer("slot_minutes").notNull().default(45),
    modality: text("modality").notNull().default("IN_PERSON"),
    timezone: text("timezone").notNull().default("Africa/Tunis"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("practitioner_avail_rule_profile_idx").on(table.practitionerProfileId, table.active, table.weekday),
    uniqueIndex("practitioner_avail_rule_unique")
      .on(table.practitionerProfileId, table.weekday, table.modality, table.startMinute, table.endMinute)
      .where(sql`${table.active} = true`),
    check("practitioner_avail_rule_weekday_check", sql`${table.weekday} between 0 and 6`),
    check(
      "practitioner_avail_rule_minutes_check",
      sql`${table.startMinute} >= 0 and ${table.endMinute} <= 1440 and ${table.endMinute} > ${table.startMinute}`,
    ),
    check("practitioner_avail_rule_slot_minutes_check", sql`${table.slotMinutes} between 15 and 240`),
    check(
      "practitioner_avail_rule_modality_check",
      sql`${table.modality} in ('ONLINE', 'IN_PERSON', 'HOME', 'SCHOOL')`,
    ),
    check("practitioner_avail_rule_timezone_check", sql`${table.timezone} = 'Africa/Tunis'`),
  ],
);

export const practitionerAvailabilityException = pgTable(
  "practitioner_availability_exception",
  {
    id: text("id").primaryKey().$defaultFn(id),
    practitionerProfileId: text("practitioner_profile_id")
      .notNull()
      .references(() => avsProfiles.id, { onDelete: "cascade" }),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    allDay: boolean("all_day").notNull().default(true),
    startMinute: integer("start_minute"),
    endMinute: integer("end_minute"),
    reason: text("reason").notNull().default("UNAVAILABLE"),
    modality: text("modality"),
    labelFr: text("label_fr"),
    labelAr: text("label_ar"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("practitioner_avail_exc_profile_dates_idx").on(table.practitionerProfileId, table.startDate, table.endDate),
    check("practitioner_avail_exc_dates_check", sql`${table.endDate} >= ${table.startDate}`),
    check("practitioner_avail_exc_reason_check", sql`${table.reason} in ('HOLIDAY', 'UNAVAILABLE', 'EXTRA')`),
    check(
      "practitioner_avail_exc_modality_check",
      sql`${table.modality} is null or ${table.modality} in ('ONLINE', 'IN_PERSON', 'HOME', 'SCHOOL')`,
    ),
    check(
      "practitioner_avail_exc_minutes_check",
      sql`(${table.allDay} = true and ${table.startMinute} is null and ${table.endMinute} is null) or (${table.allDay} = false and ${table.startMinute} is not null and ${table.endMinute} is not null and ${table.startMinute} >= 0 and ${table.endMinute} <= 1440 and ${table.endMinute} > ${table.startMinute})`,
    ),
  ],
);


export const avsCertificationsLog = pgTable(
  "avs_certifications_log",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    avsProfileId: text("avs_profile_id")
      .notNull()
      .references(() => avsProfiles.id, { onDelete: "cascade" }),
    courseId: text("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    scorePercent: integer("score_percent").notNull(),
    certificateHash: text("certificate_hash").notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("avs_cert_hash_unique").on(table.certificateHash),
    index("avs_cert_user_idx").on(table.userId),
    index("avs_cert_profile_idx").on(table.avsProfileId),
    index("avs_cert_course_idx").on(table.courseId),
  ],
);

export const avsBookingRequests = pgTable(
  "avs_booking_requests",
  {
    id: text("id").primaryKey().$defaultFn(id),
    avsProfileId: text("avs_profile_id")
      .notNull()
      .references(() => avsProfiles.id, { onDelete: "cascade" }),
    parentUserId: text("parent_user_id").references(() => user.id, { onDelete: "set null" }),
    parentName: text("parent_name").notNull(),
    parentEmail: text("parent_email").notNull(),
    parentPhone: text("parent_phone").notNull(),
    parentLocation: text("parent_location"),
    childName: text("child_name").notNull(),
    childAge: integer("child_age"),
    schoolName: text("school_name"),
    needDescription: text("need_description").notNull(),
    interventionDomain: text("intervention_domain"),
    requestedDate: date("requested_date").notNull(),
    requestedTimeSlot: text("requested_time_slot").notNull(),
    meetingType: text("meeting_type").notNull().default("IN_PERSON"),
    status: text("status").notNull().default("AWAITING_PRACTITIONER_CONFIRMATION"),
    notes: text("notes"),
    amountMillimes: integer("amount_millimes").notNull().default(35000),
    platformFeeMillimes: integer("platform_fee_millimes").notNull().default(3500),
    avsPayoutMillimes: integer("avs_payout_millimes").notNull().default(31500),
    paymentMode: text("payment_mode").notNull().default("PLATFORM_ESCROW"),
    platformCommissionPercent: integer("platform_commission_percent").notNull().default(0),
    netPractitionerPayoutMillimes: integer("net_practitioner_payout_millimes").notNull().default(0),
    liveSessionId: text("live_session_id"),
    practitionerNotes: text("practitioner_notes"),
    escrowStatus: text("escrow_status").notNull().default("HELD_IN_ESCROW"),
    paymentStatus: text("payment_status").notNull().default("HELD_IN_ESCROW"),
    paymentMethod: text("payment_method").notNull().default("ESCROW_GATEWAY"),
    paymentReference: text("payment_reference"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    escrowReleasedAt: timestamp("escrow_released_at", { withTimezone: true }),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }),
    cancellationReason: text("cancellation_reason"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledByUserId: text("cancelled_by_user_id").references(() => user.id, { onDelete: "set null" }),
    cancelledByRole: text("cancelled_by_role"),
    refundAmountMillimes: integer("refund_amount_millimes"),
    practitionerKeptMillimes: integer("practitioner_kept_millimes"),
    platformKeptMillimes: integer("platform_kept_millimes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("avs_booking_slot_unique")
      .on(table.avsProfileId, table.requestedDate, table.requestedTimeSlot)
      .where(sql`${table.status} in ('AWAITING_PAYMENT', 'AWAITING_PRACTITIONER_CONFIRMATION', 'PENDING', 'CONFIRMED')`),
    index("avs_booking_profile_idx").on(table.avsProfileId),
    index("avs_booking_parent_idx").on(table.parentUserId),
    index("avs_booking_status_idx").on(table.status),
    index("avs_booking_date_idx").on(table.requestedDate),
    index("avs_booking_live_session_idx").on(table.liveSessionId),
    index("avs_booking_payment_mode_idx").on(table.paymentMode),
    index("avs_booking_hold_expires_idx")
      .on(table.holdExpiresAt)
      .where(sql`${table.status} = 'AWAITING_PAYMENT'`),
    index("avs_booking_prac_cancel_idx").on(table.avsProfileId, table.cancelledByRole, table.cancelledAt),
    check(
      "avs_booking_status_check",
      sql`${table.status} in ('AWAITING_PAYMENT', 'AWAITING_PRACTITIONER_CONFIRMATION', 'PENDING', 'CONFIRMED', 'DECLINED', 'COMPLETED', 'CANCELLED')`,
    ),
    check(
      "avs_booking_payment_hold_check",
      sql`${table.status} <> 'AWAITING_PAYMENT' or ${table.holdExpiresAt} is not null`,
    ),
    check(
      "avs_booking_type_check",
      sql`${table.meetingType} in ('IN_PERSON', 'ONLINE', 'HOME', 'ONLINE_VISIO')`,
    ),
    check(
      "avs_booking_payment_mode_check",
      sql`${table.paymentMode} in ('PAY_ON_SITE', 'PLATFORM_ESCROW')`,
    ),
    check(
      "avs_booking_escrow_status_check",
      sql`${table.escrowStatus} in ('NOT_APPLICABLE', 'HELD_IN_ESCROW', 'RELEASED_TO_PRACTITIONER', 'REFUNDED')`,
    ),
    check(
      "avs_booking_cancelled_by_role_check",
      sql`${table.cancelledByRole} is null or ${table.cancelledByRole} in ('FAMILY', 'PRACTITIONER', 'SYSTEM')`,
    ),
    check(
      "avs_booking_cancellation_amounts_nonneg_check",
      sql`(${table.refundAmountMillimes} is null or ${table.refundAmountMillimes} >= 0) and (${table.practitionerKeptMillimes} is null or ${table.practitionerKeptMillimes} >= 0) and (${table.platformKeptMillimes} is null or ${table.platformKeptMillimes} >= 0)`,
    ),
    check(
      "avs_booking_cancellation_amounts_sum_check",
      sql`(${table.refundAmountMillimes} is null and ${table.practitionerKeptMillimes} is null and ${table.platformKeptMillimes} is null) or (${table.refundAmountMillimes} is not null and ${table.practitionerKeptMillimes} is not null and ${table.platformKeptMillimes} is not null and ${table.refundAmountMillimes} + ${table.practitionerKeptMillimes} + ${table.platformKeptMillimes} = ${table.amountMillimes})`,
    ),
    check(
      "avs_booking_cancellation_reason_check",
      sql`${table.cancellationReason} is null or ${table.cancellationReason} in ('PAYMENT_TIMEOUT', 'FAMILY_FREE', 'FAMILY_LATE', 'FAMILY_UNCONFIRMED', 'PRACTITIONER', 'NO_SHOW')`,
    ),
  ],
);

export const practitionerPromotions = pgTable(
  "practitioner_promotions",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    targetDirectoryType: text("target_directory_type").notNull(),
    targetCategory: text("target_category").notNull(),
    professionalPostStatus: text("professional_post_status").notNull().default("CANDIDATE_UNDER_REVIEW"),
    interviewStatus: text("interview_status").notNull().default("NOT_SCHEDULED"),
    interviewNotes: text("interview_notes"),
    interviewScore: integer("interview_score"),
    interviewScheduledAt: timestamp("interview_scheduled_at", { withTimezone: true }),
    interviewVideoUrl: text("interview_video_url"),
    qualifyingCourseIds: jsonb("qualifying_course_ids").$type<string[]>().notNull().default([]),
    promotedByAdminId: text("promoted_by_admin_id").references(() => user.id, { onDelete: "set null" }),
    promotedAt: timestamp("promoted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("practitioner_promotions_user_idx").on(table.userId),
    index("practitioner_promotions_status_idx").on(table.professionalPostStatus),
    index("practitioner_promotions_type_idx").on(table.targetDirectoryType),
    check("practitioner_promotions_type_check", sql`${table.targetDirectoryType} in ('AVS', 'SPECIALIST')`),
    check(
      "practitioner_promotions_post_status_check",
      sql`${table.professionalPostStatus} in ('LEARNER_ONLY', 'CANDIDATE_UNDER_REVIEW', 'APPROVED_AVS', 'APPROVED_SPECIALIST')`,
    ),
    check(
      "practitioner_promotions_interview_status_check",
      sql`${table.interviewStatus} in ('NOT_SCHEDULED', 'SCHEDULED', 'PASSED', 'FAILED')`,
    ),
  ],
);

// Persona membership: a user's product-facing role(s) (TEACHER/AVS/PARENT/
// SPECIALIST/ORGANIZATION/STUDENT), separate from the Better Auth security
// role (`user.role`). Multiple personas per user are supported; exactly one
// is primary (drives default portal routing). `user.profileType` remains the
// legacy single-value source (kept for backward compatibility) and is
// backfilled 1:1 into this table; this table is authoritative going forward.
export const personaMembership = pgTable(
  "persona_membership",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    persona: text("persona").notNull(),
    status: text("status").notNull().default("ACTIVE"),
    isPrimary: boolean("is_primary").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("persona_membership_user_persona_unique").on(table.userId, table.persona),
    uniqueIndex("persona_membership_user_primary_unique")
      .on(table.userId)
      .where(sql`${table.isPrimary} = true`),
    index("persona_membership_user_idx").on(table.userId),
    index("persona_membership_persona_idx").on(table.persona),
    index("persona_membership_status_idx").on(table.status),
    check(
      "persona_membership_persona_check",
      sql`${table.persona} in ('TEACHER','AVS','PARENT','SPECIALIST','ORGANIZATION','STUDENT')`,
    ),
    check(
      "persona_membership_status_check",
      sql`${table.status} in ('PENDING_REVIEW','ACTIVE','SUSPENDED','REJECTED')`,
    ),
  ],
);

// Phase 2: multi-tenant organizations. Kept minimal — no billing/branding/
// subscription fields, per docs/premium/ROADMAP.md Phase 2 scope.
export const organization = pgTable(
  "organization",
  {
    id: text("id").primaryKey().$defaultFn(id),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    status: text("status").notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("organization_slug_unique").on(table.slug),
    check("organization_status_check", sql`${table.status} in ('ACTIVE','SUSPENDED')`),
  ],
);

// Organization membership: a user's role within an organization
// (OWNER/MANAGER/STAFF/VIEWER), distinct from both the platform security
// role (`user.role`) and product-facing personas. Authorization is always
// DB-authoritative — never trust a client-supplied role. A partial unique
// index (below) prevents duplicate *active* memberships for the same
// user/organization pair while still allowing a REVOKED row to be
// superseded by a new ACTIVE one.
export const organizationMembership = pgTable(
  "organization_membership",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    status: text("status").notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("organization_membership_active_unique")
      .on(table.organizationId, table.userId)
      .where(sql`${table.status} = 'ACTIVE'`),
    index("organization_membership_org_idx").on(table.organizationId),
    index("organization_membership_user_idx").on(table.userId),
    check("organization_membership_role_check", sql`${table.role} in ('OWNER','MANAGER','STAFF','VIEWER')`),
    check("organization_membership_status_check", sql`${table.status} in ('ACTIVE','REVOKED')`),
  ],
);

// Parent <-> student relationship. Admin-managed only in Phase 2 (no
// self-invitation/OTP/WhatsApp flow yet) — see docs/premium/SECURITY_MODEL.md
// §2: a subject can never create their own relationship row. A PARENT
// persona alone grants no data access; only an ACTIVE row here does.
// parentUserId/studentUserId use ON DELETE restrict (not cascade), matching
// createdBy: this row is relationship history, never destructively removed
// as a side effect of deleting either party's account.
export const parentStudentLink = pgTable(
  "parent_student_link",
  {
    id: text("id").primaryKey().$defaultFn(id),
    parentUserId: text("parent_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    studentUserId: text("student_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    relationshipType: text("relationship_type").notNull(),
    status: text("status").notNull().default("PENDING"),
    linkOrigin: text("link_origin"),
    verificationStatus: text("verification_status").notNull().default("PENDING_APPROVAL"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    verifiedByUserId: text("verified_by_user_id").references(() => user.id, { onDelete: "set null" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedByUserId: text("revoked_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("parent_student_link_unique").on(table.parentUserId, table.studentUserId),
    index("parent_student_link_parent_idx").on(table.parentUserId),
    index("parent_student_link_student_idx").on(table.studentUserId),
    index("parent_student_link_verification_idx").on(table.verificationStatus, table.status),
    check("parent_student_link_self_check", sql`${table.parentUserId} != ${table.studentUserId}`),
    check(
      "parent_student_link_relationship_type_check",
      sql`${table.relationshipType} in ('MOTHER','FATHER','GUARDIAN','OTHER')`,
    ),
    check("parent_student_link_status_check", sql`${table.status} in ('PENDING','ACTIVE','REVOKED')`),
    check(
      "parent_student_link_origin_check",
      sql`${table.linkOrigin} is null or ${table.linkOrigin} in ('NEW_CHILD','ADMIN','EXISTING_ACCOUNT','LEGACY_BACKFILL')`,
    ),
    check(
      "parent_student_link_verification_status_check",
      sql`${table.verificationStatus} in ('VERIFIED_NEW_CHILD','VERIFIED_BY_STUDENT','VERIFIED_BY_ADMIN','PENDING_APPROVAL','PENDING_ADMIN_REVIEW','EXPIRED','DECLINED','CANCELLED','LEGACY_UNREVIEWED','REVOKED')`,
    ),
    check(
      "parent_student_link_active_verification_check",
      sql`${table.status} != 'ACTIVE' or ${table.verificationStatus} in ('VERIFIED_NEW_CHILD','VERIFIED_BY_STUDENT','VERIFIED_BY_ADMIN','LEGACY_UNREVIEWED')`,
    ),
    check(
      "parent_student_link_verified_timestamp_check",
      sql`${table.verificationStatus} not in ('VERIFIED_NEW_CHILD','VERIFIED_BY_STUDENT','VERIFIED_BY_ADMIN') or ${table.verifiedAt} is not null`,
    ),
  ],
);

export const parentLinkInvitation = pgTable(
  "parent_link_invitation",
  {
    id: text("id").primaryKey().$defaultFn(id),
    parentStudentLinkId: text("parent_student_link_id")
      .references(() => parentStudentLink.id, { onDelete: "cascade" }),
    parentUserId: text("parent_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    studentUserId: text("student_user_id")
      .references(() => user.id, { onDelete: "restrict" }),
    intendedApproverUserId: text("intended_approver_user_id")
      .references(() => user.id, { onDelete: "restrict" }),
    targetEmailHash: text("target_email_hash"),
    relationshipType: text("relationship_type").notNull(),
    maskedTarget: text("masked_target").notNull(),
    tokenHash: text("token_hash").notNull(),
    status: text("status").notNull().default("PENDING"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    respondedByUserId: text("responded_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("parent_link_invitation_token_hash_unique").on(table.tokenHash),
    uniqueIndex("parent_link_invitation_pending_unique")
      .on(table.parentStudentLinkId)
      .where(sql`${table.status} = 'PENDING'`),
    uniqueIndex("parent_link_invitation_parent_target_pending_unique")
      .on(table.parentUserId, table.targetEmailHash)
      .where(sql`${table.status} = 'PENDING' and ${table.targetEmailHash} is not null`),
    index("parent_link_invitation_parent_idx").on(table.parentUserId, table.status, table.createdAt),
    index("parent_link_invitation_approver_idx").on(table.intendedApproverUserId, table.status, table.expiresAt),
    check(
      "parent_link_invitation_self_check",
      sql`${table.studentUserId} is null or ${table.parentUserId} != ${table.studentUserId}`,
    ),
    check(
      "parent_link_invitation_approver_check",
      sql`${table.intendedApproverUserId} is null or ${table.parentUserId} != ${table.intendedApproverUserId}`,
    ),
    check(
      "parent_link_invitation_target_consistency_check",
      sql`(${table.parentStudentLinkId} is null and ${table.studentUserId} is null and ${table.intendedApproverUserId} is null) or (${table.parentStudentLinkId} is not null and ${table.studentUserId} is not null and ${table.intendedApproverUserId} is not null)`,
    ),
    check(
      "parent_link_invitation_relationship_type_check",
      sql`${table.relationshipType} in ('MOTHER','FATHER','GUARDIAN','OTHER')`,
    ),
    check(
      "parent_link_invitation_status_check",
      sql`${table.status} in ('PENDING','ACCEPTED','DECLINED','CANCELLED','EXPIRED')`,
    ),
  ],
);

// AVS <-> student assignment. Deliberately a separate table from
// `avsProfiles` (the existing public directory/profile model) — see
// docs/premium/ROADMAP.md Phase 2 §E. Supports assignment history: a
// student can have multiple historical (ENDED) assignments, but the
// partial unique index below allows at most one ACTIVE assignment per
// avs/student pair at a time. An AVS persona alone grants no data access;
// only an ACTIVE row here does. avsUserId/studentUserId use ON DELETE
// restrict, matching createdBy, so history is never destructively removed
// as a side effect of deleting either party's account.
export const avsStudentAssignment = pgTable(
  "avs_student_assignment",
  {
    id: text("id").primaryKey().$defaultFn(id),
    avsUserId: text("avs_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    studentUserId: text("student_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("ACTIVE"),
    requiresVerifiedParent: boolean("requires_verified_parent").notNull().default(true),
    startDate: timestamp("start_date", { withTimezone: true }).notNull().$defaultFn(now),
    endDate: timestamp("end_date", { withTimezone: true }),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("avs_student_assignment_active_unique")
      .on(table.avsUserId, table.studentUserId)
      .where(sql`${table.status} = 'ACTIVE'`),
    index("avs_student_assignment_avs_idx").on(table.avsUserId, table.status),
    index("avs_student_assignment_student_idx").on(table.studentUserId),
    check("avs_student_assignment_self_check", sql`${table.avsUserId} != ${table.studentUserId}`),
    check("avs_student_assignment_status_check", sql`${table.status} in ('ACTIVE','ENDED')`),
  ],
);

// Specialist <-> student assignment. Same shape/semantics as
// avsStudentAssignment (kept as a separate table since AVS and SPECIALIST
// are distinct personas with independent assignment histories).
export const specialistStudentAssignment = pgTable(
  "specialist_student_assignment",
  {
    id: text("id").primaryKey().$defaultFn(id),
    specialistUserId: text("specialist_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    studentUserId: text("student_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("ACTIVE"),
    startDate: timestamp("start_date", { withTimezone: true }).notNull().$defaultFn(now),
    endDate: timestamp("end_date", { withTimezone: true }),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    requestedByUserId: text("requested_by_user_id").references(() => user.id, { onDelete: "restrict" }),
    requestMessage: text("request_message"),
    declineReason: text("decline_reason"),
    consentAcceptedAt: timestamp("consent_accepted_at", { withTimezone: true }),
    consentVersion: text("consent_version"),
    requiresVerifiedParent: boolean("requires_verified_parent").notNull().default(true),
    endedByUserId: text("ended_by_user_id").references(() => user.id, { onDelete: "set null" }),
    endReason: text("end_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("specialist_student_assignment_active_unique")
      .on(table.specialistUserId, table.studentUserId)
      .where(sql`${table.status} in ('PENDING', 'ACTIVE')`),
    index("specialist_student_assignment_specialist_idx").on(table.specialistUserId, table.status),
    index("specialist_student_assignment_student_idx").on(table.studentUserId),
    index("specialist_student_assignment_requested_by_idx").on(table.requestedByUserId),
    check("specialist_student_assignment_self_check", sql`${table.specialistUserId} != ${table.studentUserId}`),
    check("specialist_student_assignment_status_check", sql`${table.status} in ('PENDING','ACTIVE','DECLINED','ENDED','CANCELLED')`),
  ],
);

// Care conversation: 1:1 conversation anchored to an ACTIVE care relationship (specialistStudentAssignment).
// Status transitions to READ_ONLY when the care relationship is ENDED.
export const careConversation = pgTable(
  "care_conversation",
  {
    id: text("id").primaryKey().$defaultFn(id),
    specialistUserId: text("specialist_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    studentUserId: text("student_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    careRelationshipId: text("care_relationship_id")
      .notNull()
      .references(() => specialistStudentAssignment.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("OPEN"),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("care_conversation_relationship_unique").on(table.careRelationshipId),
    index("care_conversation_student_idx").on(table.studentUserId),
    index("care_conversation_specialist_idx").on(table.specialistUserId, table.status),
    check("care_conversation_status_check", sql`${table.status} in ('OPEN', 'READ_ONLY')`),
  ],
);

// Participants in a care conversation: the specialist and the student's active linked parents.
export const careConversationParticipant = pgTable(
  "care_conversation_participant",
  {
    id: text("id").primaryKey().$defaultFn(id),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => careConversation.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }),
    mutedAt: timestamp("muted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("care_conversation_participant_unique").on(table.conversationId, table.userId),
    index("care_conversation_participant_user_idx").on(table.userId),
    check("care_conversation_participant_role_check", sql`${table.role} in ('SPECIALIST', 'PARENT')`),
  ],
);

// Individual message within a careConversation.
// Stored as plain text (max 4,000 chars), with check constraints on status and length.
export const careMessage = pgTable(
  "care_message",
  {
    id: text("id").primaryKey().$defaultFn(id),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => careConversation.id, { onDelete: "cascade" }),
    senderUserId: text("sender_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    content: text("content").notNull(),
    status: text("status").notNull().default("SENT"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("care_message_conversation_created_idx").on(table.conversationId, table.createdAt),
    index("care_message_sender_idx").on(table.senderUserId),
    check("care_message_status_check", sql`${table.status} in ('SENT', 'DELIVERED', 'READ')`),
    check(
      "care_message_content_length_check",
      sql`char_length(${table.content}) >= 1 and char_length(${table.content}) <= 4000`,
    ),
  ],
);

// Specialist session note for a child.
// Supports PRIVATE (specialist only) or SHARED (parent can read).
// Shared notes are immutable after 24 hours; subsequent modifications are made as addendums.
export const specialistSessionNote = pgTable(
  "specialist_session_note",
  {
    id: text("id").primaryKey().$defaultFn(id),
    assignmentId: text("assignment_id")
      .notNull()
      .references(() => specialistStudentAssignment.id, { onDelete: "cascade" }),
    specialistUserId: text("specialist_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    studentId: text("student_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    content: text("content").notNull(),
    visibility: text("visibility").notNull().default("PRIVATE"),
    sessionDate: timestamp("session_date", { withTimezone: true }).notNull(),
    isAddendum: boolean("is_addendum").notNull().default(false),
    parentNoteId: text("parent_note_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("specialist_session_note_student_created_idx").on(table.studentId, table.createdAt),
    index("specialist_session_note_assignment_idx").on(table.assignmentId),
    index("specialist_session_note_specialist_idx").on(table.specialistUserId),
    index("specialist_session_note_parent_note_idx").on(table.parentNoteId),
    check("specialist_session_note_visibility_check", sql`${table.visibility} in ('PRIVATE', 'SHARED')`),
    check(
      "specialist_session_note_content_check",
      sql`char_length(${table.content}) >= 1 and char_length(${table.content}) <= 10000`,
    ),
  ],
);

// Care document / report shared around a child.
export const careDocument = pgTable(
  "care_document",
  {
    id: text("id").primaryKey().$defaultFn(id),
    assignmentId: text("assignment_id")
      .notNull()
      .references(() => specialistStudentAssignment.id, { onDelete: "cascade" }),
    studentId: text("student_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    uploadedByUserId: text("uploaded_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    conversationId: text("conversation_id").references(() => careConversation.id, { onDelete: "set null" }),
    messageId: text("message_id").references(() => careMessage.id, { onDelete: "set null" }),
    fileName: text("file_name").notNull(),
    objectKey: text("object_key").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    title: text("title"),
    documentType: text("document_type").notNull().default("SESSION_REPORT"),
    visibility: text("visibility").notNull().default("SHARED"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("care_document_student_created_idx").on(table.studentId, table.createdAt),
    index("care_document_assignment_idx").on(table.assignmentId),
    check("care_document_visibility_check", sql`${table.visibility} in ('PRIVATE', 'SHARED')`),
    check(
      "care_document_type_check",
      sql`${table.documentType} in ('SESSION_REPORT', 'ASSESSMENT', 'RESOURCE', 'CHAT_ATTACHMENT')`,
    ),
    check("care_document_size_check", sql`${table.sizeBytes} > 0 and ${table.sizeBytes} <= 26214400`),
  ],
);

// Audit access log for viewing a child's care file, notes, conversation, or documents.
export const careAccessLog = pgTable(
  "care_access_log",
  {
    id: text("id").primaryKey().$defaultFn(id),
    actorUserId: text("actor_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    studentId: text("student_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    resourceType: text("resource_type").notNull(),
    resourceId: text("resource_id").notNull(),
    action: text("action").notNull().default("READ"),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("care_access_log_student_created_idx").on(table.studentId, table.createdAt),
    index("care_access_log_actor_created_idx").on(table.actorUserId, table.createdAt),
    check(
      "care_access_log_resource_type_check",
      sql`${table.resourceType} in ('CLIENT_FILE', 'SESSION_NOTE', 'CONVERSATION', 'DOCUMENT')`,
    ),
  ],
);

export const careNotificationPreference = pgTable(
  "care_notification_preference",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    emailEnabled: boolean("email_enabled").notNull().default(true),
    whatsappEnabled: boolean("whatsapp_enabled").notNull().default(false),
    inAppEnabled: boolean("in_app_enabled").notNull().default(true),
    notifyOnMessages: boolean("notify_on_messages").notNull().default(true),
    notifyOnNotes: boolean("notify_on_notes").notNull().default(true),
    notifyOnDocuments: boolean("notify_on_documents").notNull().default(true),
    notifyOnRequests: boolean("notify_on_requests").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("care_notification_preference_user_idx").on(table.userId),
  ],
);

// Teacher <-> course assignment. Same shape/semantics as
// avsStudentAssignment/specialistStudentAssignment: admin/org-manager-only,
// history-preserving (ON DELETE restrict), at most one ACTIVE assignment per
// teacher/course pair. A TEACHER persona alone grants no course access; only
// an ACTIVE row here does, and it grants a teaching-view scope limited to
// this one course — never platform course-edit rights and never every
// course. See docs/premium/ROADMAP.md Phase 7 §K/§L.
export const teacherCourseAssignment = pgTable(
  "teacher_course_assignment",
  {
    id: text("id").primaryKey().$defaultFn(id),
    teacherUserId: text("teacher_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    courseId: text("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "restrict" }),
    organizationId: text("organization_id").references(() => organization.id, { onDelete: "set null" }),
    status: text("status").notNull().default("ACTIVE"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("teacher_course_assignment_active_unique")
      .on(table.teacherUserId, table.courseId)
      .where(sql`${table.status} = 'ACTIVE'`),
    index("teacher_course_assignment_teacher_idx").on(table.teacherUserId, table.status),
    index("teacher_course_assignment_course_idx").on(table.courseId),
    check("teacher_course_assignment_status_check", sql`${table.status} in ('ACTIVE','ENDED')`),
  ],
);

// -----------------------------------------------------------------------------
// Persona-specific profile tables (professional personas only). `user_profile`
// stays common identity/contact/location data shared by every persona a user
// holds; these tables hold the data that only makes sense for one persona.
// Each is owned by a `persona_membership` row (not directly by `user_id`) so a
// single account holding both TEACHER and SPECIALIST personas gets two
// independent rows that can never collide or overwrite each other — the FK +
// UNIQUE(persona_membership_id) pair guarantees at most one profile row per
// membership, and the owning service (src/server/services/persona-profiles.ts)
// additionally verifies persona_membership.persona matches the expected
// persona before every write (a bare FK cannot express that constraint).
// ON DELETE cascade mirrors persona_membership's own cascade from `user` -
// deleting the membership (or the user) removes the persona-specific data
// with it, same lifecycle as the membership it belongs to.
export const teacherProfile = pgTable(
  "teacher_profile",
  {
    id: text("id").primaryKey().$defaultFn(id),
    personaMembershipId: text("persona_membership_id")
      .notNull()
      .references(() => personaMembership.id, { onDelete: "cascade" }),
    discipline: text("discipline"),
    qualification: text("qualification"),
    experienceYears: integer("experience_years"),
    levelsTaught: text("levels_taught").array(),
    professionalInstitution: text("professional_institution"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("teacher_profile_membership_unique").on(table.personaMembershipId),
    check(
      "teacher_profile_experience_years_check",
      sql`${table.experienceYears} is null or (${table.experienceYears} >= 0 and ${table.experienceYears} <= 80)`,
    ),
  ],
);

/**
 * @deprecated Consolidated into `avs_profiles` (`practitionerProfiles`).
 * New writes go to `avs_profiles`; kept temporarily in sync for legacy readers only.
 */
export const avsProfile = pgTable(
  "avs_profile",
  {
    id: text("id").primaryKey().$defaultFn(id),
    personaMembershipId: text("persona_membership_id")
      .notNull()
      .references(() => personaMembership.id, { onDelete: "cascade" }),
    qualification: text("qualification"),
    experienceYears: integer("experience_years"),
    interventionDomains: text("intervention_domains").array(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("avs_profile_membership_unique").on(table.personaMembershipId),
    check(
      "avs_profile_experience_years_check",
      sql`${table.experienceYears} is null or (${table.experienceYears} >= 0 and ${table.experienceYears} <= 80)`,
    ),
  ],
);

/**
 * @deprecated Consolidated into `avs_profiles` (`practitionerProfiles`).
 * New writes go to `avs_profiles`; kept temporarily in sync for legacy readers only.
 */
export const specialistProfile = pgTable(
  "specialist_profile",
  {
    id: text("id").primaryKey().$defaultFn(id),
    personaMembershipId: text("persona_membership_id")
      .notNull()
      .references(() => personaMembership.id, { onDelete: "cascade" }),
    specialty: text("specialty"),
    subSpecialties: text("sub_specialties").array(),
    licenseNumber: text("license_number"),
    languages: text("languages").array().$defaultFn(() => ["fr", "ar"]),
    governorate: text("governorate"),
    city: text("city"),
    consultationModes: text("consultation_modes").array().$defaultFn(() => ["IN_PERSON", "ONLINE"]),
    bioFr: text("bio_fr"),
    bioAr: text("bio_ar"),
    avatarUrl: text("avatar_url"),
    address: text("address"),
    qualification: text("qualification"),
    experienceYears: integer("experience_years"),
    practiceStructure: text("practice_structure"),
    interventionDomains: text("intervention_domains").array(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("specialist_profile_membership_unique").on(table.personaMembershipId),
    check(
      "specialist_profile_experience_years_check",
      sql`${table.experienceYears} is null or (${table.experienceYears} >= 0 and ${table.experienceYears} <= 80)`,
    ),
  ],
);

// Pre-approval ORGANIZATION-persona application data only - deliberately NOT
// the authoritative `organization`/`organization_membership` entities below.
// Holding the ORGANIZATION persona never grants organization access by
// itself; that always requires an explicit, separately-created
// organization_membership row (see src/server/services/organizations.ts).
export const organizationProfile = pgTable(
  "organization_profile",
  {
    id: text("id").primaryKey().$defaultFn(id),
    personaMembershipId: text("persona_membership_id")
      .notNull()
      .references(() => personaMembership.id, { onDelete: "cascade" }),
    organizationName: text("organization_name"),
    organizationType: text("organization_type"),
    representativeRole: text("representative_role"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [uniqueIndex("organization_profile_membership_unique").on(table.personaMembershipId)],
);

// -----------------------------------------------------------------------------
// Phase 3: CRM foundation. Deliberately namespaced `crm*`/`crm_*` and kept
// separate from `contactMessages` (the public website contact-form
// submissions table) and from `/admin/contacts` — a CRM contact is a
// lead/person the organization is tracking, not a website form submission.
// See docs/premium/ROADMAP.md Phase 3 and docs/premium/DATA_MODEL.md §5.
//
// A CRM contact is explicitly NOT a user account: `linkedUserId` is always
// optional, no credentials/session fields exist here, and no account is ever
// created as a side effect of CRM mutations (see SECURITY_MODEL.md-style
// reasoning: authorization for CRM data comes from organization membership,
// never from the CRM contact record itself).
// -----------------------------------------------------------------------------

export const crmPipeline = pgTable(
  "crm_pipeline",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("crm_pipeline_org_name_unique").on(table.organizationId, table.name),
    index("crm_pipeline_org_idx").on(table.organizationId),
  ],
);

// `organizationId` is denormalized from the parent pipeline so that
// `crmContact.currentStageId` can carry a composite FK
// (currentStageId, organizationId) -> (id, organizationId) — this makes a
// contact referencing a stage from a foreign organization/pipeline a DB-level
// impossibility, not just an application-level check.
export const crmPipelineStage = pgTable(
  "crm_pipeline_stage",
  {
    id: text("id").primaryKey().$defaultFn(id),
    pipelineId: text("pipeline_id")
      .notNull()
      .references(() => crmPipeline.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("crm_pipeline_stage_id_org_unique").on(table.id, table.organizationId),
    uniqueIndex("crm_pipeline_stage_pipeline_position_unique").on(table.pipelineId, table.position),
    index("crm_pipeline_stage_pipeline_idx").on(table.pipelineId),
  ],
);

export const crmContact = pgTable(
  "crm_contact",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    linkedUserId: text("linked_user_id").references(() => user.id, { onDelete: "set null" }),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    email: text("email"),
    phone: text("phone"),
    status: text("status").notNull().default("ACTIVE"),
    currentStageId: text("current_stage_id"),
    assignedToUserId: text("assigned_to_user_id").references(() => user.id, { onDelete: "set null" }),
    whatsappOptIn: boolean("whatsapp_opt_in").notNull().default(false),
    whatsappOptInPhone: text("whatsapp_opt_in_phone"),
    whatsappOptInAt: timestamp("whatsapp_opt_in_at", { withTimezone: true }),
    whatsappOptOutAt: timestamp("whatsapp_opt_out_at", { withTimezone: true }),
    whatsappSuppressed: boolean("whatsapp_suppressed").notNull().default(false),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: "crm_contact_stage_org_fk",
      columns: [table.currentStageId, table.organizationId],
      foreignColumns: [crmPipelineStage.id, crmPipelineStage.organizationId],
    }),
    // (id, organizationId) unique enables the composite FK that keeps Phase 4
    // appointment/assessment/admission contact references organization-scoped
    // (a row in org A can never point at a contact in org B at the DB level).
    uniqueIndex("crm_contact_id_org_unique").on(table.id, table.organizationId),
    index("crm_contact_org_idx").on(table.organizationId, table.status),
    index("crm_contact_stage_idx").on(table.currentStageId),
    index("crm_contact_assignee_idx").on(table.assignedToUserId),
    // A user may be linked from at most one CRM contact per organization —
    // prevents nonsensical duplicate links (docs/premium/ROADMAP.md Phase 3 §D).
    uniqueIndex("crm_contact_org_linked_user_unique")
      .on(table.organizationId, table.linkedUserId)
      .where(sql`${table.linkedUserId} is not null`),
    index("crm_contact_created_idx").on(table.organizationId, table.createdAt),
    index("crm_contact_org_wa_eligible_idx")
      .on(table.organizationId, table.status, table.whatsappOptIn, table.whatsappSuppressed)
      .where(
        sql`${table.status} = 'ACTIVE' and ${table.whatsappOptIn} = true and ${table.whatsappSuppressed} = false and ${table.whatsappOptOutAt} is null and ${table.whatsappOptInPhone} is not null`,
      ),
    check("crm_contact_status_check", sql`${table.status} in ('ACTIVE','ARCHIVED')`),
  ],
);

export const crmTag = pgTable(
  "crm_tag",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("crm_tag_id_org_unique").on(table.id, table.organizationId),
    uniqueIndex("crm_tag_org_name_unique").on(table.organizationId, table.name),
    index("crm_tag_org_idx").on(table.organizationId),
  ],
);

export const crmContactTag = pgTable(
  "crm_contact_tag",
  {
    contactId: text("contact_id")
      .notNull()
      .references(() => crmContact.id, { onDelete: "cascade" }),
    tagId: text("tag_id")
      .notNull()
      .references(() => crmTag.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    primaryKey({ columns: [table.contactId, table.tagId] }),
    index("crm_contact_tag_tag_idx").on(table.tagId),
  ],
);

export const crmContactNote = pgTable(
  "crm_contact_note",
  {
    id: text("id").primaryKey().$defaultFn(id),
    contactId: text("contact_id")
      .notNull()
      .references(() => crmContact.id, { onDelete: "cascade" }),
    authorUserId: text("author_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [index("crm_contact_note_contact_idx").on(table.contactId, table.createdAt)],
);

export const crmContactActivity = pgTable(
  "crm_contact_activity",
  {
    id: text("id").primaryKey().$defaultFn(id),
    contactId: text("contact_id")
      .notNull()
      .references(() => crmContact.id, { onDelete: "cascade" }),
    actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
    type: text("type").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("crm_contact_activity_contact_idx").on(table.contactId, table.createdAt),
    check(
      "crm_contact_activity_type_check",
      sql`${table.type} in ('CONTACT_CREATED','CONTACT_UPDATED','CONTACT_ARCHIVED','CONTACT_RESTORED','USER_LINKED','USER_UNLINKED','ASSIGNEE_CHANGED','TAG_ATTACHED','TAG_DETACHED','NOTE_ADDED','STAGE_CHANGED','APPOINTMENT_CREATED','APPOINTMENT_RESCHEDULED','APPOINTMENT_CANCELLED','APPOINTMENT_COMPLETED','ASSESSMENT_CREATED','ASSESSMENT_COMPLETED','ADMISSION_ACCEPTED','ADMISSION_REJECTED','WHATSAPP_TEMPLATE_SENT','WHATSAPP_MESSAGE_RECEIVED','WHATSAPP_FAILED','ACCOUNT_INVITATION_SENT','PHONE_VERIFIED','ACCOUNT_LINKED','ACCOUNT_INVITATION_REVOKED','COURSE_ENROLLED','WHATSAPP_AI_REPLY_SENT','CONTACT_AUTO_PROVISIONED')`,
    ),
  ],
);

export const appointment = pgTable(
  "appointment",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contactId: text("contact_id").notNull(),
    assignedToUserId: text("assigned_to_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    type: text("type").notNull().default("ASSESSMENT"),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    endAt: timestamp("end_at", { withTimezone: true }).notNull(),
    status: text("status").notNull().default("SCHEDULED"),
    requiresVerifiedParent: boolean("requires_verified_parent").notNull().default(true),
    studentUserId: text("student_user_id").references(() => user.id, { onDelete: "restrict" }),
    note: text("note"),
    meetingUrl: text("meeting_url"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    // Composite FK keeps the appointment's contact within the same organization
    // (a row in org A can never reference a contact in org B at the DB level).
    foreignKey({
      name: "appointment_contact_org_fk",
      columns: [table.contactId, table.organizationId],
      foreignColumns: [crmContact.id, crmContact.organizationId],
    }),
    // (id, organizationId) unique enables the composite assessment FK below.
    uniqueIndex("appointment_id_org_unique").on(table.id, table.organizationId),
    index("appointment_org_start_idx").on(table.organizationId, table.startAt),
    index("appointment_assignee_start_idx").on(table.assignedToUserId, table.startAt),
    index("appointment_contact_idx").on(table.contactId),
    index("appointment_student_idx").on(table.studentUserId),
    check("appointment_status_check", sql`${table.status} in ('SCHEDULED','CONFIRMED','COMPLETED','CANCELLED','NO_SHOW')`),
    check("appointment_type_check", sql`${table.type} in ('ASSESSMENT','INFO_MEETING','FOLLOW_UP','OTHER')`),
    check("appointment_time_range_check", sql`${table.endAt} > ${table.startAt}`),
    check("appointment_student_ownership_check", sql`${table.requiresVerifiedParent} or ${table.studentUserId} is not null`),
  ],
);

export const appointmentAvailabilityRule = pgTable(
  "appointment_availability_rule",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
    assignedToUserId: text("assigned_to_user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    // Exactly one of weekday (recurring template) / specificDate (one-off slot) is set — see appointment_availability_recurrence_check.
    weekday: integer("weekday"),
    specificDate: date("specific_date"),
    startMinute: integer("start_minute").notNull(),
    endMinute: integer("end_minute").notNull(),
    durationMinutes: integer("duration_minutes").notNull().default(60),
    type: text("type").notNull().default("FOLLOW_UP"),
    sessionType: text("session_type").notNull().default("INDIVIDUAL"),
    capacity: integer("capacity").notNull().default(1),
    timezone: text("timezone").notNull().default("Africa/Tunis"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("appointment_availability_rule_weekly_unique").on(table.organizationId, table.assignedToUserId, table.weekday, table.startMinute).where(sql`${table.weekday} is not null`),
    uniqueIndex("appointment_availability_rule_dated_unique").on(table.organizationId, table.assignedToUserId, table.specificDate, table.startMinute).where(sql`${table.specificDate} is not null`),
    index("appointment_availability_rule_org_active_idx").on(table.organizationId, table.active),
    check("appointment_availability_recurrence_check", sql`(${table.weekday} is not null) <> (${table.specificDate} is not null)`),
    check("appointment_availability_weekday_check", sql`${table.weekday} is null or ${table.weekday} between 0 and 6`),
    check("appointment_availability_minutes_check", sql`${table.startMinute} >= 0 and ${table.endMinute} <= 1440 and ${table.endMinute} > ${table.startMinute}`),
    check("appointment_availability_duration_check", sql`${table.durationMinutes} between 15 and 240`),
    check("appointment_availability_type_check", sql`${table.type} in ('ASSESSMENT','INFO_MEETING','FOLLOW_UP','OTHER')`),
    check("appointment_availability_session_type_check", sql`${table.sessionType} in ('INDIVIDUAL','GROUP')`),
    check("appointment_availability_capacity_check", sql`${table.capacity} between 1 and 200`),
    check("appointment_availability_timezone_check", sql`${table.timezone} = 'Africa/Tunis'`),
  ],
);

export const appointmentEvent = pgTable(
  "appointment_event",
  {
    id: text("id").primaryKey().$defaultFn(id),
    appointmentId: text("appointment_id")
      .notNull()
      .references(() => appointment.id, { onDelete: "cascade" }),
    actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
    eventType: text("event_type").notNull(),
    previousStatus: text("previous_status"),
    newStatus: text("new_status"),
    previousStartAt: timestamp("previous_start_at", { withTimezone: true }),
    newStartAt: timestamp("new_start_at", { withTimezone: true }),
    previousEndAt: timestamp("previous_end_at", { withTimezone: true }),
    newEndAt: timestamp("new_end_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("appointment_event_appointment_idx").on(table.appointmentId, table.createdAt),
    check(
      "appointment_event_type_check",
      sql`${table.eventType} in ('CREATED','RESCHEDULED','CONFIRMED','COMPLETED','CANCELLED','NO_SHOW')`,
    ),
  ],
);

export const assessment = pgTable(
  "assessment",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contactId: text("contact_id").notNull(),
    appointmentId: text("appointment_id"),
    assessorUserId: text("assessor_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("DRAFT"),
    score: integer("score"),
    maxScore: integer("max_score"),
    summary: text("summary"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    foreignKey({
      name: "assessment_contact_org_fk",
      columns: [table.contactId, table.organizationId],
      foreignColumns: [crmContact.id, crmContact.organizationId],
    }),
    foreignKey({
      name: "assessment_appointment_org_fk",
      columns: [table.appointmentId, table.organizationId],
      foreignColumns: [appointment.id, appointment.organizationId],
    }),
    // (id, organizationId) unique enables the composite admission FK below.
    uniqueIndex("assessment_id_org_unique").on(table.id, table.organizationId),
    index("assessment_org_contact_idx").on(table.organizationId, table.contactId),
    index("assessment_appointment_idx").on(table.appointmentId),
    check("assessment_status_check", sql`${table.status} in ('DRAFT','COMPLETED')`),
  ],
);

export const admission = pgTable(
  "admission",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contactId: text("contact_id").notNull(),
    assessmentId: text("assessment_id"),
    decision: text("decision").notNull().default("PENDING"),
    decidedByUserId: text("decided_by_user_id").references(() => user.id, { onDelete: "set null" }),
    reason: text("reason"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    foreignKey({
      name: "admission_contact_org_fk",
      columns: [table.contactId, table.organizationId],
      foreignColumns: [crmContact.id, crmContact.organizationId],
    }),
    foreignKey({
      name: "admission_assessment_org_fk",
      columns: [table.assessmentId, table.organizationId],
      foreignColumns: [assessment.id, assessment.organizationId],
    }),
    // (id, organizationId) unique enables the Phase 6 composite invitation FK below.
    uniqueIndex("admission_id_org_unique").on(table.id, table.organizationId),
    index("admission_org_decision_idx").on(table.organizationId, table.decision),
    index("admission_contact_idx").on(table.contactId),
    check("admission_decision_check", sql`${table.decision} in ('PENDING','ACCEPTED','REJECTED')`),
  ],
);

// -----------------------------------------------------------------------------
// Phase 5: WhatsApp Cloud API foundation. WhatsApp is a COMMUNICATION CHANNEL —
// never the CRM contact itself, never an ANEI account, never authentication,
// authorization, admission or enrollment. Records associate primarily with CRM
// contacts and organization scope; `linkedUserId` is never required. A single
// deployment-level Meta credential (env-only, never stored here) serves every
// organization; `whatsappAccount` maps a configured Meta phone number to an
// organization. Message rows are business communication history: they are never
// cascade-deleted when a contact is archived or an admission/linked user
// changes (contact_id uses ON DELETE SET NULL so history survives contact
// removal). See docs/premium/ROADMAP.md Phase 5.
// -----------------------------------------------------------------------------

export const whatsappAccount = pgTable(
  "whatsapp_account",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    provider: text("provider").notNull().default("meta"),
    phoneNumberId: text("phone_number_id").notNull(),
    businessAccountId: text("business_account_id").notNull(),
    displayPhoneNumber: text("display_phone_number"),
    status: text("status").notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    // A given Meta phone number belongs to exactly one deployment, so a single
    // global unique is safe and prevents two organizations from ever claiming
    // the same provider number.
    uniqueIndex("whatsapp_account_phone_number_unique").on(table.phoneNumberId),
    index("whatsapp_account_org_idx").on(table.organizationId),
    check("whatsapp_account_provider_check", sql`${table.provider} in ('meta')`),
    check("whatsapp_account_status_check", sql`${table.status} in ('ACTIVE','DISABLED')`),
  ],
);

export const whatsappTemplate = pgTable(
  "whatsapp_template",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    language: text("language").notNull(),
    category: text("category").notNull(),
    status: text("status").notNull().default("PENDING"),
    parameterCount: integer("parameter_count").notNull().default(0),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("whatsapp_template_id_org_unique").on(table.id, table.organizationId),
    uniqueIndex("whatsapp_template_org_name_language_unique").on(table.organizationId, table.name, table.language),
    index("whatsapp_template_org_idx").on(table.organizationId),
    check(
      "whatsapp_template_status_check",
      sql`${table.status} in ('PENDING','APPROVED','REJECTED','PAUSED','DISABLED')`,
    ),
    check("whatsapp_template_parameter_count_nonnegative", sql`${table.parameterCount} >= 0`),
  ],
);

export const whatsappMessage = pgTable(
  "whatsapp_message",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    accountId: text("account_id").references(() => whatsappAccount.id, { onDelete: "set null" }),
    // Nullable until an inbound message can be deterministically resolved to a
    // CRM contact — an unresolved inbound message is stored, never dropped.
    contactId: text("contact_id").references(() => crmContact.id, { onDelete: "set null" }),
    direction: text("direction").notNull(),
    messageType: text("message_type").notNull(),
    status: text("status").notNull().default("QUEUED"),
    providerMessageId: text("provider_message_id"),
    localRequestId: text("local_request_id"),
    fromPhone: text("from_phone"),
    toPhone: text("to_phone"),
    templateName: text("template_name"),
    templateLanguage: text("template_language"),
    textPreview: text("text_preview"),
    providerErrorCode: text("provider_error_code"),
    providerErrorMessage: text("provider_error_message"),
    // Phase 9: template body parameters, needed by the worker at send time
    // (moved out of the request path). Non-secret parameters (e.g. an
    // invitation URL) are stored in the clear in `bodyParameters`. Secret
    // parameters (the OTP digit string) are NEVER stored here in plaintext —
    // they go through `bodyParametersEncrypted` (AES-256-GCM ciphertext, see
    // src/server/security/outbox-crypto.ts) and are scrubbed back to null
    // once the worker has attempted delivery (success or terminal failure).
    // At most one of the two is populated for a given message.
    bodyParameters: jsonb("body_parameters").$type<string[]>(),
    bodyParametersEncrypted: jsonb("body_parameters_encrypted").$type<{ ciphertext: string; nonce: string }>(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    readAt: timestamp("read_at", { withTimezone: true }),
    failedAt: timestamp("failed_at", { withTimezone: true }),
    createdByUserId: text("created_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("whatsapp_message_provider_id_unique")
      .on(table.providerMessageId)
      .where(sql`${table.providerMessageId} is not null`),
    uniqueIndex("whatsapp_message_local_request_unique")
      .on(table.organizationId, table.localRequestId)
      .where(sql`${table.localRequestId} is not null`),
    index("whatsapp_message_org_created_idx").on(table.organizationId, table.createdAt),
    index("whatsapp_message_contact_created_idx").on(table.contactId, table.createdAt),
    index("whatsapp_message_account_idx").on(table.accountId),
    index("whatsapp_message_direction_status_idx").on(table.direction, table.status),
    check("whatsapp_message_direction_check", sql`${table.direction} in ('INBOUND','OUTBOUND')`),
    check("whatsapp_message_type_check", sql`${table.messageType} in ('TEMPLATE','TEXT')`),
    check(
      "whatsapp_message_status_check",
      sql`${table.status} in ('QUEUED','SENT','DELIVERED','READ','FAILED')`,
    ),
  ],
);

export const whatsappWebhookEvent = pgTable(
  "whatsapp_webhook_event",
  {
    id: text("id").primaryKey().$defaultFn(id),
    // Stable, provider-derived idempotency key (e.g. `message:<wamid>` /
    // `status:<wamid>:<status>`). Unique so a Meta retry/replay of the same
    // event is a no-op at the DB level.
    stableKey: text("stable_key").notNull(),
    eventType: text("event_type").notNull(),
    organizationId: text("organization_id").references(() => organization.id, { onDelete: "cascade" }),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().$defaultFn(now),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("whatsapp_webhook_event_stable_key_unique").on(table.stableKey),
    index("whatsapp_webhook_event_org_received_idx").on(table.organizationId, table.receivedAt),
    check(
      "whatsapp_webhook_event_type_check",
      sql`${table.eventType} in ('INBOUND_MESSAGE','STATUS_UPDATE')`,
    ),
  ],
);

export type WhatsappAccountRow = typeof whatsappAccount.$inferSelect;
export type WhatsappTemplateRow = typeof whatsappTemplate.$inferSelect;
export type WhatsappMessageRow = typeof whatsappMessage.$inferSelect;
export type WhatsappWebhookEventRow = typeof whatsappWebhookEvent.$inferSelect;

// -----------------------------------------------------------------------------
// Social Omnichannel Messaging (Instagram Direct & Facebook Messenger)
// -----------------------------------------------------------------------------

export const socialChannelAccount = pgTable(
  "social_channel_account",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(),
    provider: text("provider").notNull().default("meta"),
    externalAccountId: text("external_account_id").notNull(),
    accountName: text("account_name").notNull(),
    status: text("status").notNull().default("ACTIVE"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("social_channel_account_org_external_unique").on(
      table.organizationId,
      table.channel,
      table.externalAccountId,
    ),
    index("social_channel_account_org_idx").on(table.organizationId),
    check("social_channel_account_channel_check", sql`${table.channel} in ('INSTAGRAM', 'MESSENGER')`),
    check("social_channel_account_status_check", sql`${table.status} in ('ACTIVE', 'DISABLED')`),
  ],
);

export const socialMessage = pgTable(
  "social_message",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    accountId: text("account_id").references(() => socialChannelAccount.id, { onDelete: "set null" }),
    contactId: text("contact_id").references(() => crmContact.id, { onDelete: "set null" }),
    channel: text("channel").notNull(),
    direction: text("direction").notNull(),
    status: text("status").notNull().default("QUEUED"),
    providerMessageId: text("provider_message_id"),
    localRequestId: text("local_request_id"),
    senderId: text("sender_id").notNull(),
    recipientId: text("recipient_id").notNull(),
    senderName: text("sender_name"),
    senderUsername: text("sender_username"),
    senderAvatarUrl: text("sender_avatar_url"),
    textPreview: text("text_preview"),
    mediaUrl: text("media_url"),
    mediaType: text("media_type"),
    providerErrorCode: text("provider_error_code"),
    providerErrorMessage: text("provider_error_message"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    readAt: timestamp("read_at", { withTimezone: true }),
    failedAt: timestamp("failed_at", { withTimezone: true }),
    createdByUserId: text("created_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("social_message_provider_id_unique")
      .on(table.providerMessageId)
      .where(sql`${table.providerMessageId} is not null`),
    uniqueIndex("social_message_local_request_unique")
      .on(table.organizationId, table.localRequestId)
      .where(sql`${table.localRequestId} is not null`),
    index("social_message_org_created_idx").on(table.organizationId, table.createdAt),
    index("social_message_contact_created_idx").on(table.contactId, table.createdAt),
    index("social_message_channel_direction_idx").on(table.channel, table.direction, table.status),
    index("social_message_sender_recipient_idx").on(table.senderId, table.recipientId),
    check("social_message_channel_check", sql`${table.channel} in ('INSTAGRAM', 'MESSENGER')`),
    check("social_message_direction_check", sql`${table.direction} in ('INBOUND', 'OUTBOUND')`),
    check(
      "social_message_status_check",
      sql`${table.status} in ('QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED')`,
    ),
  ],
);

export const socialWebhookEvent = pgTable(
  "social_webhook_event",
  {
    id: text("id").primaryKey().$defaultFn(id),
    stableKey: text("stable_key").notNull(),
    channel: text("channel").notNull(),
    organizationId: text("organization_id").references(() => organization.id, { onDelete: "cascade" }),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().$defaultFn(now),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("social_webhook_event_stable_key_unique").on(table.stableKey),
    index("social_webhook_event_org_received_idx").on(table.organizationId, table.receivedAt),
    check("social_webhook_event_channel_check", sql`${table.channel} in ('INSTAGRAM', 'MESSENGER')`),
  ],
);

export type SocialChannelAccountRow = typeof socialChannelAccount.$inferSelect;
export type SocialMessageRow = typeof socialMessage.$inferSelect;
export type SocialWebhookEventRow = typeof socialWebhookEvent.$inferSelect;

// -----------------------------------------------------------------------------
// Meta Ads & Omnichannel CRM (WhatsApp, Instagram, Facebook Messenger)
// -----------------------------------------------------------------------------
export const crmThreads = pgTable(
  "crm_threads",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id").references(() => organization.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(),
    externalContactId: text("external_contact_id").notNull(),
    contactName: text("contact_name").notNull().default(""),
    contactEmail: text("contact_email"),
    contactPhone: text("contact_phone"),
    avatarUrl: text("avatar_url"),
    linkedUserId: text("linked_user_id").references(() => user.id, { onDelete: "set null" }),
    linkedContactId: text("linked_contact_id").references(() => crmContact.id, { onDelete: "set null" }),
    // Meta Ads Attribution
    sourceType: text("source_type").notNull().default("ORGANIC"),
    adId: text("ad_id"),
    campaignId: text("campaign_id"),
    adHeadline: text("ad_headline"),
    adBody: text("ad_body"),
    sourceUrl: text("source_url"),
    ctwaClid: text("ctwa_clid"),
    metaAdReferral: jsonb("meta_ad_referral").notNull().default({}),
    // Lifecycle & Pipeline Stage
    pipelineStage: text("pipeline_stage").notNull().default("NEW_AD_LEAD"),
    unreadCount: integer("unread_count").notNull().default(0),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().$defaultFn(now),
    lastMessagePreview: text("last_message_preview"),
    lastMessageDirection: text("last_message_direction"),
    assignedAdminId: text("assigned_admin_id").references(() => user.id, { onDelete: "set null" }),
    internalNotes: text("internal_notes").notNull().default(""),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("crm_threads_channel_external_org_unique").on(table.channel, table.externalContactId, table.organizationId),
    index("crm_threads_channel_idx").on(table.channel),
    index("crm_threads_pipeline_stage_idx").on(table.pipelineStage),
    index("crm_threads_source_type_idx").on(table.sourceType),
    index("crm_threads_linked_user_idx").on(table.linkedUserId),
    index("crm_threads_last_message_at_idx").on(table.lastMessageAt),
    check("crm_threads_channel_check", sql`${table.channel} in ('WHATSAPP', 'INSTAGRAM', 'MESSENGER')`),
    check("crm_threads_source_type_check", sql`${table.sourceType} in ('META_CLICK_TO_WHATSAPP', 'META_IG_AD', 'META_MESSENGER_AD', 'ORGANIC')`),
    check("crm_threads_pipeline_stage_check", sql`${table.pipelineStage} in ('NEW_AD_LEAD', 'QUALIFIED', 'INTERESTED_IN_COURSE', 'BOOKING_AVS_SPECIALIST', 'CONVERTED_PAID', 'ARCHIVED')`),
  ],
);

export const crmMessages = pgTable(
  "crm_messages",
  {
    id: text("id").primaryKey().$defaultFn(id),
    threadId: text("thread_id").notNull().references(() => crmThreads.id, { onDelete: "cascade" }),
    direction: text("direction").notNull(),
    messageType: text("message_type").notNull().default("TEXT"),
    content: text("content").notNull(),
    metaMessageId: text("meta_message_id"),
    deliveryStatus: text("delivery_status").notNull().default("SENT"),
    sentByAdminId: text("sent_by_admin_id").references(() => user.id, { onDelete: "set null" }),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("crm_messages_meta_id_unique").on(table.metaMessageId),
    index("crm_messages_thread_idx").on(table.threadId, table.createdAt),
    check("crm_messages_direction_check", sql`${table.direction} in ('INBOUND', 'OUTBOUND')`),
    check("crm_messages_delivery_status_check", sql`${table.deliveryStatus} in ('SENT', 'DELIVERED', 'READ', 'FAILED')`),
    check("crm_messages_type_check", sql`${table.messageType} in ('TEXT', 'TEMPLATE', 'AUDIO', 'IMAGE', 'DOCUMENT', 'INTERACTIVE_BUTTON')`),
  ],
);

export const crmLeadAttribution = pgTable(
  "crm_lead_attribution",
  {
    id: text("id").primaryKey().$defaultFn(id),
    threadId: text("thread_id").notNull().references(() => crmThreads.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    channel: text("channel").notNull(),
    sourceType: text("source_type").notNull(),
    adId: text("ad_id"),
    campaignId: text("campaign_id"),
    adHeadline: text("ad_headline"),
    adBody: text("ad_body"),
    sourceUrl: text("source_url"),
    ctwaClid: text("ctwa_clid"),
    payload: jsonb("payload").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("crm_lead_attribution_thread_idx").on(table.threadId),
    index("crm_lead_attribution_ad_idx").on(table.adId),
    index("crm_lead_attribution_campaign_idx").on(table.campaignId),
  ],
);

export type CrmThreadRow = typeof crmThreads.$inferSelect;
export type CrmMessageRow = typeof crmMessages.$inferSelect;
export type CrmLeadAttributionRow = typeof crmLeadAttribution.$inferSelect;

// -----------------------------------------------------------------------------
// Phase 9: transactional outbox. A business-mutation transaction inserts an
// outbox_event row in the SAME transaction as the domain change it represents
// (see src/server/queue/outbox.ts's enqueueOutboxEvent) so "mutation
// committed but the intent to notify an external system was lost" cannot
// happen locally. A separate worker process (scripts/worker.ts) claims rows
// with `SELECT ... FOR UPDATE SKIP LOCKED`, releases the DB lock immediately,
// then performs the external call outside any transaction. This guarantees
// durable LOCAL intent and at-least-once WORKER execution — it does NOT by
// itself guarantee exactly-once PROVIDER delivery (see
// docs/premium/PHASE9_HANDOFF.md for the residual ambiguous-outcome window).
// `eventType` is an allowlisted, versioned-payload registry
// (src/server/queue/event-types.ts) — never an arbitrary stored handler name.
// -----------------------------------------------------------------------------

export const outboxEvent = pgTable(
  "outbox_event",
  {
    id: text("id").primaryKey().$defaultFn(id),
    // Nullable: not every event is organization-scoped (kept loose/non-FK,
    // matching aggregateType/aggregateId, since this table intentionally
    // references rows across many aggregate tables).
    organizationId: text("organization_id"),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    eventType: text("event_type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    payloadVersion: integer("payload_version").notNull().default(1),
    status: text("status").notNull().default("PENDING"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(8),
    availableAt: timestamp("available_at", { withTimezone: true }).notNull().$defaultFn(now),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: text("locked_by"),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    lastErrorCode: text("last_error_code"),
    lastErrorMessage: text("last_error_message"),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("outbox_event_idempotency_key_unique").on(table.idempotencyKey),
    // Worker claim query: PENDING rows ready to run, oldest first.
    index("outbox_event_claim_idx").on(table.status, table.availableAt),
    // Stale-lease recovery scan.
    index("outbox_event_processing_idx").on(table.status, table.lockedAt),
    index("outbox_event_org_created_idx").on(table.organizationId, table.createdAt),
    check("outbox_event_status_check", sql`${table.status} in ('PENDING','PROCESSING','SUCCEEDED','FAILED')`),
    check("outbox_event_event_type_check", sql`${table.eventType} in ('WHATSAPP_TEMPLATE_SEND','AUTOMATION_TRIGGER','WHATSAPP_AI_REPLY','BROADCAST_EMAIL_SEND','CONTACT_EMAIL_SEND','CRM_AUTOMATION_EXECUTE','PRACTITIONER_APPLICATION_EMAIL','BOOKING_CANCELLATION_EMAIL')`),
    check("outbox_event_attempts_nonnegative", sql`${table.attempts} >= 0`),
    check("outbox_event_max_attempts_positive", sql`${table.maxAttempts} > 0`),
    check("outbox_event_payload_version_positive", sql`${table.payloadVersion} > 0`),
  ],
);

export type OutboxEventRow = typeof outboxEvent.$inferSelect;

// -----------------------------------------------------------------------------
// Phase 6: account invitation + phone verification + CRM contact -> ANEI user
// linking. An invitation is a durable, revocable, one-time-consumable
// credential — never an account, never a session, never authentication by
// itself. Phone verification (OTP) proves control of the invited phone at
// that moment; it never authenticates a Better Auth user, never selects an
// existing account by phone, and the actual account provisioning/login
// remains entirely owned by Better Auth (see docs/premium/SECURITY_MODEL.md
// and docs/premium/ROADMAP.md Phase 6). `admission_id_org_unique` below
// mirrors the same composite-FK pattern Phase 3/4 already established for
// crm_contact/appointment/assessment, so an invitation can never reference an
// admission from a foreign organization at the DB level.
// -----------------------------------------------------------------------------

export const accountInvitation = pgTable(
  "account_invitation",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contactId: text("contact_id").notNull(),
    admissionId: text("admission_id").notNull(),
    intendedPersona: text("intended_persona").notNull().default("STUDENT"),
    status: text("status").notNull().default("PENDING_SEND"),
    // Snapshot of the normalized destination phone at invitation-creation
    // time. A later CRM phone edit never silently redirects an existing
    // invitation's OTP destination — see docs/premium/ROADMAP.md Phase 6 §D.
    destinationPhone: text("destination_phone").notNull(),
    tokenHash: text("token_hash").notNull(),
    tokenVersion: integer("token_version").notNull().default(1),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    phoneVerifiedAt: timestamp("phone_verified_at", { withTimezone: true }),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    foreignKey({
      name: "account_invitation_contact_org_fk",
      columns: [table.contactId, table.organizationId],
      foreignColumns: [crmContact.id, crmContact.organizationId],
    }),
    foreignKey({
      name: "account_invitation_admission_org_fk",
      columns: [table.admissionId, table.organizationId],
      foreignColumns: [admission.id, admission.organizationId],
    }),
    uniqueIndex("account_invitation_token_hash_unique").on(table.tokenHash),
    // At most one non-terminal (PENDING_SEND/SENT/VERIFIED) invitation per
    // contact at a time — resend rotates the existing row's token instead of
    // creating a new one; a REVOKED/EXPIRED/CONSUMED row never blocks a
    // fresh invitation later.
    uniqueIndex("account_invitation_contact_active_unique")
      .on(table.contactId)
      .where(sql`${table.status} in ('PENDING_SEND','SENT','VERIFIED')`),
    index("account_invitation_org_created_idx").on(table.organizationId, table.createdAt),
    index("account_invitation_contact_status_idx").on(table.contactId, table.status),
    index("account_invitation_admission_idx").on(table.admissionId),
    check(
      "account_invitation_status_check",
      sql`${table.status} in ('PENDING_SEND','SENT','SEND_FAILED','VERIFIED','CONSUMED','REVOKED','EXPIRED')`,
    ),
    check("account_invitation_persona_check", sql`${table.intendedPersona} in ('STUDENT')`),
  ],
);

export const accountVerificationChallenge = pgTable(
  "account_verification_challenge",
  {
    id: text("id").primaryKey().$defaultFn(id),
    invitationId: text("invitation_id")
      .notNull()
      .references(() => accountInvitation.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    status: text("status").notNull().default("ACTIVE"),
    attemptCount: integer("attempt_count").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    // At most one ACTIVE challenge per invitation — DB-authoritative, not
    // relied on purely in application memory.
    uniqueIndex("account_verification_challenge_active_unique")
      .on(table.invitationId)
      .where(sql`${table.status} = 'ACTIVE'`),
    index("account_verification_challenge_invitation_idx").on(table.invitationId, table.status),
    check(
      "account_verification_challenge_status_check",
      sql`${table.status} in ('ACTIVE','VERIFIED','LOCKED','SUPERSEDED','EXPIRED')`,
    ),
    check("account_verification_challenge_attempt_nonnegative", sql`${table.attemptCount} >= 0`),
    check("account_verification_challenge_max_attempts_positive", sql`${table.maxAttempts} > 0`),
  ],
);

export const accountInvitationEvent = pgTable(
  "account_invitation_event",
  {
    id: text("id").primaryKey().$defaultFn(id),
    invitationId: text("invitation_id")
      .notNull()
      .references(() => accountInvitation.id, { onDelete: "cascade" }),
    actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
    eventType: text("event_type").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("account_invitation_event_invitation_idx").on(table.invitationId, table.createdAt),
    check(
      "account_invitation_event_type_check",
      sql`${table.eventType} in ('INVITATION_CREATED','INVITATION_SENT','INVITATION_RESENT','INVITATION_SEND_FAILED','OTP_SENT','PHONE_VERIFIED','INVITATION_REVOKED','INVITATION_CONSUMED')`,
    ),
  ],
);

export type AccountInvitationRow = typeof accountInvitation.$inferSelect;
export type AccountVerificationChallengeRow = typeof accountVerificationChallenge.$inferSelect;
export type AccountInvitationEventRow = typeof accountInvitationEvent.$inferSelect;

export const certificates = pgTable(
  "certificates",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    courseId: text("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    verificationCode: text("verification_code").notNull().$defaultFn(verificationCode),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedReason: text("revoked_reason"),
    fileUrl: text("file_url"),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("certificate_code_unique").on(table.code),
    uniqueIndex("certificate_verification_code_unique").on(table.verificationCode),
    uniqueIndex("certificate_user_course_unique").on(table.userId, table.courseId),
  ],
);

export const notifications = pgTable(
  "notifications",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    href: text("href"),
    read: boolean("read").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [index("notifications_user_read_idx").on(table.userId, table.read)],
);

export const newsPosts = pgTable(
  "news_posts",
  {
    id: text("id").primaryKey().$defaultFn(id),
    slug: text("slug").notNull(),
    category: text("category").notNull().default("FORMATION"),
    coverImageUrl: text("cover_image_url"),
    isFeatured: boolean("is_featured").notNull().default(false),
    tagFr: text("tag_fr").notNull(),
    tagAr: text("tag_ar").notNull(),
    titleFr: text("title_fr").notNull(),
    titleAr: text("title_ar").notNull(),
    excerptFr: text("excerpt_fr").notNull(),
    excerptAr: text("excerpt_ar").notNull(),
    contentFr: text("content_fr").notNull(),
    contentAr: text("content_ar").notNull(),
    published: boolean("published").notNull().default(false),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("news_posts_slug_unique").on(table.slug),
    index("news_posts_published_idx").on(table.published, table.publishedAt),
    index("news_posts_featured_idx").on(table.isFeatured),
    index("news_posts_category_idx").on(table.category),
  ],
);

// -----------------------------------------------------------------------------
// Phase 10A/10B: AI Core + RAG + Controlled Tool Registry
// -----------------------------------------------------------------------------

export const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

export const knowledgeDocument = pgTable(
  "knowledge_document",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id").references(() => organization.id, { onDelete: "set null" }),
    sourceType: text("source_type").notNull(),
    sourceId: text("source_id"),
    title: text("title").notNull(),
    visibility: text("visibility").notNull().default("PUBLIC"),
    language: text("language").notNull().default("fr"),
    contentHash: text("content_hash").notNull(),
    sourceContent: text("source_content"),
    revision: integer("revision").notNull().default(1),
    status: text("status").notNull().default("PENDING"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("knowledge_document_org_idx").on(table.organizationId),
    index("knowledge_document_source_idx").on(table.sourceType, table.sourceId),
    index("knowledge_document_visibility_idx").on(table.visibility),
    check("knowledge_document_visibility_check", sql`${table.visibility} in ('PUBLIC','TEACHER','PLATFORM','ORGANIZATION','PRIVATE')`),
    check("knowledge_document_language_check", sql`${table.language} in ('fr','ar')`),
    check("knowledge_document_status_check", sql`${table.status} in ('PENDING','INDEXED','FAILED','ARCHIVED')`),
  ],
);

export const knowledgeChunk = pgTable(
  "knowledge_chunk",
  {
    id: text("id").primaryKey().$defaultFn(id),
    documentId: text("document_id")
      .notNull()
      .references(() => knowledgeDocument.id, { onDelete: "cascade" }),
    chunkIndex: integer("chunk_index").notNull(),
    text: text("text").notNull(),
    embedding: vector("embedding", { dimensions: 1536 }).notNull(),
    visibility: text("visibility").notNull().default("PUBLIC"),
    language: text("language").notNull().default("fr"),
    searchVector: tsvector("search_vector"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("knowledge_chunk_document_idx").on(table.documentId, table.chunkIndex),
    index("knowledge_chunk_embedding_idx").using("hnsw", table.embedding.op("vector_cosine_ops")),
    index("knowledge_chunk_visibility_language_idx").on(table.visibility, table.language),
    index("knowledge_chunk_search_vector_idx").using("gin", table.searchVector),
    check("knowledge_chunk_visibility_check", sql`${table.visibility} in ('PUBLIC','TEACHER','PLATFORM','ORGANIZATION','PRIVATE')`),
    check("knowledge_chunk_language_check", sql`${table.language} in ('fr','ar')`),
  ],
);

export const aiConversation = pgTable(
  "ai_conversation",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").references(() => organization.id, { onDelete: "set null" }),
    title: text("title"),
    status: text("status").notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("ai_conversation_user_idx").on(table.userId, table.createdAt),
    index("ai_conversation_org_idx").on(table.organizationId, table.createdAt),
    check("ai_conversation_status_check", sql`${table.status} in ('ACTIVE','ARCHIVED')`),
  ],
);

export const aiMessage = pgTable(
  "ai_message",
  {
    id: text("id").primaryKey().$defaultFn(id),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => aiConversation.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    content: text("content").notNull(),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("ai_message_conversation_idx").on(table.conversationId, table.createdAt),
    check("ai_message_role_check", sql`${table.role} in ('USER','ASSISTANT','TOOL','SYSTEM')`),
  ],
);

export const aiToolExecution = pgTable(
  "ai_tool_execution",
  {
    id: text("id").primaryKey().$defaultFn(id),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => aiConversation.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").references(() => organization.id, { onDelete: "set null" }),
    approvedByUserId: text("approved_by_user_id").references(() => user.id, { onDelete: "set null" }),
    toolName: text("tool_name").notNull(),
    riskLevel: text("risk_level").notNull(),
    inputHash: text("input_hash").notNull(),
    safeInputPreview: jsonb("safe_input_preview"),
    validatedPayload: jsonb("validated_payload"),
    actionSummary: jsonb("action_summary"),
    status: text("status").notNull().default("PROPOSED"),
    ledgerStatus: text("ledger_status").notNull().default("NONE"),
    auditErrorCode: text("audit_error_code"),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().$defaultFn(now),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
    expiredAt: timestamp("expired_at", { withTimezone: true }),
    committedAt: timestamp("committed_at", { withTimezone: true }),
    executedAt: timestamp("executed_at", { withTimezone: true }),
    resultCode: text("result_code"),
    errorMessage: text("error_message"),
  },
  (table) => [
    index("ai_tool_execution_conversation_idx").on(table.conversationId, table.requestedAt),
    index("ai_tool_execution_user_status_idx").on(table.userId, table.status),
    index("ai_tool_execution_org_status_idx").on(table.organizationId, table.status, table.requestedAt),
    index("ai_tool_execution_user_org_requested_idx").on(table.userId, table.organizationId, table.requestedAt),
    check("ai_tool_execution_risk_check", sql`${table.riskLevel} in ('READ','LOW_RISK_WRITE','BUSINESS_WRITE','SENSITIVE')`),
    check("ai_tool_execution_status_check", sql`${table.status} in ('PROPOSED','CONFIRMED','EXECUTED','REJECTED','FAILED','EXPIRED')`),
    check("ai_tool_execution_ledger_status_check", sql`${table.ledgerStatus} in ('NONE','PENDING','RECORDED','AUDIT_FAILED','RECONCILED')`),
  ],
);

export const aiUsageLog = pgTable(
  "ai_usage_log",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    model: text("model"),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    durationMs: integer("duration_ms").notNull(),
    success: boolean("success").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [index("ai_usage_log_user_idx").on(table.userId, table.createdAt)],
);

export const aiFeedbackLog = pgTable(
  "ai_feedback_log",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    conversationId: text("conversation_id").references(() => aiConversation.id, { onDelete: "set null" }),
    messageId: text("message_id"),
    rating: text("rating").notNull(), // 'HELPFUL' | 'UNHELPFUL'
    comment: text("comment"),
    queryText: text("query_text"),
    responseText: text("response_text"),
    sourcesUsed: jsonb("sources_used"),
    category: text("category"),
    locale: text("locale").notNull().default("fr"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("ai_feedback_log_user_idx").on(table.userId, table.createdAt),
    index("ai_feedback_log_rating_idx").on(table.rating, table.createdAt),
    check("ai_feedback_log_rating_check", sql`${table.rating} in ('HELPFUL','UNHELPFUL')`),
  ],
);

export type AiFeedbackLogRow = typeof aiFeedbackLog.$inferSelect;

// -----------------------------------------------------------------------------
// Phase 10C/10D/10E: automation + MCP foundation.
//
// automation_service_credential: machine/service identities for trusted
// first-party automation (n8n). Only a strong keyed hash of the raw token is
// ever stored; the raw token is returned exactly once at creation and lives
// in n8n's encrypted credential store. Scopes are a bounded capability list;
// an endpoint's organization/entity checks always remain the final gate.
// See docs/premium/PHASE10_AUTOMATION_MCP_HANDOFF.md.
// -----------------------------------------------------------------------------
export const automationServiceCredential = pgTable(
  "automation_service_credential",
  {
    id: text("id").primaryKey().$defaultFn(id),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    organizationId: text("organization_id"),
    scopes: jsonb("scopes").$type<string[]>().notNull(),
    status: text("status").notNull().default("ACTIVE"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("automation_service_credential_token_hash_unique").on(table.tokenHash),
    index("automation_service_credential_org_idx").on(table.organizationId, table.status),
    check("automation_service_credential_status_check", sql`${table.status} in ('ACTIVE','REVOKED')`),
  ],
);

export type AutomationServiceCredentialRow = typeof automationServiceCredential.$inferSelect;

/**
 * automation_execution: business-level automation executions. Distinct from
 * outbox_event — the outbox is delivery/retry infrastructure; this table
 * records the logical automation request (allowlisted workflow name,
 * idempotency key, status). The AUTOMATION_TRIGGER outbox payload carries only
 * { automationExecutionId }; every other fact is reloaded authoritatively.
 */
export const automationExecution = pgTable(
  "automation_execution",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id"),
    workflowName: text("workflow_name").notNull(),
    workflowVersion: integer("workflow_version").notNull().default(1),
    status: text("status").notNull().default("PENDING"),
    idempotencyKey: text("idempotency_key").notNull(),
    requestedByUserId: text("requested_by_user_id").references(() => user.id, { onDelete: "set null" }),
    referenceId: text("reference_id"),
    attemptCount: integer("attempt_count").notNull().default(0),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    externalExecutionId: text("external_execution_id"),
    resultCode: text("result_code"),
    safeError: text("safe_error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    claimedBy: text("claimed_by"),
  },
  (table) => [
    uniqueIndex("automation_execution_idempotency_key_unique").on(table.idempotencyKey),
    index("automation_execution_org_created_idx").on(table.organizationId, table.requestedAt),
    index("automation_execution_status_idx").on(table.status),
    check(
      "automation_execution_status_check",
      sql`${table.status} in ('PENDING','DISPATCHED','RUNNING','SUCCEEDED','FAILED','FAILED_TO_DISPATCH','WORKFLOW_FAILED')`,
    ),
    check("automation_execution_attempt_nonnegative", sql`${table.attemptCount} >= 0`),
    check("automation_execution_workflow_version_positive", sql`${table.workflowVersion} > 0`),
  ],
);

export type AutomationExecutionRow = typeof automationExecution.$inferSelect;

export const contactMessages = pgTable(
  "contact_messages",
  {
    id: text("id").primaryKey().$defaultFn(id),
    name: text("name").notNull(),
    email: text("email").notNull(),
    subject: text("subject").notNull(),
    message: text("message").notNull(),
    status: text("status").notNull().default("new"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("contact_status_idx").on(table.status),
    check("contact_status_check", sql`${table.status} in ('new','read','closed')`),
  ],
);

export const newsletterSubscriptions = pgTable(
  "newsletter_subscriptions",
  {
    id: text("id").primaryKey().$defaultFn(id),
    email: text("email").notNull(),
    locale: text("locale").notNull().default("fr"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [uniqueIndex("newsletter_email_unique").on(table.email)],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: text("id").primaryKey().$defaultFn(id),
    actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("audit_actor_idx").on(table.actorUserId),
    index("audit_logs_created_at_idx").on(table.createdAt),
  ],
);

export const liveSessions = pgTable(
  "live_sessions",
  {
    id: text("id").primaryKey().$defaultFn(id),
    titleFr: text("title_fr").notNull(),
    titleAr: text("title_ar").notNull(),
    descriptionFr: text("description_fr"),
    descriptionAr: text("description_ar"),
    provider: text("provider").notNull(),
    externalMeetingUrl: text("external_meeting_url").notNull(),
    embedMode: text("embed_mode").notNull(),
    scope: text("scope").notNull(),
    courseId: text("course_id").references(() => courses.id, { onDelete: "set null" }),
    status: text("status").notNull().default("SCHEDULED"),
    scheduledStartAt: timestamp("scheduled_start_at", { withTimezone: true }).notNull(),
    durationMinutes: integer("duration_minutes").notNull().default(60),
    isBroadcastPushed: boolean("is_broadcast_pushed").notNull().default(false),
    speakerName: text("speaker_name"),
    category: text("category").notNull().default("EDUCATION_INCLUSIVE"),
    replayUrl: text("replay_url"),
    createdById: text("created_by_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    check("live_sessions_provider_check", sql`${table.provider} in ('GOOGLE_MEET','JITSI','ZOOM','MICROSOFT_TEAMS','CUSTOM_EMBED')`),
    check("live_sessions_embed_mode_check", sql`${table.embedMode} in ('IFRAME_EMBED','PORTAL_LAUNCH')`),
    check("live_sessions_scope_check", sql`${table.scope} in ('GLOBAL_WEBINAR','COURSE_SPECIFIC')`),
    check("live_sessions_status_check", sql`${table.status} in ('SCHEDULED','LIVE_NOW','ENDED','CANCELLED')`),
    check("live_sessions_duration_positive", sql`${table.durationMinutes} > 0`),
    index("live_sessions_status_idx").on(table.status),
    index("live_sessions_scheduled_start_idx").on(table.scheduledStartAt),
    index("live_sessions_scope_idx").on(table.scope),
    index("live_sessions_course_idx").on(table.courseId),
    index("live_sessions_broadcast_pushed_idx").on(table.isBroadcastPushed),
    index("live_sessions_category_idx").on(table.category),
  ],
);

export const liveAttendances = pgTable(
  "live_attendances",
  {
    id: text("id").primaryKey().$defaultFn(id),
    sessionId: text("session_id")
      .notNull()
      .references(() => liveSessions.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().$defaultFn(now),
    userAgent: text("user_agent"),
  },
  (table) => [
    uniqueIndex("live_attendances_session_user_unique").on(table.sessionId, table.userId),
    index("live_attendances_session_idx").on(table.sessionId),
    index("live_attendances_user_idx").on(table.userId),
    index("live_attendances_joined_at_idx").on(table.joinedAt),
  ],
);

// -----------------------------------------------------------------------------
// Inclusive Classroom & Institutional Tripartite Tables
// Enseignant ("Ma classe inclusive") ⇄ Établissement ⇄ Spécialiste ⇄ Admin
// -----------------------------------------------------------------------------

export const teacherClassrooms = pgTable(
  "teacher_classrooms",
  {
    id: text("id").primaryKey().$defaultFn(id),
    teacherUserId: text("teacher_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    className: text("class_name").notNull(),
    palettePreset: text("palette_preset").notNull().default("Classique"),
    customColorsJson: jsonb("custom_colors_json").$type<Record<string, string>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("teacher_classrooms_teacher_idx").on(table.teacherUserId),
  ],
);

export const teacherClassroomStudents = pgTable(
  "teacher_classroom_students",
  {
    id: text("id").primaryKey().$defaultFn(id),
    classroomId: text("classroom_id")
      .notNull()
      .references(() => teacherClassrooms.id, { onDelete: "cascade" }),
    teacherUserId: text("teacher_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    displayName: text("display_name").notNull(),
    difficulties: jsonb("difficulties").notNull().$type<string[]>().default(sql`'[]'::jsonb`),
    adaptations: jsonb("adaptations").notNull().$type<string[]>().default(sql`'[]'::jsonb`),
    personalNote: text("personal_note").notNull().default(""),
    downloadStatus: text("download_status").notNull().default("A_TELECHARGER"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("teacher_classroom_students_classroom_idx").on(table.classroomId),
    index("teacher_classroom_students_teacher_idx").on(table.teacherUserId),
  ],
);

export const teacherEvaluations = pgTable(
  "teacher_evaluations",
  {
    id: text("id").primaryKey().$defaultFn(id),
    classroomId: text("classroom_id")
      .notNull()
      .references(() => teacherClassrooms.id, { onDelete: "cascade" }),
    teacherUserId: text("teacher_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    durationMinutes: integer("duration_minutes").notNull().default(30),
    questionsJson: jsonb("questions_json").notNull().$type<Array<{
      full: string;
      simple: string;
      icon: string;
    }>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("teacher_evaluations_classroom_idx").on(table.classroomId),
    index("teacher_evaluations_teacher_idx").on(table.teacherUserId),
  ],
);

export const partnerEstablishments = pgTable(
  "partner_establishments",
  {
    id: text("id").primaryKey().$defaultFn(id),
    managerUserId: text("manager_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    level: text("level").notNull().default("Collège"),
    region: text("region").notNull().default("Tunis"),
    studentCount: integer("student_count").notNull().default(0),
    needsBreakdownJson: jsonb("needs_breakdown_json").notNull().$type<Record<string, number>>().default(sql`'{"dys":0,"tdah":0,"vis":0,"aud":0,"tsa":0,"comp":0}'::jsonb`),
    existingResourcesJson: jsonb("existing_resources_json").notNull().$type<string[]>().default(sql`'[]'::jsonb`),
    constraintsJson: jsonb("constraints_json").notNull().$type<string[]>().default(sql`'[]'::jsonb`),
    partnershipStage: integer("partnership_stage").notNull().default(2),
    conventionSignedAt: timestamp("convention_signed_at", { withTimezone: true }),
    selfEvalAnswersJson: jsonb("self_eval_answers_json").$type<Record<string, number>>(),
    selfEvalScorePercent: integer("self_eval_score_percent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("partner_establishments_manager_idx").on(table.managerUserId),
    index("partner_establishments_region_idx").on(table.region),
  ],
);

export const establishmentEventRegistrations = pgTable(
  "establishment_event_registrations",
  {
    id: text("id").primaryKey().$defaultFn(id),
    establishmentId: text("establishment_id")
      .notNull()
      .references(() => partnerEstablishments.id, { onDelete: "cascade" }),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull().default("EVENT"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("establishment_event_reg_unique").on(table.establishmentId, table.eventId),
    index("establishment_event_reg_est_idx").on(table.establishmentId),
  ],
);

export const establishmentServiceRequests = pgTable(
  "establishment_service_requests",
  {
    id: text("id").primaryKey().$defaultFn(id),
    referenceCode: text("reference_code").notNull(),
    establishmentId: text("establishment_id")
      .notNull()
      .references(() => partnerEstablishments.id, { onDelete: "cascade" }),
    assignedSpecialistUserId: text("assigned_specialist_user_id")
      .references(() => user.id, { onDelete: "set null" }),
    serviceType: text("service_type").notNull(),
    urgency: text("urgency").notNull().default("Normale"),
    concernedCount: integer("concerned_count").notNull().default(1),
    situationDescription: text("situation_description").notNull(),
    stage: integer("stage").notNull().default(0),
    scheduledRdvJson: jsonb("scheduled_rdv_json").$type<{ d: string; h: string; mo: string }>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("establishment_service_requests_code_unique").on(table.referenceCode),
    index("establishment_service_requests_est_idx").on(table.establishmentId),
    index("establishment_service_requests_specialist_idx").on(table.assignedSpecialistUserId),
    index("establishment_service_requests_stage_idx").on(table.stage),
  ],
);

export const serviceRequestMessages = pgTable(
  "service_request_messages",
  {
    id: text("id").primaryKey().$defaultFn(id),
    requestId: text("request_id")
      .notNull()
      .references(() => establishmentServiceRequests.id, { onDelete: "cascade" }),
    senderRole: text("sender_role").notNull(),
    senderName: text("sender_name").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("service_request_messages_request_idx").on(table.requestId, table.createdAt),
  ],
);

export const specialistClassroomTips = pgTable(
  "specialist_classroom_tips",
  {
    id: text("id").primaryKey().$defaultFn(id),
    authorSpecialistUserId: text("author_specialist_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    authorName: text("author_name").notNull(),
    difficultyKey: text("difficulty_key").notNull(),
    situationTitle: text("situation_title").notNull(),
    whatToDo: text("what_to_do").notNull(),
    whatToAvoid: text("what_to_avoid").notNull(),
    isPublished: boolean("is_published").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("specialist_classroom_tips_diff_idx").on(table.difficultyKey, table.isPublished),
    index("specialist_classroom_tips_author_idx").on(table.authorSpecialistUserId),
  ],
);

export type LiveSessionProvider = "GOOGLE_MEET" | "JITSI" | "ZOOM" | "MICROSOFT_TEAMS" | "CUSTOM_EMBED";
export type LiveSessionEmbedMode = "IFRAME_EMBED" | "PORTAL_LAUNCH";
export type LiveSessionScope = "GLOBAL_WEBINAR" | "COURSE_SPECIFIC";
export type LiveSessionStatus = "SCHEDULED" | "LIVE_NOW" | "ENDED" | "CANCELLED";

export type LiveSessionRow = typeof liveSessions.$inferSelect;
export type LiveAttendanceRow = typeof liveAttendances.$inferSelect;

export type DbUser = typeof user.$inferSelect;
export type PersonaMembershipRow = typeof personaMembership.$inferSelect;
export type OrganizationRow = typeof organization.$inferSelect;
export type OrganizationMembershipRow = typeof organizationMembership.$inferSelect;
export type ParentStudentLinkRow = typeof parentStudentLink.$inferSelect;
export type ParentLinkInvitationRow = typeof parentLinkInvitation.$inferSelect;
export type AvsStudentAssignmentRow = typeof avsStudentAssignment.$inferSelect;
export type SpecialistStudentAssignmentRow = typeof specialistStudentAssignment.$inferSelect;
export type TeacherCourseAssignmentRow = typeof teacherCourseAssignment.$inferSelect;
export type CohortRow = typeof cohort.$inferSelect;
export type CohortMembershipRow = typeof cohortMembership.$inferSelect;
export type CrmPipelineRow = typeof crmPipeline.$inferSelect;
export type CrmPipelineStageRow = typeof crmPipelineStage.$inferSelect;
export type CrmContactRow = typeof crmContact.$inferSelect;
export type CrmTagRow = typeof crmTag.$inferSelect;
export type CrmContactNoteRow = typeof crmContactNote.$inferSelect;
export type CrmContactActivityRow = typeof crmContactActivity.$inferSelect;
export type AppointmentRow = typeof appointment.$inferSelect;
export type AppointmentEventRow = typeof appointmentEvent.$inferSelect;
export type AssessmentRow = typeof assessment.$inferSelect;
export type AdmissionRow = typeof admission.$inferSelect;
export type CourseRow = typeof courses.$inferSelect;
export type LearningAssessmentRow = typeof learningAssessment.$inferSelect;
export type LearningQuestionRow = typeof learningQuestion.$inferSelect;
export type LearningQuestionOptionRow = typeof learningQuestionOption.$inferSelect;
export type LearningAttemptRow = typeof learningAttempt.$inferSelect;
export type LearningAnswerRow = typeof learningAnswer.$inferSelect;
export type CourseDiscussionPostRow = typeof courseDiscussionPosts.$inferSelect;
export type ResourceRow = typeof resources.$inferSelect;
export type WebinarRow = typeof webinars.$inferSelect;
export type WebinarRegistrationRow = typeof webinarRegistrations.$inferSelect;
export type NewsPostRow = typeof newsPosts.$inferSelect;
export type KnowledgeDocumentRow = typeof knowledgeDocument.$inferSelect;
export type KnowledgeChunkRow = typeof knowledgeChunk.$inferSelect;
export type AiConversationRow = typeof aiConversation.$inferSelect;
export type AiMessageRow = typeof aiMessage.$inferSelect;
export type AiToolExecutionRow = typeof aiToolExecution.$inferSelect;
export type AiUsageLogRow = typeof aiUsageLog.$inferSelect;
export type PointsLedgerRow = typeof pointsLedger.$inferSelect;
export type RewardItemRow = typeof rewardItem.$inferSelect;
export type RewardRedemptionRow = typeof rewardRedemption.$inferSelect;
export type ReferralCodeRow = typeof referralCode.$inferSelect;
export type ReferralConversionRow = typeof referralConversion.$inferSelect;
export type BroadcastNotificationRow = typeof broadcastNotification.$inferSelect;
export type CareConversationRow = typeof careConversation.$inferSelect;
export type CareConversationParticipantRow = typeof careConversationParticipant.$inferSelect;
export type CareMessageRow = typeof careMessage.$inferSelect;
export type SpecialistSessionNoteRow = typeof specialistSessionNote.$inferSelect;
export type CareDocumentRow = typeof careDocument.$inferSelect;
export type CareAccessLogRow = typeof careAccessLog.$inferSelect;
export type CareNotificationPreferenceRow = typeof careNotificationPreference.$inferSelect;
export type AvsProfileRow = typeof avsProfiles.$inferSelect;
export type PractitionerProfileRow = AvsProfileRow;
export type PractitionerAvailabilityRuleRow = typeof practitionerAvailabilityRule.$inferSelect;
export type PractitionerAvailabilityExceptionRow = typeof practitionerAvailabilityException.$inferSelect;
export type AvsBookingRequestRow = typeof avsBookingRequests.$inferSelect;
export type PractitionerPromotionRow = typeof practitionerPromotions.$inferSelect;
export type VideoAssetRow = typeof videoAssets.$inferSelect;
export type VideoAssetInsert = typeof videoAssets.$inferInsert;

export type TeacherClassroomRow = typeof teacherClassrooms.$inferSelect;
export type TeacherClassroomStudentRow = typeof teacherClassroomStudents.$inferSelect;
export type TeacherEvaluationRow = typeof teacherEvaluations.$inferSelect;
export type NewTeacherEvaluation = typeof teacherEvaluations.$inferInsert;
export type PartnerEstablishmentRow = typeof partnerEstablishments.$inferSelect;
export type EstablishmentEventRegistrationRow = typeof establishmentEventRegistrations.$inferSelect;
export type NewEstablishmentEventRegistration = typeof establishmentEventRegistrations.$inferInsert;
export type EstablishmentServiceRequestRow = typeof establishmentServiceRequests.$inferSelect;
export type ServiceRequestMessageRow = typeof serviceRequestMessages.$inferSelect;
export type SpecialistClassroomTipRow = typeof specialistClassroomTips.$inferSelect;
export type AvsCertificationsLogRow = typeof avsCertificationsLog.$inferSelect;

// =============================================================================
// LEARNING EXPERIENCE UPGRADE (ADDITIVE COGNITIVE SCIENCE & RETRIEVAL ENGINE)
// =============================================================================

export const lessonChapters = pgTable(
  "lesson_chapters",
  {
    id: text("id").primaryKey().$defaultFn(id),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    titleFr: text("title_fr").notNull(),
    titleAr: text("title_ar").notNull(),
    startSeconds: integer("start_seconds").notNull().default(0),
    position: integer("position").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("lesson_chapters_lesson_idx").on(table.lessonId, table.startSeconds),
    check("lesson_chapters_seconds_positive", sql`${table.startSeconds} >= 0`),
  ]
);

export const lessonTranscripts = pgTable(
  "lesson_transcripts",
  {
    id: text("id").primaryKey().$defaultFn(id),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    language: text("language").notNull().default("fr"),
    cues: jsonb("cues").$type<{ start: number; end: number; text: string }[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("lesson_transcripts_lesson_lang_unique").on(table.lessonId, table.language),
  ]
);

export const lessonTakeaways = pgTable(
  "lesson_takeaways",
  {
    id: text("id").primaryKey().$defaultFn(id),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    titleFr: text("title_fr").notNull(),
    titleAr: text("title_ar").notNull(),
    summaryFr: text("summary_fr").notNull(),
    summaryAr: text("summary_ar").notNull(),
    timestampSeconds: integer("timestamp_seconds").notNull().default(0),
    position: integer("position").notNull().default(1),
    isDraft: boolean("is_draft").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("lesson_takeaways_lesson_idx").on(table.lessonId, table.position),
  ]
);

export const lessonPersonalNotes = pgTable(
  "lesson_personal_notes",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    timestampSeconds: integer("timestamp_seconds").notNull().default(0),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("lesson_notes_user_lesson_idx").on(table.userId, table.lessonId),
  ]
);

export const lessonFlashcards = pgTable(
  "lesson_flashcards",
  {
    id: text("id").primaryKey().$defaultFn(id),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    conceptFr: text("concept_fr").notNull(),
    conceptAr: text("concept_ar").notNull(),
    definitionFr: text("definition_fr").notNull(),
    definitionAr: text("definition_ar").notNull(),
    contextScenarioFr: text("context_scenario_fr"),
    contextScenarioAr: text("context_scenario_ar"),
    position: integer("position").notNull().default(1),
    isDraft: boolean("is_draft").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("lesson_flashcards_lesson_idx").on(table.lessonId),
  ]
);

export const learnerFlashcardReviews = pgTable(
  "learner_flashcard_reviews",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    cardId: text("card_id")
      .notNull()
      .references(() => lessonFlashcards.id, { onDelete: "cascade" }),
    easeFactor: real("ease_factor").notNull().default(2.5),
    intervalDays: integer("interval_days").notNull().default(0),
    repetitionCount: integer("repetition_count").notNull().default(0),
    nextReviewDate: timestamp("next_review_date", { withTimezone: true }).notNull().$defaultFn(now),
    lastReviewedAt: timestamp("last_reviewed_at", { withTimezone: true }),
    lastGrade: integer("last_grade"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("learner_card_unique").on(table.userId, table.cardId),
    index("learner_reviews_due_idx").on(table.userId, table.nextReviewDate),
  ]
);

export const lessonPracticeActions = pgTable(
  "lesson_practice_actions",
  {
    id: text("id").primaryKey().$defaultFn(id),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    titleFr: text("title_fr").notNull(),
    titleAr: text("title_ar").notNull(),
    instructionsFr: text("instructions_fr").notNull(),
    instructionsAr: text("instructions_ar").notNull(),
    isDraft: boolean("is_draft").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("lesson_practice_lesson_idx").on(table.lessonId),
  ]
);

export const learnerPracticeLogs = pgTable(
  "learner_practice_logs",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    practiceActionId: text("practice_action_id")
      .notNull()
      .references(() => lessonPracticeActions.id, { onDelete: "cascade" }),
    triedIt: boolean("tried_it").notNull().default(false),
    reflectionNote: text("reflection_note"),
    loggedAt: timestamp("logged_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("learner_practice_unique").on(table.userId, table.practiceActionId),
  ]
);

export const lessonQuizQuestions = pgTable(
  "lesson_quiz_questions",
  {
    id: text("id").primaryKey().$defaultFn(id),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    promptFr: text("prompt_fr").notNull(),
    promptAr: text("prompt_ar").notNull(),
    type: text("type").notNull().default("SINGLE_CHOICE"),
    options: jsonb("options").$type<{ id: string; textFr: string; textAr: string }[]>().notNull(),
    correctOptionIds: jsonb("correct_option_ids").$type<string[]>().notNull(),
    explanationFr: text("explanation_fr").notNull(),
    explanationAr: text("explanation_ar").notNull(),
    timestampSeconds: integer("timestamp_seconds"),
    position: integer("position").notNull().default(1),
    isDraft: boolean("is_draft").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("lesson_quiz_questions_lesson_idx").on(table.lessonId, table.position),
  ]
);

export const learnerQuizAttempts = pgTable(
  "learner_quiz_attempts",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    scorePercentage: integer("score_percentage").notNull(),
    passed: boolean("passed").notNull(),
    answers: jsonb("answers").$type<{ questionId: string; selectedOptionIds: string[]; correct: boolean }[]>().notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("learner_quiz_attempts_user_lesson_idx").on(table.userId, table.lessonId),
  ]
);

export type LessonChapterRow = typeof lessonChapters.$inferSelect;
export type LessonTranscriptRow = typeof lessonTranscripts.$inferSelect;
export type LessonTakeawayRow = typeof lessonTakeaways.$inferSelect;
export type LessonPersonalNoteRow = typeof lessonPersonalNotes.$inferSelect;
export type LessonFlashcardRow = typeof lessonFlashcards.$inferSelect;
export type LearnerFlashcardReviewRow = typeof learnerFlashcardReviews.$inferSelect;
export type LessonPracticeActionRow = typeof lessonPracticeActions.$inferSelect;
export type LearnerPracticeLogRow = typeof learnerPracticeLogs.$inferSelect;
export type LessonQuizQuestionRow = typeof lessonQuizQuestions.$inferSelect;
export type LearnerQuizAttemptRow = typeof learnerQuizAttempts.$inferSelect;

export const appStorageFiles = pgTable(
  "app_storage_files",
  {
    id: text("id").primaryKey().$defaultFn(id),
    objectKey: text("object_key").notNull(),
    category: text("category").notNull().default("general"),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull().default("application/octet-stream"),
    fileSize: bigint("file_size", { mode: "number" }).notNull().default(0),
    data: bytea("data").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("app_storage_files_object_key_unique").on(table.objectKey),
    index("app_storage_files_category_idx").on(table.category),
    index("app_storage_files_created_at_idx").on(table.createdAt),
  ]
);

export const appStorageChunks = pgTable(
  "app_storage_chunks",
  {
    id: text("id").primaryKey().$defaultFn(id),
    uploadId: text("upload_id").notNull(),
    chunkIndex: integer("chunk_index").notNull(),
    totalChunks: integer("total_chunks").notNull(),
    data: bytea("data").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("app_storage_chunks_upload_idx").on(table.uploadId, table.chunkIndex),
  ]
);

export type AppStorageFileRow = typeof appStorageFiles.$inferSelect;
export type AppStorageChunkRow = typeof appStorageChunks.$inferSelect;

// -----------------------------------------------------------------------------
// Phase 12: Advanced CRM — organization-scoped automation rules & runs, and
// organization-scoped WhatsApp broadcasts & recipients.
// -----------------------------------------------------------------------------

export const crmAutomationRule = pgTable(
  "crm_automation_rule",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    triggerEventType: text("trigger_event_type").notNull(),
    conditionStageId: text("condition_stage_id"),
    conditionTagId: text("condition_tag_id"),
    actionType: text("action_type").notNull(),
    templateId: text("template_id"),
    templateLanguage: text("template_language"),
    parameterMode: text("parameter_mode").notNull().default("NONE"),
    targetTagId: text("target_tag_id"),
    status: text("status").notNull().default("DRAFT"),
    createdByUserId: text("created_by_user_id").references(() => user.id, { onDelete: "set null" }),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    lastTriggeredAt: timestamp("last_triggered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    foreignKey({
      name: "crm_automation_rule_stage_org_fk",
      columns: [table.conditionStageId, table.organizationId],
      foreignColumns: [crmPipelineStage.id, crmPipelineStage.organizationId],
    }),
    foreignKey({
      name: "crm_automation_rule_cond_tag_org_fk",
      columns: [table.conditionTagId, table.organizationId],
      foreignColumns: [crmTag.id, crmTag.organizationId],
    }),
    foreignKey({
      name: "crm_automation_rule_template_org_fk",
      columns: [table.templateId, table.organizationId],
      foreignColumns: [whatsappTemplate.id, whatsappTemplate.organizationId],
    }),
    foreignKey({
      name: "crm_automation_rule_target_tag_org_fk",
      columns: [table.targetTagId, table.organizationId],
      foreignColumns: [crmTag.id, crmTag.organizationId],
    }),
    uniqueIndex("crm_automation_rule_id_org_unique").on(table.id, table.organizationId),
    index("crm_automation_rule_org_trigger_status_idx").on(table.organizationId, table.triggerEventType, table.status),
    index("crm_automation_rule_org_created_idx").on(table.organizationId, table.createdAt),
    check(
      "crm_automation_rule_trigger_check",
      sql`${table.triggerEventType} in ('CONTACT_CREATED','STAGE_CHANGED','TAG_ATTACHED','APPOINTMENT_CREATED','ASSESSMENT_COMPLETED','ADMISSION_ACCEPTED','ADMISSION_REJECTED')`,
    ),
    check("crm_automation_rule_action_check", sql`${table.actionType} in ('SEND_WHATSAPP_TEMPLATE','ATTACH_TAG')`),
    check("crm_automation_rule_param_mode_check", sql`${table.parameterMode} in ('NONE','CONTACT_FIRST_NAME','CONTACT_FULL_NAME')`),
    check("crm_automation_rule_status_check", sql`${table.status} in ('DRAFT','ACTIVE','PAUSED')`),
  ],
);

export const crmAutomationRun = pgTable(
  "crm_automation_run",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    ruleId: text("rule_id").notNull(),
    contactId: text("contact_id").notNull(),
    triggerEventType: text("trigger_event_type").notNull(),
    triggerEventKey: text("trigger_event_key").notNull(),
    status: text("status").notNull().default("QUEUED"),
    skipReason: text("skip_reason"),
    whatsappMessageId: text("whatsapp_message_id").references(() => whatsappMessage.id, { onDelete: "set null" }),
    lastErrorCode: text("last_error_code"),
    lastErrorMessage: text("last_error_message"),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    foreignKey({
      name: "crm_automation_run_rule_org_fk",
      columns: [table.ruleId, table.organizationId],
      foreignColumns: [crmAutomationRule.id, crmAutomationRule.organizationId],
    }),
    foreignKey({
      name: "crm_automation_run_contact_org_fk",
      columns: [table.contactId, table.organizationId],
      foreignColumns: [crmContact.id, crmContact.organizationId],
    }),
    uniqueIndex("crm_automation_run_rule_event_unique").on(table.ruleId, table.triggerEventKey),
    index("crm_automation_run_org_created_idx").on(table.organizationId, table.createdAt),
    index("crm_automation_run_wa_msg_idx")
      .on(table.whatsappMessageId)
      .where(sql`${table.whatsappMessageId} is not null`),
    check("crm_automation_run_status_check", sql`${table.status} in ('QUEUED','SUCCEEDED','SKIPPED','FAILED')`),
  ],
);

export const crmBroadcast = pgTable(
  "crm_broadcast",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    templateId: text("template_id").notNull(),
    templateName: text("template_name").notNull(),
    templateLanguage: text("template_language").notNull(),
    parameterMode: text("parameter_mode").notNull().default("NONE"),
    segmentFilter: jsonb("segment_filter").$type<{ stageId?: string; tagId?: string }>().notNull().default({}),
    status: text("status").notNull().default("QUEUED"),
    totalTargeted: integer("total_targeted").notNull().default(0),
    skippedNoConsent: integer("skipped_no_consent").notNull().default(0),
    skippedSuppressedOrOptOut: integer("skipped_suppressed_or_opt_out").notNull().default(0),
    skippedInvalidPhone: integer("skipped_invalid_phone").notNull().default(0),
    skippedDuplicatePhone: integer("skipped_duplicate_phone").notNull().default(0),
    dailyWindowKey: text("daily_window_key").notNull(),
    localRequestId: text("local_request_id"),
    createdByUserId: text("created_by_user_id").references(() => user.id, { onDelete: "set null" }),
    queuedAt: timestamp("queued_at", { withTimezone: true }).notNull().$defaultFn(now),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    foreignKey({
      name: "crm_broadcast_template_org_fk",
      columns: [table.templateId, table.organizationId],
      foreignColumns: [whatsappTemplate.id, whatsappTemplate.organizationId],
    }),
    uniqueIndex("crm_broadcast_id_org_unique").on(table.id, table.organizationId),
    uniqueIndex("crm_broadcast_org_request_unique")
      .on(table.organizationId, table.localRequestId)
      .where(sql`${table.localRequestId} is not null`),
    index("crm_broadcast_org_created_idx").on(table.organizationId, table.createdAt),
    index("crm_broadcast_org_window_idx").on(table.organizationId, table.dailyWindowKey),
    check("crm_broadcast_param_mode_check", sql`${table.parameterMode} in ('NONE','CONTACT_FIRST_NAME','CONTACT_FULL_NAME')`),
    check(
      "crm_broadcast_status_check",
      sql`${table.status} in ('QUEUED','PROCESSING','COMPLETED','PARTIAL_FAILURE','CANCELLED')`,
    ),
    check(
      "crm_broadcast_counts_nonnegative",
      sql`${table.totalTargeted} >= 0 and ${table.skippedNoConsent} >= 0 and ${table.skippedSuppressedOrOptOut} >= 0 and ${table.skippedInvalidPhone} >= 0 and ${table.skippedDuplicatePhone} >= 0`,
    ),
  ],
);

export const crmBroadcastRecipient = pgTable(
  "crm_broadcast_recipient",
  {
    id: text("id").primaryKey().$defaultFn(id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    broadcastId: text("broadcast_id").notNull(),
    contactId: text("contact_id").notNull(),
    normalizedPhone: text("normalized_phone").notNull(),
    whatsappMessageId: text("whatsapp_message_id").references(() => whatsappMessage.id, { onDelete: "set null" }),
    status: text("status").notNull().default("QUEUED"),
    skipOrErrorCode: text("skip_or_error_code"),
    skipOrErrorMessage: text("skip_or_error_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    foreignKey({
      name: "crm_broadcast_recipient_broadcast_org_fk",
      columns: [table.broadcastId, table.organizationId],
      foreignColumns: [crmBroadcast.id, crmBroadcast.organizationId],
    }),
    foreignKey({
      name: "crm_broadcast_recipient_contact_org_fk",
      columns: [table.contactId, table.organizationId],
      foreignColumns: [crmContact.id, crmContact.organizationId],
    }),
    uniqueIndex("crm_broadcast_recipient_broadcast_contact_unique").on(table.broadcastId, table.contactId),
    uniqueIndex("crm_broadcast_recipient_broadcast_phone_unique").on(table.broadcastId, table.normalizedPhone),
    index("crm_broadcast_recipient_wa_msg_idx")
      .on(table.whatsappMessageId)
      .where(sql`${table.whatsappMessageId} is not null`),
    check(
      "crm_broadcast_recipient_status_check",
      sql`${table.status} in ('QUEUED','SENT','DELIVERED','READ','FAILED','SKIPPED')`,
    ),
  ],
);

export type CrmAutomationRuleRow = typeof crmAutomationRule.$inferSelect;
export type CrmAutomationRunRow = typeof crmAutomationRun.$inferSelect;
export type CrmBroadcastRow = typeof crmBroadcast.$inferSelect;
export type CrmBroadcastRecipientRow = typeof crmBroadcastRecipient.$inferSelect;

export const adminStaffRole = pgTable(
  "admin_staff_role",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    grantedBy: text("granted_by").references(() => user.id, { onDelete: "set null" }),
    grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    primaryKey({ name: "admin_staff_role_pkey", columns: [table.userId, table.role] }),
    index("admin_staff_role_role_idx").on(table.role),
    check(
      "admin_staff_role_role_check",
      sql`${table.role} in ('VERIFICATION','FINANCE','SUPPORT','CONTENT')`,
    ),
  ],
);

export type AdminStaffRoleRow = typeof adminStaffRole.$inferSelect;

// -----------------------------------------------------------------------------
// Phase 2: Professional Tracks, Roadmap, Track Exam & Practical Hours
// -----------------------------------------------------------------------------

export const track = pgTable(
  "track",
  {
    id: text("id").primaryKey().$defaultFn(id),
    slug: text("slug").notNull(),
    field: text("field").notNull(),
    specialistCategory: text("specialist_category"),
    titleFr: text("title_fr").notNull(),
    titleAr: text("title_ar").notNull(),
    summaryFr: text("summary_fr").notNull().default(""),
    summaryAr: text("summary_ar").notNull().default(""),
    optionalCoursesRequiredCount: integer("optional_courses_required_count").notNull().default(0),
    practicalHoursRequired: integer("practical_hours_required").notNull().default(0),
    status: text("status").notNull().default("DRAFT"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("track_slug_unique").on(table.slug),
    index("track_status_field_idx").on(table.status, table.field, table.updatedAt),
    check("track_field_check", sql`${table.field} in ('AVS','SPECIALIST')`),
    check(
      "track_specialist_category_check",
      sql`(${table.field} = 'AVS' and ${table.specialistCategory} is null) or (${table.field} = 'SPECIALIST')`,
    ),
    check(
      "track_optional_count_check",
      sql`${table.optionalCoursesRequiredCount} >= 0 and ${table.optionalCoursesRequiredCount} <= 50`,
    ),
    check(
      "track_practical_hours_check",
      sql`${table.practicalHoursRequired} >= 0 and ${table.practicalHoursRequired} <= 2000`,
    ),
    check("track_status_check", sql`${table.status} in ('DRAFT','PUBLISHED','ARCHIVED')`),
    check("track_slug_length_check", sql`char_length(btrim(${table.slug})) between 2 and 120`),
    check("track_title_fr_length_check", sql`char_length(btrim(${table.titleFr})) between 2 and 200`),
    check("track_title_ar_length_check", sql`char_length(btrim(${table.titleAr})) between 2 and 200`),
  ],
);

export const trackItem = pgTable(
  "track_item",
  {
    id: text("id").primaryKey().$defaultFn(id),
    trackId: text("track_id")
      .notNull()
      .references(() => track.id, { onDelete: "cascade" }),
    courseId: text("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    position: integer("position").notNull(),
    minScore: integer("min_score").notNull().default(70),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("track_item_track_course_unique").on(table.trackId, table.courseId),
    index("track_item_track_position_idx").on(table.trackId, table.position),
    index("track_item_course_idx").on(table.courseId),
    check("track_item_kind_check", sql`${table.kind} in ('REQUIRED','OPTIONAL')`),
    check("track_item_position_check", sql`${table.position} >= 1 and ${table.position} <= 200`),
    check("track_item_min_score_check", sql`${table.minScore} between 0 and 100`),
  ],
);

export const trackEnrollment = pgTable(
  "track_enrollment",
  {
    id: text("id").primaryKey().$defaultFn(id),
    trackId: text("track_id")
      .notNull()
      .references(() => track.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("ACTIVE"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().$defaultFn(now),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("track_enrollment_track_user_unique").on(table.trackId, table.userId),
    index("track_enrollment_user_status_idx").on(table.userId, table.status),
    index("track_enrollment_track_status_idx").on(table.trackId, table.status),
    check("track_enrollment_status_check", sql`${table.status} in ('ACTIVE','COMPLETED','LEFT')`),
    check(
      "track_enrollment_completed_at_check",
      sql`(${table.status} = 'COMPLETED' and ${table.completedAt} is not null) or (${table.status} <> 'COMPLETED')`,
    ),
  ],
);

export const trackExam = pgTable(
  "track_exam",
  {
    id: text("id").primaryKey().$defaultFn(id),
    trackId: text("track_id")
      .notNull()
      .references(() => track.id, { onDelete: "cascade" }),
    assessmentId: text("assessment_id")
      .notNull()
      .references(() => learningAssessment.id, { onDelete: "restrict" }),
    minScore: integer("min_score").notNull().default(75),
    maxAttempts: integer("max_attempts").notNull().default(3),
    cooldownHours: integer("cooldown_hours").notNull().default(24),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("track_exam_track_unique").on(table.trackId),
    index("track_exam_assessment_idx").on(table.assessmentId),
    check("track_exam_min_score_check", sql`${table.minScore} between 0 and 100`),
    check("track_exam_max_attempts_check", sql`${table.maxAttempts} between 1 and 20`),
    check("track_exam_cooldown_hours_check", sql`${table.cooldownHours} between 0 and 720`),
  ],
);

export const trackExamAttempt = pgTable(
  "track_exam_attempt",
  {
    id: text("id").primaryKey().$defaultFn(id),
    trackExamId: text("track_exam_id")
      .notNull()
      .references(() => trackExam.id, { onDelete: "cascade" }),
    enrollmentId: text("enrollment_id")
      .notNull()
      .references(() => trackEnrollment.id, { onDelete: "cascade" }),
    attemptNumber: integer("attempt_number").notNull(),
    status: text("status").notNull().default("IN_PROGRESS"),
    score: integer("score"),
    rawPoints: integer("raw_points"),
    maxPoints: integer("max_points"),
    passed: boolean("passed"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().$defaultFn(now),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    answers: jsonb("answers").$type<Array<{ questionId: string; selectedOptionIds: string[]; pointsAwarded: number }>>(),
    cheatingDetected: boolean("cheating_detected").notNull().default(false),
  },
  (table) => [
    uniqueIndex("track_exam_attempt_enrollment_number_unique").on(table.enrollmentId, table.attemptNumber),
    uniqueIndex("track_exam_attempt_one_active_unique")
      .on(table.enrollmentId)
      .where(sql`${table.status} = 'IN_PROGRESS'`),
    index("track_exam_attempt_enrollment_finished_idx").on(table.enrollmentId, table.finishedAt),
    check("track_exam_attempt_number_check", sql`${table.attemptNumber} between 1 and 20`),
    check("track_exam_attempt_status_check", sql`${table.status} in ('IN_PROGRESS','GRADED','EXPIRED')`),
    check("track_exam_attempt_score_check", sql`${table.score} is null or ${table.score} between 0 and 100`),
    check("track_exam_attempt_raw_points_check", sql`${table.rawPoints} is null or ${table.rawPoints} >= 0`),
    check("track_exam_attempt_max_points_check", sql`${table.maxPoints} is null or ${table.maxPoints} > 0`),
  ],
);

export const practicalHoursLog = pgTable(
  "practical_hours_log",
  {
    id: text("id").primaryKey().$defaultFn(id),
    enrollmentId: text("enrollment_id")
      .notNull()
      .references(() => trackEnrollment.id, { onDelete: "cascade" }),
    workDate: date("work_date").notNull(),
    hours: numeric("hours", { precision: 4, scale: 2 }).notNull(),
    place: text("place").notNull(),
    supervisorName: text("supervisor_name").notNull(),
    supervisorEmail: text("supervisor_email"),
    establishmentId: text("establishment_id").references(() => organization.id, { onDelete: "set null" }),
    description: text("description").notNull().default(""),
    status: text("status").notNull().default("SUBMITTED"),
    confirmedVia: text("confirmed_via"),
    confirmedBy: text("confirmed_by"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    confirmationTokenHash: text("confirmation_token_hash"),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    tokenUsedAt: timestamp("token_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("practical_hours_log_token_hash_unique")
      .on(table.confirmationTokenHash)
      .where(sql`${table.confirmationTokenHash} is not null`),
    index("practical_hours_log_enrollment_status_idx").on(table.enrollmentId, table.status),
    index("practical_hours_log_enrollment_date_idx").on(table.enrollmentId, table.workDate),
    check("practical_hours_log_hours_check", sql`${table.hours} > 0 and ${table.hours} <= 12`),
    check("practical_hours_log_status_check", sql`${table.status} in ('SUBMITTED','CONFIRMED','REJECTED')`),
    check(
      "practical_hours_log_confirmed_via_check",
      sql`${table.confirmedVia} is null or ${table.confirmedVia} in ('ESTABLISHMENT_MANAGER','FREE_EMAIL')`,
    ),
    check("practical_hours_log_place_check", sql`char_length(btrim(${table.place})) between 2 and 200`),
    check(
      "practical_hours_log_supervisor_name_check",
      sql`char_length(btrim(${table.supervisorName})) between 2 and 160`,
    ),
    check(
      "practical_hours_log_supervisor_contact_check",
      sql`${table.supervisorEmail} is not null or ${table.establishmentId} is not null`,
    ),
  ],
);

export type TrackRow = typeof track.$inferSelect;
export type TrackItemRow = typeof trackItem.$inferSelect;
export type TrackEnrollmentRow = typeof trackEnrollment.$inferSelect;
export type TrackExamRow = typeof trackExam.$inferSelect;
export type TrackExamAttemptRow = typeof trackExamAttempt.$inferSelect;
export type PracticalHoursLogRow = typeof practicalHoursLog.$inferSelect;

// -----------------------------------------------------------------------------
// Phase 2 (Agent 16): Practitioner applications, private documents, levels,
// approvals, annual renewals, and reminder de-duplication.
// -----------------------------------------------------------------------------

export const practitionerApplication = pgTable(
  "practitioner_application",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    target: text("target").notNull(),
    specialistCategory: text("specialist_category"),
    path: text("path").notNull(),
    trackId: text("track_id"),
    status: text("status").notNull().default("DRAFT"),
    documentsStatus: text("documents_status").notNull().default("PENDING"),
    examStatus: text("exam_status").notNull().default("NOT_STARTED"),
    interviewStatus: text("interview_status").notNull().default("NOT_SCHEDULED"),
    equivalenceAssessmentId: text("equivalence_assessment_id").references(() => learningAssessment.id, {
      onDelete: "set null",
    }),
    examAttemptId: text("exam_attempt_id").references(() => learningAttempt.id, { onDelete: "set null" }),
    examScorePercent: integer("exam_score_percent"),
    examCheckedAt: timestamp("exam_checked_at", { withTimezone: true }),
    promotionId: text("promotion_id").references(() => practitionerPromotions.id, { onDelete: "set null" }),
    cityFr: text("city_fr"),
    cityAr: text("city_ar"),
    governorateFr: text("governorate_fr"),
    governorateAr: text("governorate_ar"),
    specialtyFr: text("specialty_fr"),
    specialtyAr: text("specialty_ar"),
    motivation: text("motivation"),
    equivalenceDiplomaTitle: text("equivalence_diploma_title"),
    equivalenceInstitution: text("equivalence_institution"),
    locale: text("locale").notNull().default("fr"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedBy: text("decided_by").references(() => user.id, { onDelete: "set null" }),
    decisionReason: text("decision_reason"),
    decidedLevel: integer("decided_level"),
    reapplyEligibleAt: timestamp("reapply_eligible_at", { withTimezone: true }),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    documentsPurgeAfter: timestamp("documents_purge_after", { withTimezone: true }),
    documentsPurgedAt: timestamp("documents_purged_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("practitioner_application_open_user_target_unique")
      .on(table.userId, table.target)
      .where(sql`${table.status} in ('DRAFT','SUBMITTED','DOCUMENTS_REVIEW','EXAM','INTERVIEW','DECISION')`),
    index("practitioner_application_user_idx").on(table.userId, table.createdAt),
    index("practitioner_application_status_idx").on(table.status, table.submittedAt),
    index("practitioner_application_purge_idx")
      .on(table.documentsPurgeAfter)
      .where(sql`${table.documentsPurgedAt} is null and ${table.documentsPurgeAfter} is not null`),
    check("practitioner_application_target_check", sql`${table.target} in ('AVS','SPECIALIST')`),
    check("practitioner_application_path_check", sql`${table.path} in ('TRACK','EQUIVALENCE')`),
    check(
      "practitioner_application_status_check",
      sql`${table.status} in ('DRAFT','SUBMITTED','DOCUMENTS_REVIEW','EXAM','INTERVIEW','DECISION','APPROVED','REJECTED','WITHDRAWN')`,
    ),
    check(
      "practitioner_application_documents_status_check",
      sql`${table.documentsStatus} in ('PENDING','IN_REVIEW','ACCEPTED','REJECTED')`,
    ),
    check(
      "practitioner_application_exam_status_check",
      sql`${table.examStatus} in ('NOT_STARTED','ASSIGNED','PASSED','FAILED')`,
    ),
    check(
      "practitioner_application_interview_status_check",
      sql`${table.interviewStatus} in ('NOT_SCHEDULED','SCHEDULED','PASSED','FAILED')`,
    ),
    check("practitioner_application_locale_check", sql`${table.locale} in ('fr','ar','en')`),
    check(
      "practitioner_application_decided_level_check",
      sql`${table.decidedLevel} is null or ${table.decidedLevel} between 1 and 3`,
    ),
    check(
      "practitioner_application_exam_score_check",
      sql`${table.examScorePercent} is null or ${table.examScorePercent} between 0 and 100`,
    ),
  ],
);

export const applicationDocument = pgTable(
  "application_document",
  {
    id: text("id").primaryKey().$defaultFn(id),
    applicationId: text("application_id")
      .notNull()
      .references(() => practitionerApplication.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    objectKey: text("object_key").notNull(),
    originalName: text("original_name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    sha256: text("sha256").notNull(),
    status: text("status").notNull().default("PENDING"),
    reviewerId: text("reviewer_id").references(() => user.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reason: text("reason"),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    deletedFromStorageAt: timestamp("deleted_from_storage_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("application_document_object_key_unique").on(table.objectKey),
    index("application_document_app_idx").on(table.applicationId, table.type, table.createdAt),
    index("application_document_b3_expiry_idx")
      .on(table.expiresAt)
      .where(sql`${table.type} = 'CRIMINAL_RECORD_B3' and ${table.deletedFromStorageAt} is null and ${table.expiresAt} is not null`),
    check(
      "application_document_type_check",
      sql`${table.type} in ('ID','DIPLOMA','LICENCE','CRIMINAL_RECORD_B3','OTHER')`,
    ),
    check(
      "application_document_mime_check",
      sql`${table.mime} in ('application/pdf','image/jpeg','image/png')`,
    ),
    check("application_document_size_check", sql`${table.size} > 0 and ${table.size} <= 10485760`),
    check("application_document_status_check", sql`${table.status} in ('PENDING','ACCEPTED','REJECTED')`),
  ],
);

export const practitionerLevel = pgTable(
  "practitioner_level",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    target: text("target").notNull(),
    applicationId: text("application_id").references(() => practitionerApplication.id, { onDelete: "set null" }),
    level: integer("level").notNull(),
    givenBy: text("given_by").references(() => user.id, { onDelete: "set null" }),
    reason: text("reason").notNull(),
    validFrom: timestamp("valid_from", { withTimezone: true }).notNull().$defaultFn(now),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    index("practitioner_level_user_target_idx").on(table.userId, table.target, table.validFrom, table.createdAt),
    check("practitioner_level_target_check", sql`${table.target} in ('AVS','SPECIALIST')`),
    check("practitioner_level_level_check", sql`${table.level} between 1 and 3`),
  ],
);

export const practitionerApproval = pgTable(
  "practitioner_approval",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    target: text("target").notNull(),
    applicationId: text("application_id").references(() => practitionerApplication.id, { onDelete: "set null" }),
    practitionerProfileId: text("practitioner_profile_id").references(() => avsProfiles.id, { onDelete: "set null" }),
    status: text("status").notNull().default("ACTIVE"),
    approvedAt: timestamp("approved_at", { withTimezone: true }).notNull(),
    approvedBy: text("approved_by").references(() => user.id, { onDelete: "set null" }),
    renewalDueAt: timestamp("renewal_due_at", { withTimezone: true }).notNull(),
    lastRenewedAt: timestamp("last_renewed_at", { withTimezone: true }),
    b3ExpiresAt: timestamp("b3_expires_at", { withTimezone: true }),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    suspendedBy: text("suspended_by").references(() => user.id, { onDelete: "set null" }),
    suspensionReason: text("suspension_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("practitioner_approval_user_target_unique").on(table.userId, table.target),
    index("practitioner_approval_renewal_idx").on(table.status, table.renewalDueAt),
    check("practitioner_approval_target_check", sql`${table.target} in ('AVS','SPECIALIST')`),
    check("practitioner_approval_status_check", sql`${table.status} in ('ACTIVE','RENEWAL_DUE','SUSPENDED')`),
  ],
);

export const practitionerRenewalReminder = pgTable(
  "practitioner_renewal_reminder",
  {
    id: text("id").primaryKey().$defaultFn(id),
    approvalId: text("approval_id")
      .notNull()
      .references(() => practitionerApproval.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    step: text("step").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("practitioner_renewal_reminder_cycle_step_unique").on(table.approvalId, table.dueAt, table.step),
    check(
      "practitioner_renewal_reminder_step_check",
      sql`${table.step} in ('DAYS_30','DAYS_7','DAYS_0','B3_EXPIRED')`,
    ),
  ],
);

export type PractitionerApplicationRow = typeof practitionerApplication.$inferSelect;
export type ApplicationDocumentRow = typeof applicationDocument.$inferSelect;
export type PractitionerLevelRow = typeof practitionerLevel.$inferSelect;
export type PractitionerApprovalRow = typeof practitionerApproval.$inferSelect;
export type PractitionerRenewalReminderRow = typeof practitionerRenewalReminder.$inferSelect;

export const publicCv = pgTable(
  "public_cv",
  {
    id: text("id").primaryKey().$defaultFn(id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(false),
    indexingEnabled: boolean("indexing_enabled").notNull().default(false),
    slug: text("slug"),
    headlineFr: text("headline_fr").notNull().default(""),
    headlineAr: text("headline_ar").notNull().default(""),
    aboutFr: text("about_fr").notNull().default(""),
    aboutAr: text("about_ar").notNull().default(""),
    skills: jsonb("skills").$type<string[]>().notNull().default([]),
    showCertificates: boolean("show_certificates").notNull().default(true),
    showTracks: boolean("show_tracks").notNull().default(true),
    showLevel: boolean("show_level").notNull().default(true),
    selectedCertificateIds: jsonb("selected_certificate_ids").$type<string[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("public_cv_user_unique").on(table.userId),
    uniqueIndex("public_cv_slug_unique").on(table.slug).where(sql`${table.slug} IS NOT NULL`),
    index("public_cv_enabled_indexing_idx")
      .on(table.enabled, table.indexingEnabled)
      .where(sql`${table.enabled} = true`),
    check(
      "public_cv_slug_format_check",
      sql`${table.slug} IS NULL OR (char_length(${table.slug}) >= 3 AND char_length(${table.slug}) <= 40 AND ${table.slug} ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$')`,
    ),
    check("public_cv_headline_fr_len_check", sql`char_length(${table.headlineFr}) <= 140`),
    check("public_cv_headline_ar_len_check", sql`char_length(${table.headlineAr}) <= 140`),
    check("public_cv_about_fr_len_check", sql`char_length(${table.aboutFr}) <= 600`),
    check("public_cv_about_ar_len_check", sql`char_length(${table.aboutAr}) <= 600`),
    check(
      "public_cv_skills_array_check",
      sql`jsonb_typeof(${table.skills}) = 'array' AND jsonb_array_length(${table.skills}) <= 15`,
    ),
    check(
      "public_cv_selected_certs_array_check",
      sql`jsonb_typeof(${table.selectedCertificateIds}) = 'array'`,
    ),
  ],
);

export const publicCvSlugRedirect = pgTable(
  "public_cv_slug_redirect",
  {
    id: text("id").primaryKey().$defaultFn(id),
    oldSlug: text("old_slug").notNull(),
    publicCvId: text("public_cv_id")
      .notNull()
      .references(() => publicCv.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().$defaultFn(now),
  },
  (table) => [
    uniqueIndex("public_cv_slug_redirect_old_slug_unique").on(table.oldSlug),
    index("public_cv_slug_redirect_cv_idx").on(table.publicCvId),
    index("public_cv_slug_redirect_expires_idx").on(table.expiresAt),
  ],
);

export type PublicCvRow = typeof publicCv.$inferSelect;
export type PublicCvSlugRedirectRow = typeof publicCvSlugRedirect.$inferSelect;
