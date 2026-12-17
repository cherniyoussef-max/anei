import test from "node:test";
import assert from "node:assert/strict";
import { getFirstName } from "../../src/lib/formatters";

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
