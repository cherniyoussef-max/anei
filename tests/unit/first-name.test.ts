import test from "node:test";
import assert from "node:assert/strict";
import {
  formatAccessiblePrice,
  formatCityGovernorate,
  getFirstName,
  getInitials,
} from "../../src/lib/formatters";

test("getFirstName skips leading FR, EN, and AR titles and returns the next word", () => {
  assert.equal(getFirstName("Dr. Amina Trabelsi"), "Amina");
  assert.equal(getFirstName("Dr Amina Trabelsi"), "Amina");
  assert.equal(getFirstName("dr. amina trabelsi"), "amina");
  assert.equal(getFirstName("Pr Karim Ben Amor"), "Karim");
  assert.equal(getFirstName("Pr. Karim Ben Amor"), "Karim");
  assert.equal(getFirstName("Prof. Salma Karray"), "Salma");
  assert.equal(getFirstName("M. Youssef"), "Youssef");
  assert.equal(getFirstName("Mme. Sonia Ben Salem"), "Sonia");
  assert.equal(getFirstName("Mlle Nadia"), "Nadia");
  assert.equal(getFirstName("Mr. Ali"), "Ali");
  assert.equal(getFirstName("Mrs Leila"), "Leila");
  assert.equal(getFirstName("Ms. Noor"), "Noor");
  assert.equal(getFirstName("د. سلمى الكراي"), "سلمى");
  assert.equal(getFirstName("أ. كريم بن عمر"), "كريم");
  assert.equal(getFirstName("الدكتور أمين"), "أمين");
  assert.equal(getFirstName("الأستاذ كريم"), "كريم");
  assert.equal(getFirstName("الأستاذة سلمى"), "سلمى");
  assert.equal(getFirstName("Dr. Pr. Karim Ben Amor"), "Karim");
  assert.equal(getFirstName("Dr.Amina Trabelsi"), "Amina");
});

test("getFirstName returns given name unchanged when there is no leading title", () => {
  assert.equal(getFirstName("Amal Mansouri"), "Amal");
  assert.equal(getFirstName("  Salma Karray  "), "Salma");
});

test("getFirstName returns fallback when empty or only titles remain", () => {
  assert.equal(getFirstName("Dr."), "ANEI");
  assert.equal(getFirstName("Dr.", "Apprenant"), "Apprenant");
  assert.equal(getFirstName("الدكتور", "متعلّمنا"), "متعلّمنا");
  assert.equal(getFirstName(""), "ANEI");
  assert.equal(getFirstName("   ", "Partenaire"), "Partenaire");
  assert.equal(getFirstName(null, "Compte"), "Compte");
  assert.equal(getFirstName(undefined, "Compte"), "Compte");
});

test("getInitials skips leading titles in FR, EN, and AR", () => {
  assert.equal(getInitials("Dr. Amina Trabelsi", "fr"), "AT");
  assert.equal(getInitials("Dr. Karim Mansour", "fr"), "KM");
  assert.equal(getInitials("Mohamed Ali Jebali", "fr"), "MJ");
  assert.equal(getInitials("Sonia Gharbi", "fr"), "SG");
  assert.equal(getInitials("د. أمينة الطرابلسي", "ar"), "أا");
  assert.equal(getInitials("أيمن شعبان", "ar"), "أش");
  assert.equal(getInitials("Dr.", "fr", "SP"), "SP");
});

test("formatAccessiblePrice formats FR as DT and AR in Arabic without TND mismatch", () => {
  assert.equal(formatAccessiblePrice(50000, "fr"), "50 DT");
  assert.equal(formatAccessiblePrice(42500, "fr"), "42,5 DT");
  assert.equal(formatAccessiblePrice(0, "fr"), "Gratuit");
  assert.ok(formatAccessiblePrice(50000, "ar").includes("د.ت"));
  assert.equal(formatAccessiblePrice(0, "ar"), "مجاني");
});

test("formatCityGovernorate avoids duplicating governorate when city already includes it", () => {
  assert.equal(formatCityGovernorate("Tunis (El Menzah)", "Tunis"), "Tunis (El Menzah)");
  assert.equal(formatCityGovernorate("El Menzah", "Tunis"), "El Menzah (Tunis)");
  assert.equal(formatCityGovernorate("صفاقس (المدينة وساقية الزيت)", "صفاقس"), "صفاقس (المدينة وساقية الزيت)");
  assert.equal(formatCityGovernorate("المرسى", "تونس"), "المرسى (تونس)");
});
