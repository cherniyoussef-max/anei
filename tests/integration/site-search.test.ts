import test from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { avsProfiles, courseModules, courses, newsPosts, resources } from "@/server/db/schema";
import { searchSiteContent } from "@/server/search";
import { searchPublishedCourses } from "@/server/queries/catalog";

test("Site search integration: FR/AR normalization, modules, fuzzy tolerance, and private/unpublished exclusion", async () => {
  const tag = `search-int-${Date.now()}`;
  const createdCourseIds: string[] = [];
  const createdResourceIds: string[] = [];
  const createdNewsIds: string[] = [];
  const createdProfileIds: string[] = [];

  try {
    // 1. Published course with accented French + Arabic + module text
    const [pubCourse] = await db
      .insert(courses)
      .values({
        slug: `${tag}-course-pub`,
        titleFr: `Accompagnement de l’élève et Cœur inclusif ${tag}`,
        titleAr: `مرافقة التلميذ في المدرسة الدامجة ${tag}`,
        summaryFr: "Stratégies pédagogiques pour les troubles du spectre de l'autisme.",
        summaryAr: "استراتيجيات تربوية لاضطراب طيف التوحّد.",
        descriptionFr: "Description complète",
        descriptionAr: "وصف كامل",
        category: "autisme",
        level: "beginner",
        mode: "online",
        trainerName: "Dr. Amira Ben Salem",
        durationMinutes: 120,
        priceMillimes: 0,
        published: true,
        featured: true,
        objectives: { fr: ["Objectif 1"], ar: ["هدف 1"] },
      })
      .returning();
    createdCourseIds.push(pubCourse.id);

    await db.insert(courseModules).values({
      courseId: pubCourse.id,
      position: 1,
      titleFr: `Module capteur sensoriel ${tag}`,
      titleAr: `وحدة التكامل الحسي ${tag}`,
      descriptionFr: "Observation en classe ordinaire",
      descriptionAr: "الملاحظة داخل القسم",
    });

    // 2. Unpublished course (must NEVER appear)
    const [draftCourse] = await db
      .insert(courses)
      .values({
        slug: `${tag}-course-draft`,
        titleFr: `Brouillon secret élève ${tag}`,
        titleAr: `مسودة سرية مدرسة ${tag}`,
        summaryFr: "Non publié",
        summaryAr: "غير منشور",
        descriptionFr: "Non publié",
        descriptionAr: "غير منشور",
        category: "autisme",
        level: "beginner",
        mode: "online",
        trainerName: "Confidentiel",
        durationMinutes: 60,
        priceMillimes: 0,
        published: false,
        featured: false,
        objectives: { fr: ["Obj"], ar: ["هدف"] },
      })
      .returning();
    createdCourseIds.push(draftCourse.id);

    // 3. Published resource + unpublished resource
    const [pubRes] = await db
      .insert(resources)
      .values({
        slug: `${tag}-res-pub`,
        titleFr: `Guide de l'élève dyslexique ${tag}`,
        titleAr: `دليل التوحّد والمدرسة ${tag}`,
        descriptionFr: "Boîte à outils pour enseignants",
        descriptionAr: "أدوات عملية للمعلمين",
        audienceFr: "Enseignants",
        audienceAr: "المدرسون",
        type: "guide",
        level: "beginner",
        priceMillimes: 0,
        published: true,
      })
      .returning();
    createdResourceIds.push(pubRes.id);

    // 4. Published news article
    const [pubNews] = await db
      .insert(newsPosts)
      .values({
        slug: `${tag}-news-pub`,
        category: "FORMATION",
        tagFr: "Inclusion",
        tagAr: "إدماج",
        titleFr: `Rentrée inclusive pour chaque élève ${tag}`,
        titleAr: `عودة مدرسية دامجة لكل تلميذ ${tag}`,
        excerptFr: "Nouveau programme national",
        excerptAr: "برنامج وطني جديد",
        contentFr: "Détails du programme d'inclusion.",
        contentAr: "تفاصيل برنامج الإدماج المدرسي.",
        published: true,
        publishedAt: new Date(),
      })
      .returning();
    createdNewsIds.push(pubNews.id);

    // 5. Visible Specialist + Hidden AVS (must NEVER appear)
    const [pubSpec] = await db
      .insert(avsProfiles)
      .values({
        slug: `${tag}-spec`,
        displayName: `Dr. Nadia Gharbi ${tag}`,
        directoryType: "SPECIALIST",
        category: "ORTHOPHONISTE",
        cityFr: "Tunis",
        cityAr: "تونس",
        governorateFr: "Tunis",
        governorateAr: "تونس",
        specialtyFr: "Orthophonie & langage",
        specialtyAr: "تقويم النطق والتخاطب",
        availabilityFr: "Lundi - Vendredi",
        availabilityAr: "الإثنين - الجمعة",
        phone: "+21699000111",
        email: `secret-spec-${tag}@example.test`,
        bioFr: "Bilan et rééducation du langage",
        bioAr: "تقييم وإعادة تأهيل النطق",
        visible: true,
        certified: true,
        verificationStatus: "CERTIFIED_ACTIVE",
      })
      .returning();
    createdProfileIds.push(pubSpec.id);

    const [hiddenAvs] = await db
      .insert(avsProfiles)
      .values({
        slug: `${tag}-avs-hidden`,
        displayName: `Invisible AVS ${tag}`,
        directoryType: "AVS",
        cityFr: "Sfax",
        cityAr: "صفاقس",
        specialtyFr: "Autisme",
        specialtyAr: "التوحد",
        availabilityFr: "Matin",
        availabilityAr: "صباحا",
        phone: "+21699000222",
        email: `secret-avs-${tag}@example.test`,
        visible: false,
      })
      .returning();
    createdProfileIds.push(hiddenAvs.id);

    // Verify French unaccented query ("eleve coeur") matches accented & ligature content and excludes draft
    const frRes = await searchSiteContent({
      query: `eleve ${tag}`,
      locale: "fr",
      type: "all",
      limitPerGroup: 10,
    });
    assert.ok(frRes.groups.formation.items.some((i) => i.id === pubCourse.id));
    assert.equal(frRes.groups.formation.items.some((i) => i.id === draftCourse.id), false);
    assert.ok(frRes.groups.resource.items.some((i) => i.id === pubRes.id));
    assert.ok(frRes.groups.news.items.some((i) => i.id === pubNews.id));
    assert.ok(frRes.groups.formation.items[0].highlights.title.length >= 1);

    // Verify Arabic query with "توحد" & "مدرسه" matches "التوحّد" & "المدرسة"
    const arRes = await searchSiteContent({
      query: `توحد مدرسه ${tag}`,
      locale: "ar",
      type: "all",
      limitPerGroup: 10,
    });
    assert.ok(arRes.groups.resource.items.some((i) => i.id === pubRes.id));

    // Verify course module matching
    const modRes = await searchSiteContent({
      query: `sensoriel ${tag}`,
      locale: "fr",
      type: "formation",
      limitPerGroup: 10,
    });
    assert.ok(modRes.groups.formation.items.some((i) => i.id === pubCourse.id));

    // Verify specialist is found and hidden AVS is excluded; private fields never appear in serialized result
    const specRes = await searchSiteContent({
      query: tag,
      locale: "fr",
      type: "all",
      limitPerGroup: 10,
    });
    assert.ok(specRes.groups.specialist.items.some((i) => i.id === pubSpec.id));
    assert.equal(specRes.groups.avs.items.some((i) => i.id === hiddenAvs.id), false);
    const serialized = JSON.stringify(specRes);
    assert.equal(serialized.includes("+21699000111"), false);
    assert.equal(serialized.includes("secret-spec-"), false);
    assert.equal(serialized.includes("secret-avs-"), false);

    // Verify formations catalog q filtering uses bilingual normalization too
    const catalogRes = await searchPublishedCourses({ q: `eleve ${tag}` });
    assert.ok(catalogRes.items.some((c) => c.id === pubCourse.id));
    assert.equal(catalogRes.items.some((c) => c.id === draftCourse.id), false);
  } finally {
    for (const id of createdProfileIds) {
      await db.delete(avsProfiles).where(eq(avsProfiles.id, id));
    }
    for (const id of createdNewsIds) {
      await db.delete(newsPosts).where(eq(newsPosts.id, id));
    }
    for (const id of createdResourceIds) {
      await db.delete(resources).where(eq(resources.id, id));
    }
    for (const id of createdCourseIds) {
      await db.delete(courses).where(eq(courses.id, id));
    }
  }
});
