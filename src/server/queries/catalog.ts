import { and, asc, count, desc, eq, gt, ilike, isNull, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/server/db";
import { avsProfiles, courseModules, courses, lessons, resources, webinars } from "@/server/db/schema";
import { env } from "@/server/env";
import { signedMediaUrl } from "@/server/storage";
import { getRedis } from "@/server/cache/redis";
import { avsNameMap } from "@/lib/arabic-locale";
import { normalizeSearchText, tokenizeSearchText } from "@/lib/search/normalize";

const DEFAULT_PAGE_SIZE = 12;
const MAX_PAGE_SIZE = 48;

function pageBounds(page?: number, pageSize?: number) {
  const safePage = Number.isSafeInteger(page) && (page ?? 0) > 0 ? page! : 1;
  const safeSize = Number.isSafeInteger(pageSize) ? Math.min(MAX_PAGE_SIZE, Math.max(1, pageSize!)) : DEFAULT_PAGE_SIZE;
  return { page: safePage, pageSize: safeSize, offset: (safePage - 1) * safeSize };
}

function normalizedQuery(value?: string) {
  const trimmed = value?.normalize("NFKC").trim().replace(/\s+/g, " ").slice(0, 100);
  return trimmed || undefined;
}

function searchTerms(value?: string) {
  return normalizedQuery(value)?.split(" ").filter(Boolean).slice(0, 8) ?? [];
}

function escapeLike(value: string) {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}

const COURSE_FIXTURE_SLUG_PATTERN = "^(stream-course|learn-course|course|preview-course|target-course|public-course|enrolled-course)-[0-9a-f]{8}-";
const RESOURCE_FIXTURE_SLUG_PATTERN = "^storage-authz-resource-[0-9a-f]{8}-";
const WEBINAR_FIXTURE_SLUG_PATTERN = "^(webinar-a-|webinar-b-|webinar-exp-|webinar-sec-|webinar-oth-|webinar-test-|target-webinar-)";
const HOMEPAGE_PLACEHOLDER_PATTERN = "^(test|course|sum|demo|example|exemple|placeholder)$";
const publicCourseFilter = and(eq(courses.published, true), sql`${courses.slug} !~ ${COURSE_FIXTURE_SLUG_PATTERN}`)!;
const publicResourceFilter = and(eq(resources.published, true), sql`${resources.slug} !~ ${RESOURCE_FIXTURE_SLUG_PATTERN}`)!;
const homepageCourseFilter = and(
  publicCourseFilter,
  sql`lower(trim(${courses.titleFr})) !~ ${HOMEPAGE_PLACEHOLDER_PATTERN}`,
  sql`lower(trim(${courses.titleAr})) !~ ${HOMEPAGE_PLACEHOLDER_PATTERN}`,
  sql`lower(trim(${courses.summaryFr})) !~ ${HOMEPAGE_PLACEHOLDER_PATTERN}`,
  sql`lower(trim(${courses.summaryAr})) !~ ${HOMEPAGE_PLACEHOLDER_PATTERN}`,
)!;

export type CourseSearchInput = {
  q?: string;
  category?: string;
  level?: "beginner" | "intermediate" | "advanced";
  mode?: "online" | "hybrid" | "onsite";
  price?: "free" | "paid";
  sort?: "relevance" | "featured" | "newest" | "price-asc" | "price-desc";
  page?: number;
  pageSize?: number;
};

let cachedCategories: { data: string[]; expiresAt: number } | null = null;
export async function getPublicCourseCategories(): Promise<string[]> {
  const now = Date.now();
  if (cachedCategories && cachedCategories.expiresAt > now) {
    return cachedCategories.data;
  }
  try {
    const redis = await getRedis();
    if (redis) {
      const cached = await redis.get("cache:catalog:categories");
      if (cached) {
        const parsed = JSON.parse(cached) as string[];
        cachedCategories = { data: parsed, expiresAt: now + 600_000 };
        return parsed;
      }
    }
  } catch {
    // Non-blocking cache lookup failure
  }

  const rows = await db.selectDistinct({ value: courses.category }).from(courses).where(publicCourseFilter).orderBy(asc(courses.category));
  const result = rows.map((row) => row.value).filter(Boolean);
  cachedCategories = { data: result, expiresAt: now + 600_000 };

  try {
    const redis = await getRedis();
    if (redis) {
      await redis.set("cache:catalog:categories", JSON.stringify(result), { EX: 600 });
    }
  } catch {
    // Non-blocking cache write failure
  }

  return result;
}

type PublishedCoursesSearchResult = {
  items: (typeof courses.$inferSelect)[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  categories: string[];
};

let defaultSearchCache: { data: PublishedCoursesSearchResult; expiresAt: number } | null = null;

export async function searchPublishedCourses(input: CourseSearchInput = {}): Promise<PublishedCoursesSearchResult> {
  const isDefault = (!input.page || input.page === 1) && (!input.pageSize || input.pageSize === 12) && !input.q && !input.category && !input.level && !input.mode && !input.price && !input.sort;
  const now = Date.now();
  if (isDefault && defaultSearchCache && defaultSearchCache.expiresAt > now) {
    return defaultSearchCache.data;
  }

  const { page, pageSize, offset } = pageBounds(input.page, input.pageSize);
  const q = normalizedQuery(input.q);
  const normQ = q ? normalizeSearchText(q) : "";
  const normTokens = q ? tokenizeSearchText(q, { maxTokens: 8 }) : [];
  const filters: SQL[] = [publicCourseFilter];
  const courseTitleNormExpr = sql`public.anei_normalize_search(${courses.titleFr} || ' ' || ${courses.titleAr})`;
  const courseNormExpr = sql`public.anei_normalize_search(
    ${courses.titleFr} || ' ' || ${courses.titleAr} || ' ' ||
    ${courses.summaryFr} || ' ' || ${courses.summaryAr} || ' ' ||
    ${courses.trainerName} || ' ' || ${courses.category}
  )`;
  const moduleNormExpr = sql`public.anei_normalize_search(
    cm.title_fr || ' ' || cm.title_ar || ' ' || cm.description_fr || ' ' || cm.description_ar
  )`;

  if (q && normQ && normTokens.length > 0) {
    const courseTokenClauses = normTokens.map((tok) => sql`${courseNormExpr} LIKE ${`%${escapeLike(tok)}%`}`);
    const moduleTokenClauses = normTokens.map((tok) => sql`${moduleNormExpr} LIKE ${`%${escapeLike(tok)}%`}`);
    const courseAllTokens = courseTokenClauses.length === 1 ? courseTokenClauses[0] : and(...courseTokenClauses)!;
    const moduleAllTokens = moduleTokenClauses.length === 1 ? moduleTokenClauses[0] : and(...moduleTokenClauses)!;
    const moduleMatch = sql`EXISTS (
      SELECT 1 FROM course_modules cm
      WHERE cm.course_id = ${courses.id}
        AND (${moduleAllTokens})
    )`;
    const fuzzyMatch = normQ.length >= 3
      ? sql`(word_similarity(${normQ}, ${courseNormExpr}) >= 0.28 OR similarity(${normQ}, ${courseTitleNormExpr}) >= 0.16)`
      : sql`false`;
    filters.push(or(courseAllTokens, moduleMatch, fuzzyMatch)!);
  } else if (q) {
    for (const term of searchTerms(q)) {
      const pattern = `%${escapeLike(term)}%`;
      filters.push(or(
        ilike(courses.titleFr, pattern), ilike(courses.titleAr, pattern),
        ilike(courses.summaryFr, pattern), ilike(courses.summaryAr, pattern),
        ilike(courses.trainerName, pattern), ilike(courses.category, pattern),
      )!);
    }
  }
  if (input.category) {
    filters.push(eq(courses.category, input.category.slice(0, 80)));
  } else {
    filters.push(sql`${courses.category} != 'test'`);
  }
  if (input.level) filters.push(eq(courses.level, input.level));
  if (input.mode) filters.push(eq(courses.mode, input.mode));
  if (input.price === "free") filters.push(eq(courses.priceMillimes, 0));
  if (input.price === "paid") filters.push(gt(courses.priceMillimes, 0));
  const where = and(...filters)!;

  const exactNorm = normQ || (q ?? "").toLowerCase();
  const prefixNorm = `${escapeLike(exactNorm)}%`;
  const containsNorm = `%${escapeLike(exactNorm)}%`;
  const summaryNormExpr = sql`public.anei_normalize_search(${courses.summaryFr} || ' ' || ${courses.summaryAr})`;
  const relevance = sql<number>`case
    when public.anei_normalize_search(${courses.titleFr}) = ${exactNorm}
      or public.anei_normalize_search(${courses.titleAr}) = ${exactNorm} then 100
    when public.anei_normalize_search(${courses.titleFr}) like ${prefixNorm}
      or public.anei_normalize_search(${courses.titleAr}) like ${prefixNorm} then 80
    when ${courseTitleNormExpr} like ${containsNorm} then 65
    when word_similarity(${exactNorm}, ${courseTitleNormExpr}) >= 0.5 then 50
    when ${summaryNormExpr} like ${containsNorm} then 35
    when exists (
      select 1 from course_modules cm
      where cm.course_id = ${courses.id} and ${moduleNormExpr} like ${containsNorm}
    ) then 25
    else greatest(10, round(word_similarity(${exactNorm}, ${courseNormExpr}) * 20)::int) end`;
  let order = q && (!input.sort || input.sort === "relevance")
    ? [desc(relevance), desc(courses.featured), asc(courses.startAt)]
    : [desc(courses.featured), asc(courses.startAt), desc(courses.createdAt)];
  if (input.sort === "newest") order = [desc(courses.createdAt)];
  if (input.sort === "price-asc") order = [asc(courses.priceMillimes), desc(courses.featured)];
  if (input.sort === "price-desc") order = [desc(courses.priceMillimes), desc(courses.featured)];

  const [[{ value: total }], items, categories] = await Promise.all([
    db.select({ value: count() }).from(courses).where(where),
    db.select().from(courses).where(where).orderBy(...order).limit(pageSize).offset(offset),
    getPublicCourseCategories(),
  ]);

  const result: PublishedCoursesSearchResult = {
    items,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    categories,
  };

  if (isDefault) {
    defaultSearchCache = { data: result, expiresAt: now + 180_000 };
  }

  return result;
}

export async function listPublishedCourses() {
  return db.select().from(courses).where(publicCourseFilter).orderBy(desc(courses.featured), asc(courses.startAt)).limit(24);
}

/**
 * Homepage-only projection: keeps the same 24-row bound as listPublishedCourses
 * (the homepage derives its category chips from this pool) but skips the heavy
 * descriptionFr/descriptionAr/objectives columns, which the homepage never renders.
 */
export async function listHomeCourses() {
  return db.select({
    id: courses.id, slug: courses.slug, titleFr: courses.titleFr, titleAr: courses.titleAr,
    summaryFr: courses.summaryFr, summaryAr: courses.summaryAr, category: courses.category,
    durationMinutes: courses.durationMinutes, priceMillimes: courses.priceMillimes,
    startAt: courses.startAt, featured: courses.featured, level: courses.level,
    mode: courses.mode, trainerName: courses.trainerName,
  }).from(courses).where(homepageCourseFilter).orderBy(desc(courses.featured), asc(courses.startAt)).limit(24);
}

/** Homepage-only resource projection, intentionally capped to keep the public
 * landing page fast while still showing live, database-backed material. */
export async function listHomeResources() {
  return db.select({
    id: resources.id,
    slug: resources.slug,
    titleFr: resources.titleFr,
    titleAr: resources.titleAr,
    descriptionFr: resources.descriptionFr,
    descriptionAr: resources.descriptionAr,
    audienceFr: resources.audienceFr,
    audienceAr: resources.audienceAr,
    type: resources.type,
    createdAt: resources.createdAt,
  }).from(resources).where(publicResourceFilter).orderBy(desc(resources.createdAt)).limit(2);
}

export async function getPublishedCourse(slug: string) {
  const [course] = await db.select().from(courses).where(and(eq(courses.published, true), eq(courses.slug, slug))).limit(1);
  if (!course) return null;
  const [courseLessons, modules] = await Promise.all([
    db.select().from(lessons).where(eq(lessons.courseId, course.id)).orderBy(asc(lessons.position)),
    db.select().from(courseModules).where(eq(courseModules.courseId, course.id)).orderBy(asc(courseModules.position)),
  ]);
  // Public course pages receive only intentionally previewable media. Full lesson
  // object keys never need to reach public rendering paths.
  const publicLessons = await Promise.all(courseLessons.map(async (lesson) => ({
    ...lesson,
    videoUrl: lesson.preview && lesson.videoUrl
      ? lesson.videoUrl.startsWith("/api/storage/files/video/")
        ? lesson.videoUrl
        : env.STORAGE_PROVIDER === "s3-compatible" ? await signedMediaUrl(lesson.videoUrl).catch(() => null) : null
      : null,
    mediaRef: lesson.preview ? lesson.mediaRef : null,
    documentUrl: null,
  })));
  return { course, lessons: publicLessons, modules };
}

export type ResourceSearchInput = {
  q?: string;
  type?: string;
  price?: "free" | "paid";
  sort?: "relevance" | "newest" | "price-asc" | "price-desc";
  page?: number;
  pageSize?: number;
};

export async function searchPublishedResources(input: ResourceSearchInput = {}) {
  const { page, pageSize, offset } = pageBounds(input.page, input.pageSize);
  const q = normalizedQuery(input.q);
  const filters: SQL[] = [publicResourceFilter];
  if (q) {
    for (const term of searchTerms(q)) {
      const pattern = `%${escapeLike(term)}%`;
      filters.push(or(
        ilike(resources.titleFr, pattern), ilike(resources.titleAr, pattern),
        ilike(resources.descriptionFr, pattern), ilike(resources.descriptionAr, pattern),
        ilike(resources.audienceFr, pattern), ilike(resources.audienceAr, pattern),
        ilike(resources.type, pattern),
      )!);
    }
  }
  if (input.type) filters.push(eq(resources.type, input.type.slice(0, 80)));
  if (input.price === "free") filters.push(eq(resources.priceMillimes, 0));
  if (input.price === "paid") filters.push(gt(resources.priceMillimes, 0));
  const where = and(...filters)!;
  const exact = q ?? "";
  const prefix = `${escapeLike(q ?? "")}%`;
  const contains = `%${escapeLike(q ?? "")}%`;
  const relevance = sql<number>`case
    when lower(${resources.titleFr}) = lower(${exact}) or lower(${resources.titleAr}) = lower(${exact}) then 100
    when ${resources.titleFr} ilike ${prefix} or ${resources.titleAr} ilike ${prefix} then 70
    when ${resources.titleFr} ilike ${contains} or ${resources.titleAr} ilike ${contains} then 50
    when ${resources.type} ilike ${contains} then 35
    when ${resources.audienceFr} ilike ${contains} or ${resources.audienceAr} ilike ${contains} then 25
    when ${resources.descriptionFr} ilike ${contains} or ${resources.descriptionAr} ilike ${contains} then 20
    else 10 end`;
  const order = q && input.sort === "relevance" ? [desc(relevance), desc(resources.createdAt)]
    : input.sort === "price-asc" ? [asc(resources.priceMillimes)]
      : input.sort === "price-desc" ? [desc(resources.priceMillimes)]
        : [desc(resources.createdAt)];
  const [[{ value: total }], rows, types] = await Promise.all([
    db.select({ value: count() }).from(resources).where(where),
    db.select().from(resources).where(where).orderBy(...order).limit(pageSize).offset(offset),
    db.selectDistinct({ value: resources.type }).from(resources).where(publicResourceFilter).orderBy(asc(resources.type)),
  ]);
  const items = await Promise.all(rows.map(async (row) => ({
    ...row,
    coverImageUrl: row.coverImage && env.STORAGE_PROVIDER === "s3-compatible" ? await signedMediaUrl(row.coverImage).catch(() => null) : null,
  })));
  return { items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)), types: types.map((row) => row.value) };
}

export async function listPublishedResources() {
  return db.select().from(resources).where(publicResourceFilter).orderBy(desc(resources.createdAt)).limit(24);
}

const ADMIN_RESOURCE_PAGE_SIZE = 25;

/** Paginated resource listing for the admin console — includes unpublished resources. */
export async function listResourcesAdminPage(input: { q?: string; page?: number } = {}) {
  const { page, pageSize, offset } = pageBounds(input.page, ADMIN_RESOURCE_PAGE_SIZE);
  const q = normalizedQuery(input.q);
  const where = q ? or(ilike(resources.titleFr, `%${q}%`), ilike(resources.titleAr, `%${q}%`), ilike(resources.slug, `%${q}%`)) : undefined;
  const [[{ value: total }], items] = await Promise.all([
    db.select({ value: count() }).from(resources).where(where),
    db.select().from(resources).where(where).orderBy(desc(resources.createdAt)).limit(pageSize).offset(offset),
  ]);
  return { items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

export async function listPublishedWebinars() {
  return db
    .select({
      id: webinars.id,
      slug: webinars.slug,
      titleFr: webinars.titleFr,
      titleAr: webinars.titleAr,
      descriptionFr: webinars.descriptionFr,
      descriptionAr: webinars.descriptionAr,
      trainerName: webinars.trainerName,
      startsAt: webinars.startsAt,
      durationMinutes: webinars.durationMinutes,
      meetingProvider: webinars.meetingProvider,
      targetAudience: webinars.targetAudience,
      maxParticipants: webinars.maxParticipants,
      formFields: webinars.formFields,
      requireApproval: webinars.requireApproval,
      published: webinars.published,
      category: webinars.category,
      courseId: webinars.courseId,
      courseTitleFr: courses.titleFr,
      courseTitleAr: courses.titleAr,
      courseSlug: courses.slug,
      hasReplay: sql<boolean>`(${webinars.replayUrl} IS NOT NULL AND ${webinars.replayUrl} != '')`,
      isPast: sql<boolean>`(${webinars.startsAt} < NOW())`,
    })
    .from(webinars)
    .leftJoin(courses, eq(courses.id, webinars.courseId))
    .where(
      and(
        eq(webinars.published, true),
        sql`${webinars.slug} !~ ${WEBINAR_FIXTURE_SLUG_PATTERN}`,
        sql`lower(trim(${webinars.titleFr})) !~ '^(webinar a|webinar b|webinar expired|webinaire securite|autre webinaire)$'`,
        sql`lower(trim(${webinars.trainerName})) != 'trainer'`
      )!
    )
    .orderBy(asc(webinars.startsAt))
    .limit(100);
}

export async function getWebinarBySlug(slug: string) {
  const [row] = await db
    .select({
      id: webinars.id,
      slug: webinars.slug,
      titleFr: webinars.titleFr,
      titleAr: webinars.titleAr,
      descriptionFr: webinars.descriptionFr,
      descriptionAr: webinars.descriptionAr,
      trainerName: webinars.trainerName,
      startsAt: webinars.startsAt,
      durationMinutes: webinars.durationMinutes,
      meetingProvider: webinars.meetingProvider,
      location: webinars.location,
      targetAudience: webinars.targetAudience,
      maxParticipants: webinars.maxParticipants,
      formFields: webinars.formFields,
      requireApproval: webinars.requireApproval,
      published: webinars.published,
      category: webinars.category,
      courseId: webinars.courseId,
      courseTitleFr: courses.titleFr,
      courseTitleAr: courses.titleAr,
      courseSlug: courses.slug,
      hasReplay: sql<boolean>`(${webinars.replayUrl} IS NOT NULL AND ${webinars.replayUrl} != '')`,
      isPast: sql<boolean>`(${webinars.startsAt} < NOW())`,
    })
    .from(webinars)
    .leftJoin(courses, eq(courses.id, webinars.courseId))
    .where(and(eq(webinars.slug, slug), eq(webinars.published, true)))
    .limit(1);
  return row ?? null;
}

/** Homepage renders only the next 2 webinars, so this skips the description columns and the 100-row bound. */
export async function listHomeWebinars() {
  return db
    .select({
      id: webinars.id,
      titleFr: webinars.titleFr,
      titleAr: webinars.titleAr,
      trainerName: webinars.trainerName,
      startsAt: webinars.startsAt,
      hasReplay: sql<boolean>`(${webinars.replayUrl} IS NOT NULL AND ${webinars.replayUrl} != '')`,
    })
    .from(webinars)
    .where(eq(webinars.published, true))
    .orderBy(asc(webinars.startsAt))
    .limit(2);
}

const ADMIN_WEBINAR_PAGE_SIZE = 25;

/** Paginated webinar listing for the admin console — includes unpublished/archived webinars. */
export async function listWebinarsAdminPage(input: { q?: string; page?: number } = {}) {
  const { page, pageSize, offset } = pageBounds(input.page, ADMIN_WEBINAR_PAGE_SIZE);
  const q = normalizedQuery(input.q);
  const where = q ? or(ilike(webinars.titleFr, `%${q}%`), ilike(webinars.titleAr, `%${q}%`), ilike(webinars.slug, `%${q}%`)) : undefined;
  const [[{ value: total }], items] = await Promise.all([
    db.select({ value: count() }).from(webinars).where(where),
    db.select().from(webinars).where(where).orderBy(desc(webinars.startsAt)).limit(pageSize).offset(offset),
  ]);
  return { items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

export type AvsSearchInput = {
  q?: string;
  city?: string;
  governorate?: string;
  specialty?: string;
  availability?: string;
  certified?: boolean;
  page?: number;
  pageSize?: number;
};

let cachedAvsCities: { data: string[]; expiresAt: number } | null = null;
export async function getVisibleAvsCities(): Promise<string[]> {
  const now = Date.now();
  if (cachedAvsCities && cachedAvsCities.expiresAt > now) {
    return cachedAvsCities.data;
  }
  try {
    const redis = await getRedis();
    if (redis) {
      const cached = await redis.get("cache:catalog:avs_cities");
      if (cached) {
        const parsed = JSON.parse(cached) as string[];
        cachedAvsCities = { data: parsed, expiresAt: now + 60_000 };
        return parsed;
      }
    }
  } catch {
    // Non-blocking cache lookup failure
  }

  const cityRows = await db.select({ fr: avsProfiles.cityFr, ar: avsProfiles.cityAr }).from(avsProfiles).where(eq(avsProfiles.visible, true));
  const result = Array.from(new Set(cityRows.flatMap((row) => [row.fr, row.ar]).filter(Boolean) as string[])).sort();
  cachedAvsCities = { data: result, expiresAt: now + 60_000 };

  try {
    const redis = await getRedis();
    if (redis) {
      await redis.set("cache:catalog:avs_cities", JSON.stringify(result), { EX: 180 });
    }
  } catch {
    // Non-blocking cache write failure
  }

  return result;
}

export async function getVisibleAvsGovernorates(): Promise<Array<{ fr: string; ar: string }>> {
  const rows = await db
    .selectDistinct({ fr: avsProfiles.governorateFr, ar: avsProfiles.governorateAr })
    .from(avsProfiles)
    .where(eq(avsProfiles.visible, true))
    .orderBy(asc(avsProfiles.governorateFr));
  return rows;
}

export async function getVisibleAvsSpecialties(): Promise<Array<{ fr: string; ar: string }>> {
  const rows = await db
    .selectDistinct({ fr: avsProfiles.specialtyFr, ar: avsProfiles.specialtyAr })
    .from(avsProfiles)
    .where(eq(avsProfiles.visible, true))
    .orderBy(asc(avsProfiles.specialtyFr));
  return rows;
}

export const publicPractitionerColumns = {
  id: avsProfiles.id,
  userId: avsProfiles.userId,
  slug: avsProfiles.slug,
  displayName: avsProfiles.displayName,
  cityFr: avsProfiles.cityFr,
  cityAr: avsProfiles.cityAr,
  governorateFr: avsProfiles.governorateFr,
  governorateAr: avsProfiles.governorateAr,
  specialtyFr: avsProfiles.specialtyFr,
  specialtyAr: avsProfiles.specialtyAr,
  interventionDomains: avsProfiles.interventionDomains,
  pedagogicalMethods: avsProfiles.pedagogicalMethods,
  schoolsCoveredFr: avsProfiles.schoolsCoveredFr,
  schoolsCoveredAr: avsProfiles.schoolsCoveredAr,
  hourlyRateMillimes: avsProfiles.hourlyRateMillimes,
  experienceYears: avsProfiles.experienceYears,
  availabilityFr: avsProfiles.availabilityFr,
  availabilityAr: avsProfiles.availabilityAr,
  addressFr: avsProfiles.addressFr,
  addressAr: avsProfiles.addressAr,
  phone: sql<string | null>`CASE WHEN ${avsProfiles.showPhonePublicly} = true THEN COALESCE(${avsProfiles.contactPhone}, ${avsProfiles.phone}) ELSE NULL END`,
  email: sql<string | null>`NULL`,
  rating: avsProfiles.rating,
  reviewCount: avsProfiles.reviewCount,
  bioFr: avsProfiles.bioFr,
  bioAr: avsProfiles.bioAr,
  certified: avsProfiles.certified,
  visible: avsProfiles.visible,
  image: avsProfiles.image,
  directoryType: avsProfiles.directoryType,
  category: avsProfiles.category,
  showPhonePublicly: avsProfiles.showPhonePublicly,
  contactPhone: sql<string | null>`CASE WHEN ${avsProfiles.showPhonePublicly} = true THEN ${avsProfiles.contactPhone} ELSE NULL END`,
  whatsappPhone: sql<string | null>`CASE WHEN ${avsProfiles.showPhonePublicly} = true THEN ${avsProfiles.whatsappPhone} ELSE NULL END`,
  workplaceName: avsProfiles.workplaceName,
  workplaceAddress: avsProfiles.workplaceAddress,
  licenseOrOrderNumber: avsProfiles.licenseOrOrderNumber,
  universityDegree: avsProfiles.universityDegree,
  consultationDurationMinutes: avsProfiles.consultationDurationMinutes,
  inPersonPriceMillimes: avsProfiles.inPersonPriceMillimes,
  onlineVisioPriceMillimes: avsProfiles.onlineVisioPriceMillimes,
  availabilityRegime: avsProfiles.availabilityRegime,
  availabilityStatusLabel: avsProfiles.availabilityStatusLabel,
  acceptedModalities: avsProfiles.acceptedModalities,
  availableLocationsText: avsProfiles.availableLocationsText,
  weeklySchedule: avsProfiles.weeklySchedule,
  categoryDetails: avsProfiles.categoryDetails,
  uniqueIdentifier: avsProfiles.uniqueIdentifier,
  educationLevel: avsProfiles.educationLevel,
  specialtiesJson: avsProfiles.specialtiesJson,
  methodsJson: avsProfiles.methodsJson,
  coveredSchoolsOrZones: avsProfiles.coveredSchoolsOrZones,
  verificationStatus: avsProfiles.verificationStatus,
  verifiedAt: avsProfiles.verifiedAt,
  createdAt: avsProfiles.createdAt,
  updatedAt: avsProfiles.updatedAt,
};

export async function searchVisibleAvs(input: AvsSearchInput = {}) {
  const { page, pageSize, offset } = pageBounds(input.page, input.pageSize);
  const q = normalizedQuery(input.q);
  const filters: SQL[] = [
    eq(avsProfiles.visible, true),
    or(eq(avsProfiles.directoryType, "AVS"), isNull(avsProfiles.directoryType))!,
  ];
  if (q) {
    const pattern = `%${q}%`;
    const nameConditions: SQL[] = [ilike(avsProfiles.displayName, pattern)];
    for (const [frName, { ar }] of Object.entries(avsNameMap)) {
      if (ar.includes(q) || q.includes(ar)) {
        nameConditions.push(ilike(avsProfiles.displayName, `%${frName}%`));
      }
    }
    filters.push(or(
      ...nameConditions,
      ilike(avsProfiles.cityFr, pattern),
      ilike(avsProfiles.cityAr, pattern),
      ilike(avsProfiles.governorateFr, pattern),
      ilike(avsProfiles.governorateAr, pattern),
      ilike(avsProfiles.specialtyFr, pattern),
      ilike(avsProfiles.specialtyAr, pattern),
      ilike(avsProfiles.bioFr, pattern),
      ilike(avsProfiles.bioAr, pattern),
    )!);
  }
  if (input.governorate) {
    const gov = input.governorate.slice(0, 100);
    filters.push(or(eq(avsProfiles.governorateFr, gov), eq(avsProfiles.governorateAr, gov))!);
  }
  if (input.city) {
    const city = input.city.slice(0, 100);
    filters.push(or(ilike(avsProfiles.cityFr, `%${city}%`), ilike(avsProfiles.cityAr, `%${city}%`))!);
  }
  if (input.specialty) {
    const spec = input.specialty.slice(0, 100);
    filters.push(or(
      ilike(avsProfiles.specialtyFr, `%${spec}%`),
      ilike(avsProfiles.specialtyAr, `%${spec}%`),
      sql`${avsProfiles.interventionDomains}::text ILIKE ${'%' + spec + '%'}`
    )!);
  }
  if (input.availability) {
    const avail = input.availability.slice(0, 100);
    filters.push(or(
      ilike(avsProfiles.availabilityFr, `%${avail}%`),
      ilike(avsProfiles.availabilityAr, `%${avail}%`)
    )!);
  }
  if (input.certified) {
    filters.push(eq(avsProfiles.certified, true), eq(avsProfiles.verificationStatus, "CERTIFIED_ACTIVE"));
  }
  const where = and(...filters)!;
  const [[{ value: total }], items, cities, governorates, specialties] = await Promise.all([
    db.select({ value: count() }).from(avsProfiles).where(where),
    db.select(publicPractitionerColumns).from(avsProfiles).where(where).orderBy(desc(avsProfiles.certified), desc(avsProfiles.rating), asc(avsProfiles.displayName)).limit(pageSize).offset(offset),
    getVisibleAvsCities(),
    getVisibleAvsGovernorates(),
    getVisibleAvsSpecialties(),
  ]);
  return {
    items,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    cities,
    governorates,
    specialties,
  };
}

export type SpecialistSearchInput = {
  q?: string;
  category?: string;
  governorate?: string;
  city?: string;
  certified?: boolean;
  mode?: "IN_PERSON" | "ONLINE_VISIO";
  page?: number;
  pageSize?: number;
};

export async function searchVisibleSpecialists(input: SpecialistSearchInput = {}) {
  const { page, pageSize, offset } = pageBounds(input.page, input.pageSize);
  const q = normalizedQuery(input.q);
  const filters: SQL[] = [
    eq(avsProfiles.visible, true),
    eq(avsProfiles.directoryType, "SPECIALIST"),
  ];

  if (q) {
    const pattern = `%${q}%`;
    filters.push(or(
      ilike(avsProfiles.displayName, pattern),
      ilike(avsProfiles.specialtyFr, pattern),
      ilike(avsProfiles.specialtyAr, pattern),
      ilike(avsProfiles.cityFr, pattern),
      ilike(avsProfiles.cityAr, pattern),
      ilike(avsProfiles.governorateFr, pattern),
      ilike(avsProfiles.governorateAr, pattern),
      ilike(avsProfiles.workplaceName, pattern),
      ilike(avsProfiles.workplaceAddress, pattern),
      ilike(avsProfiles.bioFr, pattern),
      ilike(avsProfiles.bioAr, pattern),
    )!);
  }

  if (input.category) {
    filters.push(eq(avsProfiles.category, input.category));
  }

  if (input.governorate) {
    const gov = input.governorate.slice(0, 100);
    filters.push(or(eq(avsProfiles.governorateFr, gov), eq(avsProfiles.governorateAr, gov))!);
  }

  if (input.city) {
    const city = input.city.slice(0, 100);
    filters.push(or(ilike(avsProfiles.cityFr, `%${city}%`), ilike(avsProfiles.cityAr, `%${city}%`))!);
  }

  if (input.certified) {
    filters.push(eq(avsProfiles.certified, true), eq(avsProfiles.verificationStatus, "CERTIFIED_ACTIVE"));
  }
  if (input.mode) {
    filters.push(or(
      isNull(avsProfiles.acceptedModalities),
      eq(avsProfiles.acceptedModalities, "BOTH"),
      eq(avsProfiles.acceptedModalities, input.mode === "IN_PERSON" ? "IN_PERSON_ONLY" : "ONLINE_ONLY"),
    )!);
  }

  const where = and(...filters)!;
  const [[{ value: total }], items, governorates] = await Promise.all([
    db.select({ value: count() }).from(avsProfiles).where(where),
    db.select(publicPractitionerColumns).from(avsProfiles).where(where).orderBy(desc(avsProfiles.certified), desc(avsProfiles.rating), asc(avsProfiles.displayName)).limit(pageSize).offset(offset),
    db.selectDistinct({ fr: avsProfiles.governorateFr, ar: avsProfiles.governorateAr })
      .from(avsProfiles)
      .where(and(eq(avsProfiles.visible, true), eq(avsProfiles.directoryType, "SPECIALIST")))
      .orderBy(asc(avsProfiles.governorateFr)),
  ]);

  return {
    items,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    governorates,
  };
}

export async function getSpecialistByIdOrSlug(idOrSlug: string) {
  const [profile] = await db
    .select(publicPractitionerColumns)
    .from(avsProfiles)
    .where(
      and(
        eq(avsProfiles.visible, true),
        eq(avsProfiles.directoryType, "SPECIALIST"),
        or(eq(avsProfiles.id, idOrSlug), eq(avsProfiles.slug, idOrSlug))
      )
    )
    .limit(1);
  return profile ?? null;
}

export async function getAvsByIdOrSlug(idOrSlug: string) {
  const [profile] = await db
    .select(publicPractitionerColumns)
    .from(avsProfiles)
    .where(
      and(
        eq(avsProfiles.visible, true),
        or(
          eq(avsProfiles.directoryType, "AVS"),
          isNull(avsProfiles.directoryType)
        ),
        or(
          eq(avsProfiles.id, idOrSlug),
          eq(avsProfiles.slug, idOrSlug),
          eq(avsProfiles.uniqueIdentifier, idOrSlug)
        )
      )
    )
    .limit(1);
  return profile ?? null;
}

export async function listVisibleAvs() {
  return db.select(publicPractitionerColumns).from(avsProfiles).where(eq(avsProfiles.visible, true)).orderBy(desc(avsProfiles.certified), asc(avsProfiles.displayName)).limit(24);
}

/** Homepage renders only 3 AVS cards, so this skips the bio/availability columns and the 24-row bound. */
export async function listHomeAvs() {
  return db.select({
    id: avsProfiles.id, displayName: avsProfiles.displayName, cityFr: avsProfiles.cityFr, cityAr: avsProfiles.cityAr,
    specialtyFr: avsProfiles.specialtyFr, specialtyAr: avsProfiles.specialtyAr, certified: avsProfiles.certified,
  }).from(avsProfiles).where(eq(avsProfiles.visible, true)).orderBy(desc(avsProfiles.certified), asc(avsProfiles.displayName)).limit(3);
}
