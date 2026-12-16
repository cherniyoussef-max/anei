import { and, asc, count, desc, eq, gt, ilike, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/server/db";
import { avsProfiles, courseModules, courses, lessons, resources, webinars } from "@/server/db/schema";
import { env } from "@/server/env";
import { signedMediaUrl } from "@/server/storage";
import { getRedis } from "@/server/cache/redis";
import { normalizeSearchText, tokenizeSearchText } from "@/lib/search/normalize";
import {
  getPublicPractitioner,
  listPublicPractitioners,
  publicPractitionerProjection,
} from "@/server/practitioners/profile";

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

export const publicPractitionerColumns = publicPractitionerProjection;

export async function searchVisibleAvs(input: AvsSearchInput = {}) {
  const [directory, cities, governorates, specialties] = await Promise.all([
    listPublicPractitioners({
      directoryType: "AVS",
      q: input.q,
      governorate: input.governorate,
      city: input.city,
      specialty: input.specialty,
      availability: input.availability,
      certifiedOnly: Boolean(input.certified),
      requireCertifiedActiveStatus: Boolean(input.certified),
      page: input.page,
      pageSize: input.pageSize,
    }),
    getVisibleAvsCities(),
    getVisibleAvsGovernorates(),
    getVisibleAvsSpecialties(),
  ]);
  return {
    ...directory,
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
  const [directory, governorates] = await Promise.all([
    listPublicPractitioners({
      directoryType: "SPECIALIST",
      q: input.q,
      category: input.category,
      governorate: input.governorate,
      city: input.city,
      certifiedOnly: Boolean(input.certified),
      requireCertifiedActiveStatus: Boolean(input.certified),
      mode: input.mode,
      page: input.page,
      pageSize: input.pageSize,
    }),
    db
      .selectDistinct({ fr: avsProfiles.governorateFr, ar: avsProfiles.governorateAr })
      .from(avsProfiles)
      .where(and(eq(avsProfiles.visible, true), eq(avsProfiles.directoryType, "SPECIALIST")))
      .orderBy(asc(avsProfiles.governorateFr)),
  ]);

  return {
    ...directory,
    governorates,
  };
}

export async function getSpecialistByIdOrSlug(idOrSlug: string) {
  return getPublicPractitioner(idOrSlug, "SPECIALIST");
}

export async function getAvsByIdOrSlug(idOrSlug: string) {
  return getPublicPractitioner(idOrSlug, "AVS");
}

export async function listVisibleAvs() {
  const res = await listPublicPractitioners({ certifiedOnly: false, page: 1, pageSize: 24 });
  return res.items;
}

/** Homepage renders only 3 AVS cards, so this skips the bio/availability columns and the 24-row bound. */
export async function listHomeAvs() {
  return db.select({
    id: avsProfiles.id, displayName: avsProfiles.displayName, cityFr: avsProfiles.cityFr, cityAr: avsProfiles.cityAr,
    specialtyFr: avsProfiles.specialtyFr, specialtyAr: avsProfiles.specialtyAr, certified: avsProfiles.certified,
  }).from(avsProfiles).where(eq(avsProfiles.visible, true)).orderBy(desc(avsProfiles.certified), asc(avsProfiles.displayName)).limit(3);
}
