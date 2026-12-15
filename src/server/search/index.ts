import "server-only";
import { and, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Locale } from "@/types";
import { db } from "@/server/db";
import { avsProfiles, courseModules, courses, newsPosts, resources } from "@/server/db/schema";
import {
  computeHighlightOffsets,
  normalizeSearchText,
  tokenizeSearchText,
} from "@/lib/search/normalize";
import {
  SEARCH_ENTITY_TYPES,
  type SearchEntityType,
  type SearchFilterType,
  type SearchGroupResult,
  type SearchResultItem,
  type SiteSearchResponse,
} from "@/lib/search/types";
import { scoreSearchCandidate } from "@/server/search/rank";
import {
  avsNameMap,
  localizeAvsName,
  localizeCourseCategory,
  localizeCourseLevel,
  localizeTrainerName,
} from "@/lib/arabic-locale";
import {
  SPECIALIST_CATEGORIES,
  getSpecialistCategoryMeta,
} from "@/lib/specialist-categories";
import { courses as courseTranslations, resources as resourceTranslations } from "@/lib/data";
import { formatMillimes } from "@/lib/i18n";

const COURSE_FIXTURE_SLUG_PATTERN =
  "^(stream-course|learn-course|course|preview-course|target-course|public-course|enrolled-course)-[0-9a-f]{8}-";
const RESOURCE_FIXTURE_SLUG_PATTERN = "^storage-authz-resource-[0-9a-f]{8}-";
const HOMEPAGE_PLACEHOLDER_PATTERN = "^(test|course|sum|demo|example|exemple|placeholder)$";

const MAX_QUERY_LEN = 100;
const CANDIDATE_LIMIT = 40;
const PROFILE_CANDIDATE_LIMIT = 30;

function escapeLike(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}

function truncateClean(text: string, maxLen = 165): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  const cut = clean.slice(0, maxLen - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > maxLen * 0.55 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

function buildSmartSnippet(
  primarySummary: string,
  extraBody: string | undefined,
  query: string,
  maxLen = 165,
): string {
  const summaryClean = primarySummary.replace(/\s+/g, " ").trim();
  if (summaryClean && computeHighlightOffsets(summaryClean, query, 1).length > 0) {
    return truncateClean(summaryClean, maxLen);
  }
  const extraClean = (extraBody ?? "").replace(/\s+/g, " ").trim();
  if (extraClean) {
    const hits = computeHighlightOffsets(extraClean, query, 1);
    if (hits.length > 0) {
      const center = hits[0].start;
      const start = Math.max(0, center - 45);
      const end = Math.min(extraClean.length, start + maxLen);
      const slice = extraClean.slice(start, end).trim();
      return `${start > 0 ? "…" : ""}${slice}${end < extraClean.length ? "…" : ""}`;
    }
  }
  return truncateClean(summaryClean || extraClean, maxLen);
}

function buildTokenAndClause(normColumnExpr: SQL, tokens: string[], normQuery: string): SQL {
  const tokenClauses = tokens.map(
    (token) => sql`${normColumnExpr} LIKE ${`%${escapeLike(token)}%`}`,
  );
  const exactTokensMatch = tokenClauses.length === 1 ? tokenClauses[0] : and(...tokenClauses)!;

  if (normQuery.length >= 3) {
    const fuzzyMatch = sql`(
      word_similarity(${normQuery}, ${normColumnExpr}) >= 0.28
      OR similarity(${normQuery}, left(${normColumnExpr}, 220)) >= 0.16
    )`;
    return or(exactTokensMatch, fuzzyMatch)!;
  }

  return exactTokensMatch;
}

function emptyGroups(): Record<SearchEntityType, SearchGroupResult> {
  return {
    formation: { type: "formation", total: 0, items: [] },
    resource: { type: "resource", total: 0, items: [] },
    news: { type: "news", total: 0, items: [] },
    avs: { type: "avs", total: 0, items: [] },
    specialist: { type: "specialist", total: 0, items: [] },
  };
}

export type SiteSearchInput = {
  query: string;
  locale: Locale;
  type?: SearchFilterType;
  limitPerGroup?: number;
};

export async function searchSiteContent(input: SiteSearchInput): Promise<SiteSearchResponse> {
  const rawQuery = input.query.normalize("NFKC").trim().slice(0, MAX_QUERY_LEN);
  const locale = input.locale;
  const filterType: SearchFilterType = input.type ?? "all";
  const limitPerGroup = Math.min(30, Math.max(1, input.limitPerGroup ?? 3));

  const normalizedQuery = normalizeSearchText(rawQuery);
  const tokens = tokenizeSearchText(rawQuery, { maxTokens: 8 });

  const groups = emptyGroups();

  if (rawQuery.length < 2 || !normalizedQuery || tokens.length === 0) {
    return {
      query: rawQuery,
      normalizedQuery,
      locale,
      type: filterType,
      total: 0,
      groups,
    };
  }

  const ar = locale === "ar";
  const en = locale === "en";
  const shouldQuery = (t: SearchEntityType) => filterType === "all" || filterType === t;

  // Map Arabic AVS names back to canonical Latin display names so Arabic searches match DB rows
  const matchedAvsLatinNames: string[] = [];
  for (const [latinName, meta] of Object.entries(avsNameMap)) {
    const normArName = normalizeSearchText(meta.ar);
    if (
      tokens.some((tok) => normArName.includes(tok))
      || (normalizedQuery.length >= 2 && normArName.includes(normalizedQuery))
    ) {
      matchedAvsLatinNames.push(latinName);
    }
  }

  // Map Arabic/French specialist category labels back to category keys
  const matchedSpecialistCategories: string[] = [];
  for (const cat of Object.values(SPECIALIST_CATEGORIES)) {
    const normCatText = normalizeSearchText(`${cat.labelFr} ${cat.labelAr} ${cat.badgeFr} ${cat.badgeAr}`);
    if (tokens.some((tok) => tok.length >= 3 && normCatText.includes(tok))) {
      matchedSpecialistCategories.push(cat.key);
    }
  }

  const {
    courseRows,
    resourceRows,
    newsRows,
    avsRows,
    specialistRows,
  } = await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL TRANSACTION READ ONLY`);
    await tx.execute(sql`SET LOCAL statement_timeout = '2500'`);

    // 1. Formations (title, summary, trainer, category + course_modules)
    let cRows: Array<{
      id: string;
      slug: string;
      titleFr: string;
      titleAr: string;
      summaryFr: string;
      summaryAr: string;
      category: string;
      level: string;
      mode: string;
      trainerName: string;
      durationMinutes: number;
      priceMillimes: number;
      featured: boolean;
      modulesFr: string;
      modulesAr: string;
    }> = [];

    if (shouldQuery("formation")) {
      const courseNormExpr = sql`public.anei_normalize_search(
        ${courses.titleFr} || ' ' || ${courses.titleAr} || ' ' ||
        ${courses.summaryFr} || ' ' || ${courses.summaryAr} || ' ' ||
        ${courses.trainerName} || ' ' || ${courses.category}
      )`;
      const moduleNormExpr = sql`public.anei_normalize_search(
        cm.title_fr || ' ' || cm.title_ar || ' ' || cm.description_fr || ' ' || cm.description_ar
      )`;
      const moduleMatchExists = sql`EXISTS (
        SELECT 1 FROM course_modules cm
        WHERE cm.course_id = ${courses.id}
          AND (${buildTokenAndClause(moduleNormExpr, tokens, normalizedQuery)})
      )`;

      const courseWhere = and(
        eq(courses.published, true),
        sql`${courses.slug} !~ ${COURSE_FIXTURE_SLUG_PATTERN}`,
        sql`${courses.category} != 'test'`,
        sql`lower(trim(${courses.titleFr})) !~ ${HOMEPAGE_PLACEHOLDER_PATTERN}`,
        sql`lower(trim(${courses.titleAr})) !~ ${HOMEPAGE_PLACEHOLDER_PATTERN}`,
        or(
          buildTokenAndClause(courseNormExpr, tokens, normalizedQuery),
          moduleMatchExists,
        )!,
      )!;

      cRows = await tx
        .select({
          id: courses.id,
          slug: courses.slug,
          titleFr: courses.titleFr,
          titleAr: courses.titleAr,
          summaryFr: courses.summaryFr,
          summaryAr: courses.summaryAr,
          category: courses.category,
          level: courses.level,
          mode: courses.mode,
          trainerName: courses.trainerName,
          durationMinutes: courses.durationMinutes,
          priceMillimes: courses.priceMillimes,
          featured: courses.featured,
          modulesFr: sql<string>`coalesce((
            SELECT string_agg(cm.title_fr || ' ' || cm.description_fr, ' • ' ORDER BY cm.position)
            FROM ${courseModules} cm
            WHERE cm.course_id = ${courses.id}
          ), '')`,
          modulesAr: sql<string>`coalesce((
            SELECT string_agg(cm.title_ar || ' ' || cm.description_ar, ' • ' ORDER BY cm.position)
            FROM ${courseModules} cm
            WHERE cm.course_id = ${courses.id}
          ), '')`,
        })
        .from(courses)
        .where(courseWhere)
        .orderBy(
          sql`word_similarity(${normalizedQuery}, ${courseNormExpr}) DESC`,
          sql`${courses.featured} DESC`,
        )
        .limit(CANDIDATE_LIMIT);
    }

    // 2. Resources / Guides
    let rRows: Array<{
      id: string;
      slug: string;
      titleFr: string;
      titleAr: string;
      descriptionFr: string;
      descriptionAr: string;
      audienceFr: string;
      audienceAr: string;
      type: string;
      level: string;
      priceMillimes: number;
    }> = [];

    if (shouldQuery("resource")) {
      const resourceNormExpr = sql`public.anei_normalize_search(
        ${resources.titleFr} || ' ' || ${resources.titleAr} || ' ' ||
        ${resources.descriptionFr} || ' ' || ${resources.descriptionAr} || ' ' ||
        ${resources.audienceFr} || ' ' || ${resources.audienceAr} || ' ' || ${resources.type}
      )`;
      const resourceWhere = and(
        eq(resources.published, true),
        sql`${resources.slug} !~ ${RESOURCE_FIXTURE_SLUG_PATTERN}`,
        buildTokenAndClause(resourceNormExpr, tokens, normalizedQuery),
      )!;

      rRows = await tx
        .select({
          id: resources.id,
          slug: resources.slug,
          titleFr: resources.titleFr,
          titleAr: resources.titleAr,
          descriptionFr: resources.descriptionFr,
          descriptionAr: resources.descriptionAr,
          audienceFr: resources.audienceFr,
          audienceAr: resources.audienceAr,
          type: resources.type,
          level: resources.level,
          priceMillimes: resources.priceMillimes,
        })
        .from(resources)
        .where(resourceWhere)
        .orderBy(sql`word_similarity(${normalizedQuery}, ${resourceNormExpr}) DESC`)
        .limit(CANDIDATE_LIMIT);
    }

    // 3. News Articles
    let nRows: Array<{
      id: string;
      slug: string;
      category: string;
      tagFr: string;
      tagAr: string;
      titleFr: string;
      titleAr: string;
      excerptFr: string;
      excerptAr: string;
      contentFr: string;
      contentAr: string;
      isFeatured: boolean;
      publishedAt: Date | null;
      createdAt: Date;
    }> = [];

    if (shouldQuery("news")) {
      const newsNormExpr = sql`public.anei_normalize_search(
        ${newsPosts.titleFr} || ' ' || ${newsPosts.titleAr} || ' ' ||
        ${newsPosts.excerptFr} || ' ' || ${newsPosts.excerptAr} || ' ' ||
        ${newsPosts.tagFr} || ' ' || ${newsPosts.tagAr} || ' ' ||
        ${newsPosts.contentFr} || ' ' || ${newsPosts.contentAr}
      )`;
      const newsWhere = and(
        eq(newsPosts.published, true),
        buildTokenAndClause(newsNormExpr, tokens, normalizedQuery),
      )!;

      nRows = await tx
        .select({
          id: newsPosts.id,
          slug: newsPosts.slug,
          category: newsPosts.category,
          tagFr: newsPosts.tagFr,
          tagAr: newsPosts.tagAr,
          titleFr: newsPosts.titleFr,
          titleAr: newsPosts.titleAr,
          excerptFr: newsPosts.excerptFr,
          excerptAr: newsPosts.excerptAr,
          contentFr: newsPosts.contentFr,
          contentAr: newsPosts.contentAr,
          isFeatured: newsPosts.isFeatured,
          publishedAt: newsPosts.publishedAt,
          createdAt: newsPosts.createdAt,
        })
        .from(newsPosts)
        .where(newsWhere)
        .orderBy(
          sql`word_similarity(${normalizedQuery}, ${newsNormExpr}) DESC`,
          sql`${newsPosts.isFeatured} DESC`,
        )
        .limit(CANDIDATE_LIMIT);
    }

    // 4. AVS Public Profiles (no private phone/email/notes)
    let aRows: Array<{
      id: string;
      slug: string | null;
      displayName: string;
      cityFr: string;
      cityAr: string;
      governorateFr: string;
      governorateAr: string;
      specialtyFr: string;
      specialtyAr: string;
      bioFr: string;
      bioAr: string;
      certified: boolean;
      verificationStatus: string;
      experienceYears: number;
      interventionDomains: string[] | null;
    }> = [];

    if (shouldQuery("avs")) {
      const avsNormExpr = sql`public.anei_normalize_search(
        ${avsProfiles.displayName} || ' ' ||
        ${avsProfiles.specialtyFr} || ' ' || ${avsProfiles.specialtyAr} || ' ' ||
        ${avsProfiles.cityFr} || ' ' || ${avsProfiles.cityAr} || ' ' ||
        ${avsProfiles.governorateFr} || ' ' || ${avsProfiles.governorateAr} || ' ' ||
        ${avsProfiles.bioFr} || ' ' || ${avsProfiles.bioAr} || ' ' ||
        coalesce(array_to_string(${avsProfiles.interventionDomains}, ' '), '')
      )`;
      const avsTextClause = buildTokenAndClause(avsNormExpr, tokens, normalizedQuery);
      const avsOrClauses: SQL[] = [avsTextClause];
      if (matchedAvsLatinNames.length > 0) {
        avsOrClauses.push(
          sql`${avsProfiles.displayName} IN (${sql.join(matchedAvsLatinNames.map((n) => sql`${n}`), sql`, `)})`,
        );
      }

      aRows = await tx
        .select({
          id: avsProfiles.id,
          slug: avsProfiles.slug,
          displayName: avsProfiles.displayName,
          cityFr: avsProfiles.cityFr,
          cityAr: avsProfiles.cityAr,
          governorateFr: avsProfiles.governorateFr,
          governorateAr: avsProfiles.governorateAr,
          specialtyFr: avsProfiles.specialtyFr,
          specialtyAr: avsProfiles.specialtyAr,
          bioFr: avsProfiles.bioFr,
          bioAr: avsProfiles.bioAr,
          certified: avsProfiles.certified,
          verificationStatus: avsProfiles.verificationStatus,
          experienceYears: avsProfiles.experienceYears,
          interventionDomains: avsProfiles.interventionDomains,
        })
        .from(avsProfiles)
        .where(
          and(
            eq(avsProfiles.visible, true),
            or(eq(avsProfiles.directoryType, "AVS"), isNull(avsProfiles.directoryType))!,
            or(...avsOrClauses)!,
          )!,
        )
        .orderBy(sql`${avsProfiles.certified} DESC`, sql`word_similarity(${normalizedQuery}, ${avsNormExpr}) DESC`)
        .limit(PROFILE_CANDIDATE_LIMIT);
    }

    // 5. Specialist Public Profiles (no private phone/email/notes)
    let sRows: Array<{
      id: string;
      slug: string | null;
      displayName: string;
      category: string | null;
      cityFr: string;
      cityAr: string;
      governorateFr: string;
      governorateAr: string;
      specialtyFr: string;
      specialtyAr: string;
      bioFr: string;
      bioAr: string;
      workplaceName: string | null;
      certified: boolean;
      verificationStatus: string;
    }> = [];

    if (shouldQuery("specialist")) {
      const specNormExpr = sql`public.anei_normalize_search(
        ${avsProfiles.displayName} || ' ' ||
        ${avsProfiles.specialtyFr} || ' ' || ${avsProfiles.specialtyAr} || ' ' ||
        ${avsProfiles.cityFr} || ' ' || ${avsProfiles.cityAr} || ' ' ||
        ${avsProfiles.governorateFr} || ' ' || ${avsProfiles.governorateAr} || ' ' ||
        ${avsProfiles.bioFr} || ' ' || ${avsProfiles.bioAr} || ' ' ||
        coalesce(${avsProfiles.workplaceName}, '')
      )`;
      const specOrClauses: SQL[] = [buildTokenAndClause(specNormExpr, tokens, normalizedQuery)];
      if (matchedSpecialistCategories.length > 0) {
        specOrClauses.push(
          sql`${avsProfiles.category} IN (${sql.join(matchedSpecialistCategories.map((c) => sql`${c}`), sql`, `)})`,
        );
      }

      sRows = await tx
        .select({
          id: avsProfiles.id,
          slug: avsProfiles.slug,
          displayName: avsProfiles.displayName,
          category: avsProfiles.category,
          cityFr: avsProfiles.cityFr,
          cityAr: avsProfiles.cityAr,
          governorateFr: avsProfiles.governorateFr,
          governorateAr: avsProfiles.governorateAr,
          specialtyFr: avsProfiles.specialtyFr,
          specialtyAr: avsProfiles.specialtyAr,
          bioFr: avsProfiles.bioFr,
          bioAr: avsProfiles.bioAr,
          workplaceName: avsProfiles.workplaceName,
          certified: avsProfiles.certified,
          verificationStatus: avsProfiles.verificationStatus,
        })
        .from(avsProfiles)
        .where(
          and(
            eq(avsProfiles.visible, true),
            eq(avsProfiles.directoryType, "SPECIALIST"),
            or(...specOrClauses)!,
          )!,
        )
        .orderBy(sql`${avsProfiles.certified} DESC`, sql`word_similarity(${normalizedQuery}, ${specNormExpr}) DESC`)
        .limit(PROFILE_CANDIDATE_LIMIT);
    }

    return {
      courseRows: cRows,
      resourceRows: rRows,
      newsRows: nRows,
      avsRows: aRows,
      specialistRows: sRows,
    };
  });

  // Score & format Formations
  if (shouldQuery("formation")) {
    const scored: SearchResultItem[] = [];
    for (const row of courseRows) {
      const translated = courseTranslations.find((c) => c.slug === row.slug);
      const title = ar ? row.titleAr : en ? translated?.title.en ?? row.titleFr : row.titleFr;
      const summary = ar ? row.summaryAr : en ? translated?.description.en ?? row.summaryFr : row.summaryFr;
      const modulesPrimary = ar ? row.modulesAr : row.modulesFr;
      const categoryLabel = localizeCourseCategory(row.category, locale);

      const scoreRes = scoreSearchCandidate(
        {
          titlePrimary: title,
          titleSecondary: ar ? row.titleFr : row.titleAr,
          bodyPrimary: `${summary} ${modulesPrimary} ${categoryLabel} ${localizeTrainerName(row.trainerName, locale)}`,
          bodySecondary: `${ar ? row.summaryFr : row.summaryAr} ${ar ? row.modulesFr : row.modulesAr} ${row.trainerName} ${row.category}`,
          boost: row.featured ? 15 : 0,
        },
        normalizedQuery,
        tokens,
      );
      if (!scoreRes) continue;

      const snippet = buildSmartSnippet(summary, modulesPrimary, rawQuery);
      const priceLabel = row.priceMillimes === 0
        ? (ar ? "مجاني" : en ? "Free" : "Gratuit")
        : formatMillimes(row.priceMillimes, locale);

      scored.push({
        id: row.id,
        type: "formation",
        slug: row.slug,
        href: `/${locale}/formations/${row.slug}`,
        title,
        snippet,
        badge: categoryLabel,
        meta: `${localizeCourseLevel(row.level, locale)} · ${Math.max(1, Math.round(row.durationMinutes / 60))}${ar ? " س" : "h"} · ${priceLabel}`,
        score: scoreRes.score,
        matchKind: scoreRes.matchKind,
        highlights: {
          title: computeHighlightOffsets(title, rawQuery),
          snippet: computeHighlightOffsets(snippet, rawQuery),
        },
      });
    }
    scored.sort((a, b) => b.score - a.score);
    groups.formation = {
      type: "formation",
      total: scored.length,
      items: scored.slice(0, limitPerGroup),
    };
  }

  // Score & format Resources / Guides
  if (shouldQuery("resource")) {
    const scored: SearchResultItem[] = [];
    const typeLabels: Record<string, { fr: string; ar: string; en: string }> = {
      guide: { fr: "Guide pratique", ar: "دليل عملي", en: "Practical guide" },
      sheet: { fr: "Grille de travail", ar: "شبكة عمل", en: "Working framework" },
      tool: { fr: "Boîte à outils", ar: "حقيبة أدوات", en: "Toolkit" },
      manual: { fr: "Manuel professionnel", ar: "دليل مهني", en: "Manual" },
    };

    for (const row of resourceRows) {
      const translated = resourceTranslations.find((r) => r.title.fr === row.titleFr);
      const title = ar ? row.titleAr : en ? translated?.title.en ?? row.titleFr : row.titleFr;
      const description = ar
        ? row.descriptionAr
        : en
          ? translated?.description.en ?? row.descriptionFr
          : row.descriptionFr;
      const audience = ar
        ? row.audienceAr
        : en
          ? translated?.audience.en ?? row.audienceFr
          : row.audienceFr;
      const badgeObj = typeLabels[row.type] ?? { fr: row.type, ar: row.type, en: row.type };
      const badge = ar ? badgeObj.ar : en ? badgeObj.en : badgeObj.fr;

      const scoreRes = scoreSearchCandidate(
        {
          titlePrimary: title,
          titleSecondary: ar ? row.titleFr : row.titleAr,
          bodyPrimary: `${description} ${audience} ${badge}`,
          bodySecondary: `${ar ? row.descriptionFr : row.descriptionAr} ${ar ? row.audienceFr : row.audienceAr} ${row.type}`,
        },
        normalizedQuery,
        tokens,
      );
      if (!scoreRes) continue;

      const snippet = buildSmartSnippet(description, audience, rawQuery);
      const priceLabel = row.priceMillimes === 0
        ? (ar ? "مجاني" : en ? "Free" : "Gratuit")
        : formatMillimes(row.priceMillimes, locale);

      scored.push({
        id: row.id,
        type: "resource",
        slug: row.slug,
        href: `/${locale}/bibliotheque?q=${encodeURIComponent(title)}`,
        title,
        snippet,
        badge,
        meta: `${audience} · ${priceLabel}`,
        score: scoreRes.score,
        matchKind: scoreRes.matchKind,
        highlights: {
          title: computeHighlightOffsets(title, rawQuery),
          snippet: computeHighlightOffsets(snippet, rawQuery),
        },
      });
    }
    scored.sort((a, b) => b.score - a.score);
    groups.resource = {
      type: "resource",
      total: scored.length,
      items: scored.slice(0, limitPerGroup),
    };
  }

  // Score & format News Articles
  if (shouldQuery("news")) {
    const scored: SearchResultItem[] = [];
    for (const row of newsRows) {
      const title = ar ? row.titleAr : row.titleFr;
      const excerpt = ar ? row.excerptAr : row.excerptFr;
      const content = ar ? row.contentAr : row.contentFr;
      const tag = ar ? row.tagAr : row.tagFr;

      const scoreRes = scoreSearchCandidate(
        {
          titlePrimary: title,
          titleSecondary: ar ? row.titleFr : row.titleAr,
          bodyPrimary: `${excerpt} ${content} ${tag}`,
          bodySecondary: `${ar ? row.excerptFr : row.excerptAr} ${ar ? row.contentFr : row.contentAr} ${ar ? row.tagFr : row.tagAr}`,
          boost: row.isFeatured ? 12 : 0,
        },
        normalizedQuery,
        tokens,
      );
      if (!scoreRes) continue;

      const snippet = buildSmartSnippet(excerpt, content, rawQuery);
      const pubDate = (row.publishedAt ?? row.createdAt).toISOString().slice(0, 10);

      scored.push({
        id: row.id,
        type: "news",
        slug: row.slug,
        href: `/${locale}/actualites/${row.slug}`,
        title,
        snippet,
        badge: tag,
        meta: pubDate,
        score: scoreRes.score,
        matchKind: scoreRes.matchKind,
        highlights: {
          title: computeHighlightOffsets(title, rawQuery),
          snippet: computeHighlightOffsets(snippet, rawQuery),
        },
      });
    }
    scored.sort((a, b) => b.score - a.score);
    groups.news = {
      type: "news",
      total: scored.length,
      items: scored.slice(0, limitPerGroup),
    };
  }

  // Score & format AVS Public Profiles
  if (shouldQuery("avs")) {
    const scored: SearchResultItem[] = [];
    for (const row of avsRows) {
      const localizedName = localizeAvsName(row.displayName, locale);
      const arabicName = avsNameMap[row.displayName]?.ar ?? row.displayName;
      const specialty = ar ? row.specialtyAr : row.specialtyFr;
      const city = ar ? row.cityAr : row.cityFr;
      const governorate = ar ? row.governorateAr : row.governorateFr;
      const bio = ar ? row.bioAr : row.bioFr;
      const domains = (row.interventionDomains ?? []).join(" ");
      const isCertified = row.certified && row.verificationStatus === "CERTIFIED_ACTIVE";

      const scoreRes = scoreSearchCandidate(
        {
          titlePrimary: localizedName,
          titleSecondary: ar ? row.displayName : arabicName,
          bodyPrimary: `${specialty} ${city} ${governorate} ${bio} ${domains}`,
          bodySecondary: `${ar ? row.specialtyFr : row.specialtyAr} ${ar ? row.cityFr : row.cityAr} ${ar ? row.governorateFr : row.governorateAr} ${ar ? row.bioFr : row.bioAr}`,
          boost: isCertified ? 15 : 0,
        },
        normalizedQuery,
        tokens,
      );
      if (!scoreRes) continue;

      const snippet = buildSmartSnippet(
        bio || specialty,
        `${specialty} · ${domains}`,
        rawQuery,
      );
      const badge = isCertified
        ? (ar ? "مرافق معتمد" : en ? "Certified AVS" : "AVS certifié")
        : (ar ? "مرافق مدرسي" : en ? "AVS" : "AVS");

      scored.push({
        id: row.id,
        type: "avs",
        slug: row.slug ?? row.id,
        href: `/${locale}/avs/${row.slug ?? row.id}`,
        title: localizedName,
        snippet,
        badge,
        meta: `${specialty} · ${city}`,
        score: scoreRes.score,
        matchKind: scoreRes.matchKind,
        highlights: {
          title: computeHighlightOffsets(localizedName, rawQuery),
          snippet: computeHighlightOffsets(snippet, rawQuery),
        },
      });
    }
    scored.sort((a, b) => b.score - a.score);
    groups.avs = {
      type: "avs",
      total: scored.length,
      items: scored.slice(0, limitPerGroup),
    };
  }

  // Score & format Specialist Public Profiles
  if (shouldQuery("specialist")) {
    const scored: SearchResultItem[] = [];
    for (const row of specialistRows) {
      const catMeta = getSpecialistCategoryMeta(row.category);
      const categoryLabel = ar ? catMeta.labelAr : catMeta.labelFr;
      const specialty = ar ? (row.specialtyAr || categoryLabel) : (row.specialtyFr || categoryLabel);
      const city = ar ? row.cityAr : row.cityFr;
      const governorate = ar ? row.governorateAr : row.governorateFr;
      const bio = ar ? row.bioAr : row.bioFr;
      const isCertified = row.certified && row.verificationStatus === "CERTIFIED_ACTIVE";

      const scoreRes = scoreSearchCandidate(
        {
          titlePrimary: row.displayName,
          titleSecondary: categoryLabel,
          bodyPrimary: `${categoryLabel} ${specialty} ${city} ${governorate} ${row.workplaceName ?? ""} ${bio}`,
          bodySecondary: `${catMeta.labelFr} ${catMeta.labelAr} ${row.specialtyFr} ${row.specialtyAr} ${row.cityFr} ${row.cityAr}`,
          boost: isCertified ? 15 : 0,
        },
        normalizedQuery,
        tokens,
      );
      if (!scoreRes) continue;

      const snippet = buildSmartSnippet(bio || specialty, `${categoryLabel} · ${row.workplaceName ?? ""}`, rawQuery);

      scored.push({
        id: row.id,
        type: "specialist",
        slug: row.slug ?? row.id,
        href: `/${locale}/specialistes/${row.slug ?? row.id}`,
        title: row.displayName,
        snippet,
        badge: ar ? catMeta.badgeAr : catMeta.badgeFr,
        meta: `${specialty} · ${city}`,
        score: scoreRes.score,
        matchKind: scoreRes.matchKind,
        highlights: {
          title: computeHighlightOffsets(row.displayName, rawQuery),
          snippet: computeHighlightOffsets(snippet, rawQuery),
        },
      });
    }
    scored.sort((a, b) => b.score - a.score);
    groups.specialist = {
      type: "specialist",
      total: scored.length,
      items: scored.slice(0, limitPerGroup),
    };
  }

  const total = SEARCH_ENTITY_TYPES.reduce((acc, t) => acc + groups[t].total, 0);

  return {
    query: rawQuery,
    normalizedQuery,
    locale,
    type: filterType,
    total,
    groups,
  };
}
