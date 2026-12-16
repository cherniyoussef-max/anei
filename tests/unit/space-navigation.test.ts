import test from "node:test";
import assert from "node:assert/strict";
import { personas } from "../../src/modules/personas/domain/permissions";
import { getSpaceNavigation, SPACE_META } from "../../src/modules/personas/domain/navigation";
import { buildRouteBreadcrumbs } from "../../src/modules/personas/domain/breadcrumbs";

test("every space provides at most 4 primary mobile bottom tabs and preserves all items across bar + More sheet", () => {
  for (const persona of personas) {
    const nav = getSpaceNavigation("fr", persona, {
      hasOrganizationPersona: persona === "ORGANIZATION",
      firstOrgId: persona === "ORGANIZATION" ? "org-demo-1" : undefined,
    });
    assert.ok(nav.bottomTabs.length >= 2 && nav.bottomTabs.length <= 4, `${persona} should have 2..4 bottom tabs`);
    assert.equal(
      nav.bottomTabs.length + nav.moreItems.length,
      nav.items.length,
      `${persona} bottomTabs + moreItems should equal total items without loss`,
    );
    const seen = new Set(nav.bottomTabs.map((item) => item.href));
    for (const more of nav.moreItems) {
      assert.equal(seen.has(more.href), false, `${persona} should not duplicate bottom tab in moreItems`);
    }
  }
});

test("buildRouteBreadcrumbs resolves course room and assessment routes dynamically", () => {
  const studentNav = getSpaceNavigation("fr", "STUDENT");
  const studentCrumbs = buildRouteBreadcrumbs({
    pathname: "/fr/apprendre/autisme-fondamentaux",
    locale: "fr",
    persona: "STUDENT",
    roleLabel: SPACE_META.STUDENT.roleFr,
    base: "/fr/dashboard",
    items: studentNav.items,
    tailTitle: "Accompagnement de l'autisme à l'école",
  });
  assert.deepEqual(studentCrumbs, [
    { label: "Mes formations", href: "/fr/dashboard/formations" },
    { label: "Accompagnement de l'autisme à l'école" },
  ]);

  const quizCrumbs = buildRouteBreadcrumbs({
    pathname: "/ar/apprendre/autisme-fondamentaux/quiz/123e4567-e89b-12d3-a456-426614174000",
    locale: "ar",
    persona: "STUDENT",
    roleLabel: SPACE_META.STUDENT.roleAr,
    base: "/ar/dashboard",
    items: getSpaceNavigation("ar", "STUDENT").items,
    tailTitle: "مرافقة التلاميذ ذوي التوحد",
  });
  assert.equal(quizCrumbs.length, 3);
  assert.deepEqual(quizCrumbs[0], { label: "دوراتي", href: "/ar/dashboard/formations" });
  assert.equal(quizCrumbs[1]?.label, "مرافقة التلاميذ ذوي التوحد");
  assert.equal(quizCrumbs[2]?.label, "التقييم");
});

test("shared routes keep current space breadcrumb label cleanly", () => {
  const parentNav = getSpaceNavigation("fr", "PARENT");
  const crumbs = buildRouteBreadcrumbs({
    pathname: "/fr/mes-rendez-vous",
    locale: "fr",
    persona: "PARENT",
    roleLabel: SPACE_META.PARENT.roleFr,
    base: "/fr/parent",
    items: parentNav.items,
  });
  assert.deepEqual(crumbs, [
    { label: "Espace parent", href: "/fr/parent" },
    { label: "Mes rendez-vous" },
  ]);
});
