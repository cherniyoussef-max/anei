import test from "node:test";
import assert from "node:assert/strict";
import {
  computeHighlightOffsets,
  normalizeSearchText,
  tokenizeSearchText,
  trigramSimilarity,
} from "../../src/lib/search/normalize";
import { scoreSearchCandidate } from "../../src/server/search/rank";

test("French normalization handles case, accents, ligatures, apostrophes, hyphens, elisions, and light plurals", () => {
  assert.equal(normalizeSearchText("eleve"), normalizeSearchText("élève"));
  assert.equal(normalizeSearchText("élèves"), normalizeSearchText("Élève"));
  assert.equal(normalizeSearchText("Cœur"), "coeur");
  assert.equal(normalizeSearchText("Œuvre éducative"), "oeuvre educative");
  assert.equal(normalizeSearchText("ex-æquo"), "ex aequo");
  assert.equal(normalizeSearchText("l'autisme"), "autisme");
  assert.equal(normalizeSearchText("l’éducation inclusive"), "education inclusive");
  assert.equal(normalizeSearchText("d'apprentissage"), "apprentissage");
  assert.equal(normalizeSearchText("sous-titre pédagogique"), "sous titre pedagogique");
  assert.equal(normalizeSearchText("formations certifiantes"), "formation certifiante");
  assert.equal(normalizeSearchText("niveaux scolaires"), "niveau scolaire");
  // Invariant French words & short acronyms must stay intact
  assert.equal(normalizeSearchText("cours"), "cours");
  assert.equal(normalizeSearchText("AVS TSA DYS"), "avs tsa dys");
  assert.equal(normalizeSearchText("accès progrès"), "acces progres");
});

test("Arabic normalization handles harakat, tatweel, alef/teh/alef-maksura/hamza, digits, and ال prefix", () => {
  assert.equal(normalizeSearchText("التوحد"), normalizeSearchText("توحد"));
  assert.equal(normalizeSearchText("التَّوَحُّد"), "توحد");
  assert.equal(normalizeSearchText("تـــوحّد"), "توحد");
  assert.equal(normalizeSearchText("مدرسة"), normalizeSearchText("مدرسه"));
  assert.equal(normalizeSearchText("المدرسة"), "مدرسه");
  assert.equal(normalizeSearchText("أطفال إعاقة آفاق ٱدماج"), "اطفال اعاقه افاق ادماج");
  assert.equal(normalizeSearchText("مستوى"), normalizeSearchText("مستوي"));
  assert.equal(normalizeSearchText("مسؤول طرائق"), "مسوول طرايق");
  assert.equal(normalizeSearchText("دورة ٢٠٢٦"), "دوره 2026");
  // Short / relative pronouns not corrupted
  assert.equal(normalizeSearchText("ال"), "ال");
  assert.equal(normalizeSearchText("إلى"), "الي");
});

test("tokenizeSearchText deduplicates and bounds tokens cleanly", () => {
  const tokens = tokenizeSearchText("L'éducation de l'élève : éducation et élèves !");
  assert.deepEqual(tokens, ["education", "de", "eleve", "et"]);
});

test("computeHighlightOffsets returns accurate UTF-16 ranges for French and Arabic normalized matches", () => {
  const frText = "Accompagnement de l’élève en classe";
  const frRanges = computeHighlightOffsets(frText, "eleve");
  assert.equal(frRanges.length, 1);
  assert.equal(frText.slice(frRanges[0].start, frRanges[0].end), "élève");

  const arText = "الدليل الشامل: اضطراب طيف التوحّد في المدرسة";
  const arRanges = computeHighlightOffsets(arText, "توحد مدرسه");
  assert.equal(arRanges.length, 2);
  assert.equal(arText.slice(arRanges[0].start, arRanges[0].end), "التوحّد");
  assert.equal(arText.slice(arRanges[1].start, arRanges[1].end), "المدرسة");
});

test("ranking order strictly follows: exact phrase > all tokens prefix > title match > body match > fuzzy", () => {
  const query = "trouble autisme";
  const normQuery = normalizeSearchText(query);
  const tokens = tokenizeSearchText(query);

  const exactTitle = scoreSearchCandidate(
    {
      titlePrimary: "Trouble autisme : guide complet",
      bodyPrimary: "Introduction générale",
    },
    normQuery,
    tokens,
  );

  const exactBody = scoreSearchCandidate(
    {
      titlePrimary: "Guide pédagogique général",
      bodyPrimary: "Ce document traite du trouble autisme en milieu scolaire",
    },
    normQuery,
    tokens,
  );

  const allPrefixTitle = scoreSearchCandidate(
    {
      titlePrimary: "Troubles du spectre autistique",
      bodyPrimary: "Contenu",
    },
    normalizeSearchText("troub autis"),
    tokenizeSearchText("troub autis"),
  );

  const partialTitle = scoreSearchCandidate(
    {
      titlePrimary: "Accompagnement de l'autisme en classe",
      bodyPrimary: "Stratégies face au trouble",
    },
    normQuery,
    tokens,
  );

  const bodyOnly = scoreSearchCandidate(
    {
      titlePrimary: "Accompagnement scolaire quotidien",
      bodyPrimary: "Stratégies pour trouble scolaire et autisme léger",
    },
    normQuery,
    tokens,
  );

  const fuzzyTitle = scoreSearchCandidate(
    {
      titlePrimary: "Troble autsime",
      bodyPrimary: "Contenu",
    },
    normQuery,
    tokens,
  );

  assert.ok(exactTitle && exactBody && allPrefixTitle && partialTitle && bodyOnly && fuzzyTitle);
  assert.equal(exactTitle.matchKind, "exact_phrase");
  assert.equal(exactBody.matchKind, "exact_phrase");
  assert.equal(allPrefixTitle.matchKind, "all_prefix");
  assert.equal(partialTitle.matchKind, "title");
  assert.equal(bodyOnly.matchKind, "body");
  assert.equal(fuzzyTitle.matchKind, "fuzzy");

  assert.ok(exactTitle.score > exactBody.score, "exact phrase in title must outrank exact phrase in body");
  assert.ok(exactBody.score > allPrefixTitle.score, "exact phrase must outrank all tokens prefix");
  assert.ok(allPrefixTitle.score > partialTitle.score, "all tokens prefix must outrank partial title match");
  assert.ok(partialTitle.score > bodyOnly.score, "title match must outrank body match");
  assert.ok(bodyOnly.score > fuzzyTitle.score, "body match must outrank fuzzy typo match");
});

test("Arabic ranking and fuzzy typo tolerance work across scripts", () => {
  const query = "طيف توحد";
  const normQuery = normalizeSearchText(query);
  const tokens = tokenizeSearchText(query);

  const exactAr = scoreSearchCandidate(
    {
      titlePrimary: "طيف التوحّد في المدرسة",
      bodyPrimary: "مرافقة التلميذ",
    },
    normQuery,
    tokens,
  );

  const bodyAr = scoreSearchCandidate(
    {
      titlePrimary: "دليل المرافق المدرسي",
      bodyPrimary: "ممارسات تربوية حول طيف وأعراض التوحد",
    },
    normQuery,
    tokens,
  );

  const fuzzyAr = scoreSearchCandidate(
    {
      titlePrimary: "التوحد",
      bodyPrimary: "",
    },
    normalizeSearchText("توححد"),
    tokenizeSearchText("توححد"),
  );

  assert.ok(exactAr && bodyAr && fuzzyAr);
  assert.ok(exactAr.score > bodyAr.score);
  assert.equal(fuzzyAr.matchKind, "fuzzy");
  assert.ok(trigramSimilarity(normalizeSearchText("autsime"), normalizeSearchText("autisme")) >= 0.36);
});
