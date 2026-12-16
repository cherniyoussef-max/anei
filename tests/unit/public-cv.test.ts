import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  PUBLIC_CV_ABOUT_MAX,
  PUBLIC_CV_SKILL_MAX,
  PUBLIC_CV_SKILLS_MAX,
  RESERVED_PUBLIC_CV_SLUGS,
  publicCvUpdateSchema,
  suggestSlugFromInput,
  validatePublicCvSlug,
} from "../../src/modules/public-cv/domain/validation";
import {
  buildPublicCvProjection,
  formatPractitionerLevelBadge,
  sanitizePublicPhotoUrl,
} from "../../src/modules/public-cv/domain/projection";
import { buildQrVectorData, encodeQrMatrix, renderQrSvgString } from "../../src/lib/qr-core";
import { generateCertificatePdf } from "../../src/server/services/pdf-certificate";

test("slug validation accepts valid lowercase slugs 3-40 chars and rejects invalid or reserved ones", () => {
  for (const ok of ["abc", "amira-ben-ali", "avs-tunis-2026", "a".repeat(40)]) {
    const res = validatePublicCvSlug(ok);
    assert.equal(res.ok, true, `Expected "${ok}" to be valid`);
  }

  assert.deepEqual(validatePublicCvSlug(""), { ok: false, reason: "EMPTY" });
  assert.deepEqual(validatePublicCvSlug("ab"), { ok: false, reason: "TOO_SHORT" });
  assert.deepEqual(validatePublicCvSlug("a".repeat(41)), { ok: false, reason: "TOO_LONG" });

  for (const badChars of [
    "Amira",
    "USER",
    "amira ben",
    "amira_ben",
    "-amira",
    "amira-",
    "amira--ben",
    "<script>",
    "amira/test",
    "أميرة",
  ]) {
    const res = validatePublicCvSlug(badChars);
    assert.equal(res.ok, false, `Expected "${badChars}" to fail`);
    if (!res.ok) assert.equal(res.reason, "INVALID_CHARS");
  }

  for (const reserved of ["admin", "api", "settings", "verifier", "anei", "sitemap", "dashboard", "avs", "specialistes", "login"]) {
    assert.equal(RESERVED_PUBLIC_CV_SLUGS.has(reserved), true);
    assert.deepEqual(validatePublicCvSlug(reserved), { ok: false, reason: "RESERVED" });
  }
  assert.equal(RESERVED_PUBLIC_CV_SLUGS.has("cv"), true);
  assert.deepEqual(validatePublicCvSlug("cv"), { ok: false, reason: "TOO_SHORT" });
});

test("suggestSlugFromInput produces clean ASCII lowercase slug suggestions", () => {
  assert.equal(suggestSlugFromInput("Amira Ben Ali"), "amira-ben-ali");
  assert.equal(suggestSlugFromInput("Élodie Chérif — AVS"), "elodie-cherif-avs");
  assert.equal(suggestSlugFromInput("  Test__123  "), "test-123");
});

test("publicCvUpdateSchema enforces bounds, strict keys, and requires slug when enabled", () => {
  const valid = publicCvUpdateSchema.safeParse({
    enabled: true,
    indexingEnabled: false,
    slug: "amira-ben-ali",
    headlineFr: "Accompagnante scolaire",
    headlineAr: "مرافقة حياة مدرسية",
    aboutFr: "Parcours inclusif.",
    aboutAr: "مسار دامج.",
    skills: ["TSA", "TDAH", "tsa"], // deduplicates case-insensitively
    showCertificates: true,
    showTracks: true,
    showLevel: true,
    selectedCertificateIds: ["11111111-1111-4111-8111-111111111111"],
  });
  assert.equal(valid.success, true);
  if (valid.success) {
    assert.deepEqual(valid.data.skills, ["TSA", "TDAH"]);
  }

  const missingSlugWhenEnabled = publicCvUpdateSchema.safeParse({
    enabled: true,
    indexingEnabled: false,
    slug: null,
    headlineFr: "",
    headlineAr: "",
    aboutFr: "",
    aboutAr: "",
    skills: [],
    showCertificates: true,
    showTracks: true,
    showLevel: true,
    selectedCertificateIds: [],
  });
  assert.equal(missingSlugWhenEnabled.success, false);

  const tooManySkills = publicCvUpdateSchema.safeParse({
    enabled: false,
    indexingEnabled: false,
    slug: null,
    headlineFr: "",
    headlineAr: "",
    aboutFr: "",
    aboutAr: "",
    skills: Array.from({ length: PUBLIC_CV_SKILLS_MAX + 1 }, (_, i) => `Skill ${i}`),
    showCertificates: true,
    showTracks: true,
    showLevel: true,
    selectedCertificateIds: [],
  });
  assert.equal(tooManySkills.success, false);

  const tooLongAbout = publicCvUpdateSchema.safeParse({
    enabled: false,
    indexingEnabled: false,
    slug: null,
    headlineFr: "",
    headlineAr: "",
    aboutFr: "x".repeat(PUBLIC_CV_ABOUT_MAX + 1),
    aboutAr: "",
    skills: [],
    showCertificates: true,
    showTracks: true,
    showLevel: true,
    selectedCertificateIds: [],
  });
  assert.equal(tooLongAbout.success, false);

  const tooLongSkill = publicCvUpdateSchema.safeParse({
    enabled: false,
    indexingEnabled: false,
    slug: null,
    headlineFr: "",
    headlineAr: "",
    aboutFr: "",
    aboutAr: "",
    skills: ["x".repeat(PUBLIC_CV_SKILL_MAX + 1)],
    showCertificates: true,
    showTracks: true,
    showLevel: true,
    selectedCertificateIds: [],
  });
  assert.equal(tooLongSkill.success, false);

  const extraField = publicCvUpdateSchema.safeParse({
    enabled: false,
    indexingEnabled: false,
    slug: null,
    headlineFr: "",
    headlineAr: "",
    aboutFr: "",
    aboutAr: "",
    skills: [],
    showCertificates: true,
    showTracks: true,
    showLevel: true,
    selectedCertificateIds: [],
    userId: "attacker-override",
  });
  assert.equal(extraField.success, false);
});

test("buildPublicCvProjection strictly excludes all private fields and values", () => {
  const privateValues = [
    "private-user-id-999",
    "amira.private@example.com",
    "+21699111222",
    "Tunis El Manar 2",
    "1994-05-12",
    "CIN-09876543",
    "TN59-RIB-SECRET-0001",
    "b3-criminal-record.pdf",
    "Youssef (child)",
    "private/cert-s3-key.pdf",
    "ANEI-INTERNAL-CODE-001",
  ];

  // Construct poisoned input objects simulating accidental DB column leaks
  const poisonedHolder = {
    name: "Amira Ben Ali",
    photoUrl: "https://cdn.anei.tn/avatars/amira.webp",
    userId: privateValues[0],
    email: privateValues[1],
    phone: privateValues[2],
    city: privateValues[3],
    cityFr: privateValues[3],
    governorate: "Tunis",
    address: privateValues[3],
    birthDate: privateValues[4],
    nationalId: privateValues[5],
    rib: privateValues[6],
    b3Document: privateValues[7],
    children: [{ name: privateValues[8] }],
  };

  const selectedCertId = "11111111-1111-4111-8111-111111111111";
  const unselectedCertId = "22222222-2222-4222-8222-222222222222";
  const revokedCertId = "33333333-3333-4333-8333-333333333333";

  const projection = buildPublicCvProjection({
    cv: {
      slug: "amira-ben-ali",
      enabled: true,
      indexingEnabled: false,
      headlineFr: "AVS Inclusive",
      headlineAr: "مرافقة مدرسية",
      aboutFr: "Accompagnement scolaire bienveillant.",
      aboutAr: "مرافقة مدرسية دامجة.",
      skills: ["TSA", "Pédagogie inclusive"],
      showCertificates: true,
      showTracks: true,
      showLevel: true,
      selectedCertificateIds: [selectedCertId, revokedCertId],
      updatedAt: new Date("2026-12-01T10:00:00Z"),
    },
    holder: poisonedHolder,
    ownedCertificates: [
      {
        id: selectedCertId,
        courseTitleFr: "Fondamentaux TSA",
        courseTitleAr: "أساسيات طيف التوحد",
        issuedAt: new Date("2026-10-15T00:00:00Z"),
        verificationCode: "abcdef1234567890abcdef1234567890",
        revokedAt: null,
        fileUrl: privateValues[9],
        code: privateValues[10],
        userId: privateValues[0],
      } as never,
      {
        id: unselectedCertId,
        courseTitleFr: "Cours non sélectionné",
        courseTitleAr: "دورة غير مختارة",
        issuedAt: new Date("2026-09-01T00:00:00Z"),
        verificationCode: "99999999999999999999999999999999",
        revokedAt: null,
      },
      {
        id: revokedCertId,
        courseTitleFr: "Certificat révoqué",
        courseTitleAr: "شهادة ملغاة",
        issuedAt: new Date("2026-08-01T00:00:00Z"),
        verificationCode: "88888888888888888888888888888888",
        revokedAt: new Date("2026-11-01T00:00:00Z"),
      },
    ],
    completedTracks: [
      {
        trackId: "track-1",
        slug: "parcours-avs",
        field: "AVS",
        titleFr: "Parcours AVS Certifiant",
        titleAr: "مسار مرافق الحياة المدرسية",
        completedAt: new Date("2026-11-20T00:00:00Z"),
      },
    ],
    practitionerStatus: {
      status: "ACTIVE",
      target: "AVS",
      level: 2,
      levelLabelFr: "Niveau 2",
      levelLabelAr: "المستوى 2",
      approvedAt: new Date("2026-11-25T00:00:00Z"),
      renewalDueAt: new Date("2027-11-25T00:00:00Z"),
    },
  });

  assert.ok(projection);

  const forbiddenKeys = new Set([
    "userId",
    "email",
    "phone",
    "contactPhone",
    "whatsappPhone",
    "city",
    "cityFr",
    "cityAr",
    "governorate",
    "governorateFr",
    "governorateAr",
    "address",
    "addressFr",
    "addressAr",
    "birthDate",
    "dateOfBirth",
    "nationalId",
    "documents",
    "rib",
    "b3",
    "b3Document",
    "children",
    "childName",
    "fileUrl",
    "code",
    "revokedAt",
    "revokedReason",
  ]);

  const seenKeys: string[] = [];
  const serializedValues: string[] = [];
  function walk(node: unknown) {
    if (node === null || node === undefined || node instanceof Date) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (typeof node === "object") {
      for (const [k, v] of Object.entries(node)) {
        seenKeys.push(k);
        walk(v);
      }
      return;
    }
    serializedValues.push(String(node));
  }
  walk(projection);

  for (const key of seenKeys) {
    assert.equal(forbiddenKeys.has(key), false, `Private key "${key}" leaked into public projection`);
  }
  const joined = serializedValues.join(" | ");
  for (const secret of privateValues) {
    assert.equal(joined.includes(secret), false, `Private value "${secret}" leaked into public projection`);
  }

  assert.equal(projection.certificates.length, 1);
  assert.equal(projection.certificates[0]?.id, selectedCertId);
  assert.equal(projection.practitionerBadge?.level, 2);
  assert.equal(formatPractitionerLevelBadge(projection.practitionerBadge!, "fr"), "AVS certifié · Niveau 2");
  assert.equal(formatPractitionerLevelBadge(projection.practitionerBadge!, "ar"), "مرافق حياة مدرسية معتمد · المستوى 2");

  // Disabled CV must project to null
  assert.equal(
    buildPublicCvProjection({
      cv: {
        slug: "amira-ben-ali",
        enabled: false,
        indexingEnabled: false,
        headlineFr: "",
        headlineAr: "",
        aboutFr: "",
        aboutAr: "",
        skills: [],
        showCertificates: true,
        showTracks: true,
        showLevel: true,
        selectedCertificateIds: [],
        updatedAt: new Date(),
      },
      holder: { name: "Amira" },
      ownedCertificates: [],
      completedTracks: [],
      practitionerStatus: null,
    }),
    null,
  );
});

test("sanitizePublicPhotoUrl allows only safe relative or HTTPS URLs", () => {
  assert.equal(sanitizePublicPhotoUrl("https://cdn.anei.tn/img.webp"), "https://cdn.anei.tn/img.webp");
  assert.equal(sanitizePublicPhotoUrl("/media/user.webp"), "/media/user.webp");
  assert.equal(sanitizePublicPhotoUrl("javascript:alert(1)"), null);
  assert.equal(sanitizePublicPhotoUrl("data:image/svg+xml,<svg onload=alert(1)>"), null);
  assert.equal(sanitizePublicPhotoUrl("//evil.example/a.png"), null);
  assert.equal(sanitizePublicPhotoUrl("http://insecure.example/a.png"), null);
});

test("QR generator and PDF certificate generator produce valid outputs with verification URL", () => {
  const verifyUrl = "https://platform.anei.tn/fr/verifier/abcdef1234567890abcdef1234567890";
  const matrix = encodeQrMatrix(verifyUrl);
  assert.ok(matrix.size >= 21);
  assert.equal(matrix.modules.length, matrix.size);

  const vector = buildQrVectorData(verifyUrl);
  assert.ok(vector.pathD.startsWith("M"));
  const svg = renderQrSvgString(vector, { label: "Cert QR" });
  assert.equal(svg.startsWith("<svg "), true);
  assert.equal(svg.includes("<script"), false);
  assert.equal(svg.includes(vector.pathD), true);

  const pdf = generateCertificatePdf({
    studentName: "Amira Ben Ali",
    courseTitle: "Accompagnement TSA",
    certificateCode: "ANEI-2026-TEST0001",
    issuedAt: new Date("2026-12-01T00:00:00Z"),
    verificationUrl: verifyUrl,
  });
  const text = pdf.toString("latin1");
  assert.equal(text.startsWith("%PDF-1.4"), true);
  assert.equal(text.includes("Scan QR to verify"), true);
  assert.equal(text.includes(verifyUrl), true);
});

test("public CV security contracts: origin, preview read-only, rate limiting, and noindex/404", async () => {
  const apiRoute = await readFile("src/app/api/account/public-cv/route.ts", "utf8");
  assert.equal(apiRoute.includes("isTrustedMutation(request)"), true);
  assert.equal(apiRoute.includes("rejectIfPreviewReadOnly(request.headers)"), true);
  assert.equal(apiRoute.includes("getSessionFromRequest(request.headers)"), true);
  assert.equal(apiRoute.includes("consumeRateLimit("), true);

  const publicPage = await readFile("src/app/cv-public/[locale]/[slug]/page.tsx", "utf8");
  assert.equal(publicPage.includes("notFound()"), true);
  assert.equal(publicPage.includes("permanentRedirect("), true);
  assert.equal(publicPage.includes("cv.indexingEnabled"), true);
  assert.equal(publicPage.includes("dangerouslySetInnerHTML"), false);

  const verifyPage = await readFile("src/app/[locale]/(site)/verifier/[code]/page.tsx", "utf8");
  assert.equal(verifyPage.includes("consumeRateLimit("), true);
  assert.equal(verifyPage.includes("verifyCertificateByCodeConstantTime("), true);
  assert.equal(verifyPage.includes("email"), false);
});
