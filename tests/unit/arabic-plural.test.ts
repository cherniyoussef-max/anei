import test from "node:test";
import assert from "node:assert/strict";
import { selectArabicNounForm } from "@/lib/arabic-locale";

const CARD_FORMS = {
  singular: "بطاقة",
  dual: "بطاقتان",
  plural: "بطاقات",
};

const TRACK_FORMS = {
  singular: "مسار",
  dual: "مسارين",
  plural: "مسارات",
  many: "مسار",
};

test("selectArabicNounForm follows Arabic count agreement for cards (1, 2, 3-10, 11+)", () => {
  assert.equal(selectArabicNounForm(0, CARD_FORMS), "بطاقات");
  assert.equal(selectArabicNounForm(1, CARD_FORMS), "بطاقة");
  assert.equal(selectArabicNounForm(2, CARD_FORMS), "بطاقتان");
  assert.equal(selectArabicNounForm(3, CARD_FORMS), "بطاقات");
  assert.equal(selectArabicNounForm(5, CARD_FORMS), "بطاقات");
  assert.equal(selectArabicNounForm(10, CARD_FORMS), "بطاقات");
  assert.equal(selectArabicNounForm(11, CARD_FORMS), "بطاقة");
  assert.equal(selectArabicNounForm(25, CARD_FORMS), "بطاقة");
});

test("selectArabicNounForm selects plural 'مسارات' for 3-10 tracks and dual 'مسارين' for 2", () => {
  assert.equal(selectArabicNounForm(1, TRACK_FORMS), "مسار");
  assert.equal(selectArabicNounForm(2, TRACK_FORMS), "مسارين");
  assert.equal(selectArabicNounForm(3, TRACK_FORMS), "مسارات");
  assert.equal(selectArabicNounForm(10, TRACK_FORMS), "مسارات");
  assert.equal(selectArabicNounForm(12, TRACK_FORMS), "مسار");
});

test("selectArabicNounForm supports explicit zero and many overrides", () => {
  const custom = {
    zero: "لا توجد بطاقات",
    singular: "بطاقة",
    dual: "بطاقتان",
    plural: "بطاقات",
    many: "بطاقةً",
  };
  assert.equal(selectArabicNounForm(0, custom), "لا توجد بطاقات");
  assert.equal(selectArabicNounForm(11, custom), "بطاقةً");
  assert.equal(selectArabicNounForm(3.8, custom), "بطاقات");
});
