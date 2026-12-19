import assert from "node:assert/strict";
import test from "node:test";
import { isNavItemActive, languageHref } from "../../src/lib/navigation";

test("only the current tab or a real child within its section matches", () => {
  const base = "/fr/dashboard";
  const tracks = base + "/parcours";
  assert.ok(isNavItemActive(base, base, base));
  assert.ok(isNavItemActive(tracks + "/avs", tracks, base));
  assert.ok(!isNavItemActive(tracks, base, base));
  assert.ok(!isNavItemActive(tracks + "-bis", tracks, base));
  assert.ok(!isNavItemActive(tracks + "/avs", tracks, base, true));
  assert.ok(!isNavItemActive("/fr/learning/live/1", "/fr/learning/live", base));
  assert.ok(isNavItemActive("/fr/learning/live", "/fr/learning/live", base));
  assert.ok(!isNavItemActive(base, base + "?modal=1", base));
  assert.ok(!isNavItemActive(base, base + "#help", base));
});

test("locale links keep the exact path, repeated filters and encoded terms", () => {
  assert.equal(languageHref("/fr", "", "ar"), "/ar");
  assert.equal(languageHref("/ar/dashboard/profil", "", "fr"), "/fr/dashboard/profil");
  assert.equal(languageHref("/en/recherche", "q=%D8%A7&type=a&type=b", "ar"),
    "/ar/recherche?q=%D8%A7&type=a&type=b");
  assert.equal(languageHref("/francais", "", "ar"), "/francais");
});
