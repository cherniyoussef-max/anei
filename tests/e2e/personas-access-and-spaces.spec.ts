import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import {
  createIsolatedUser,
  getTestDbUrl,
  signInWithIsolatedUser,
  verifyIsolatedRunDatabaseOwnership,
} from "./fixtures/isolated-auth";

async function grantExtraPersona(
  userId: string,
  persona: "STUDENT" | "TEACHER" | "AVS" | "PARENT" | "SPECIALIST" | "ORGANIZATION",
  status: "ACTIVE" | "PENDING_REVIEW" = "ACTIVE",
) {
  const client = new Client({ connectionString: getTestDbUrl() });
  await client.connect();
  try {
    await verifyIsolatedRunDatabaseOwnership(client);
    await client.query(
      `INSERT INTO persona_membership (id, user_id, persona, status, is_primary, created_at, updated_at)
       VALUES (gen_random_uuid()::text, $1, $2, $3, false, now(), now())`,
      [userId, persona, status],
    );
  } finally {
    await client.end();
  }
}

async function saveShot(page: Page, testInfo: TestInfo, filename: string) {
  const dir = process.env.ANEI_QA_SCREENSHOT_DIR?.trim();
  if (dir) {
    fs.mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, filename), fullPage: false });
    return;
  }
  await page.screenshot({ path: testInfo.outputPath(filename), fullPage: false });
}

async function assertNoHorizontalOverflow(page: Page) {
  await expect
    .poll(
      () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      { timeout: 5_000 },
    )
    .toBe(true);
}

test("STUDENT sees strictly learner navigation and is server-blocked from all other persona portals & legacy redirects", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "mobile-chromium", "Covers desktop, tablet, and mobile viewports explicitly.");
  test.setTimeout(120_000);

  const student = await createIsolatedUser({
    templateEmail: "learner@anei.local",
    prefix: "qa-student",
    personaOverride: { persona: "STUDENT", status: "ACTIVE" },
  });

  try {
    await signInWithIsolatedUser(page, student, "DemoLearner!2026");

    // Desktop 1440px FR
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr/dashboard");
    await page.waitForLoadState("load");

    const sidebar = page.locator('nav[aria-label="Navigation de l’espace apprenant"]');
    await expect(sidebar).toBeVisible();

    const sidebarLinks = sidebar.locator("a");
    // + "Mon parcours" (tracks) and "Ma candidature" (applications) from phase 2.
    await expect(sidebarLinks).toHaveCount(8);

    const expectedHrefs = [
      "/fr/dashboard",
      "/fr/dashboard/formations",
      "/fr/learning/live",
      "/fr/dashboard/ressources",
      "/fr/dashboard/certificats",
      "/fr/dashboard/profil",
    ];
    for (const href of expectedHrefs) {
      await expect(sidebar.locator(`a[href="${href}"]`)).toHaveCount(1);
    }

    // Legacy cross-persona links must NOT appear in STUDENT sidebar
    await expect(sidebar.locator('a[href*="etablissement"]')).toHaveCount(0);
    await expect(sidebar.locator('a[href*="specialiste"]')).toHaveCount(0);
    await expect(sidebar.locator('a[href*="classe-inclusive"]')).toHaveCount(0);
    await expect(sidebar.locator('a[href*="mes-rendez-vous"]')).toHaveCount(0);

    // Clear first action CTA
    await expect(page.locator("section.student-hero-section a").first()).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await saveShot(page, testInfo, "student-dashboard-fr-1440.png");

    // Cross-persona server-side access denial for STUDENT
    const forbiddenForStudent = [
      "/fr/dashboard/etablissement",
      "/fr/dashboard/specialiste",
      "/fr/dashboard/classe-inclusive",
      "/fr/dashboard/praticien",
      "/fr/teacher",
      "/fr/avs/espace",
      "/fr/parent",
      "/fr/specialist",
      "/fr/organization",
    ];
    for (const target of forbiddenForStudent) {
      await page.goto(target);
      await expect(page).toHaveURL(/\/fr\/dashboard(\?.*)?$/);
    }

    // Student Profile form save feedback
    await page.goto("/fr/dashboard/profil");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Profil & Paramètres de Sécurité");
    const saveBtn = page.getByRole("button", { name: "Enregistrer les modifications" });
    await expect(saveBtn).toBeVisible();
    await page.locator("#learner-city").fill("Tunis");
    await saveBtn.click();
    await expect(page.getByText("Modifications enregistrées avec succès.")).toBeVisible();
    await saveShot(page, testInfo, "student-profile-fr-1440.png");

    // Tablet 768px & 1024px checks
    for (const width of [1024, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/fr/dashboard");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await assertNoHorizontalOverflow(page);
    }

    // Mobile 375px FR & drawer isolation
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/fr/dashboard");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await page.getByRole("button", { name: "Menu" }).click();
    const drawer = page.locator("dialog.student-mobile-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('a[href*="etablissement"]')).toHaveCount(0);
    await expect(drawer.locator('a[href*="specialiste"]')).toHaveCount(0);
    await expect(drawer.locator('a[href*="classe-inclusive"]')).toHaveCount(0);
    await saveShot(page, testInfo, "student-dashboard-fr-375.png");
    await page.getByRole("button", { name: "Fermer le menu" }).click();

    // AR RTL desktop 1440px & mobile 375px
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/ar/dashboard");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await saveShot(page, testInfo, "student-dashboard-ar-1440.png");

    await page.setViewportSize({ width: 375, height: 812 });
    await assertNoHorizontalOverflow(page);
    await saveShot(page, testInfo, "student-dashboard-ar-375.png");
  } finally {
    await student.cleanup();
  }
});

test("Every non-student persona enforces server guards on cross-persona routes and renders consistent dashboards & profiles", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "mobile-chromium", "Desktop and mobile viewports tested inline.");
  test.setTimeout(180_000);

  const [teacher, avs, parent, specialist, organization] = await Promise.all([
    createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "qa-teacher",
      personaOverride: { persona: "TEACHER", status: "ACTIVE" },
    }),
    createIsolatedUser({
      templateEmail: "avs@anei.local",
      prefix: "qa-avs",
      personaOverride: { persona: "AVS", status: "ACTIVE" },
    }),
    createIsolatedUser({
      templateEmail: "parent@anei.local",
      prefix: "qa-parent",
      personaOverride: { persona: "PARENT", status: "ACTIVE" },
    }),
    createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "qa-spec",
      personaOverride: { persona: "SPECIALIST", status: "ACTIVE" },
    }),
    createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "qa-org",
      personaOverride: { persona: "ORGANIZATION", status: "ACTIVE" },
    }),
  ]);

  const cases = [
    {
      label: "teacher",
      user: teacher,
      password: "DemoLearner!2026",
      ownHome: "/fr/teacher",
      ownHomeAr: "/ar/teacher",
      ownProfile: "/fr/teacher/profil",
      forbidden: ["/fr/dashboard/formations", "/fr/dashboard/ressources", "/fr/parent", "/fr/specialist", "/fr/organization"],
    },
    {
      label: "avs",
      user: avs,
      password: "DemoAvs!2026Tunisie",
      ownHome: "/fr/avs/espace",
      ownHomeAr: "/ar/avs/espace",
      ownProfile: "/fr/avs/espace/profil",
      forbidden: ["/fr/dashboard/formations", "/fr/teacher", "/fr/parent", "/fr/specialist", "/fr/organization"],
    },
    {
      label: "parent",
      user: parent,
      password: "DemoParent!!2026",
      ownHome: "/fr/parent",
      ownHomeAr: "/ar/parent",
      ownProfile: "/fr/parent/profil",
      forbidden: ["/fr/dashboard/formations", "/fr/teacher", "/fr/avs/espace", "/fr/specialist", "/fr/organization"],
    },
    {
      label: "specialist",
      user: specialist,
      password: "DemoLearner!2026",
      ownHome: "/fr/specialist",
      ownHomeAr: "/ar/specialist",
      ownProfile: "/fr/specialist/profil",
      forbidden: ["/fr/dashboard/formations", "/fr/teacher", "/fr/avs/espace", "/fr/parent", "/fr/organization"],
    },
    {
      label: "organization",
      user: organization,
      password: "DemoLearner!2026",
      ownHome: "/fr/organization",
      ownHomeAr: "/ar/organization",
      ownProfile: "/fr/organization/profil",
      forbidden: ["/fr/dashboard/formations", "/fr/teacher", "/fr/avs/espace", "/fr/parent", "/fr/specialist"],
    },
  ] as const;

  try {
    for (const c of cases) {
      await signInWithIsolatedUser(page, c.user, c.password);

      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(c.ownHome);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`${c.ownHome}$`));
      await assertNoHorizontalOverflow(page);
      await saveShot(page, testInfo, `${c.label}-dashboard-fr-1440.png`);

      // Verify server-side redirects for cross-persona targets
      for (const target of c.forbidden) {
        await page.goto(target);
        await expect(page).toHaveURL(new RegExp(`${c.ownHome}(\\?.*)?$`));
      }

      // Consistent unified Profile page + name save feedback
      await page.goto(c.ownProfile);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Profil & Paramètres de Sécurité");
      if (c.label === "parent") {
        await expect(page.getByText("Aucun détail professionnel supplémentaire")).toHaveCount(0);
      }
      await assertNoHorizontalOverflow(page);
      await saveShot(page, testInfo, `${c.label}-profile-fr-1440.png`);

      if (c.label === "parent") {
        const displayNameInput = page.locator("#profile-display-name");
        await displayNameInput.fill("Parent QA Test");
        await page.getByRole("button", { name: "Enregistrer les modifications" }).click();
        await expect(page.getByText("Modifications enregistrées avec succès.")).toBeVisible();
      }

      // Mobile 375px FR & AR RTL
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(c.ownHome);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await saveShot(page, testInfo, `${c.label}-dashboard-fr-375.png`);

      await page.goto(c.ownHomeAr);
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await saveShot(page, testInfo, `${c.label}-dashboard-ar-375.png`);

      await page.setViewportSize({ width: 1440, height: 900 });
      await saveShot(page, testInfo, `${c.label}-dashboard-ar-1440.png`);

      // Clear session cookies before signing in as next persona
      await page.context().clearCookies();
    }
  } finally {
    await Promise.all([
      teacher.cleanup(),
      avs.cleanup(),
      parent.cleanup(),
      specialist.cleanup(),
      organization.cleanup(),
    ]);
  }
});

test("Multi-persona user sees PersonaSpaceSwitcher and switches cleanly via /portal/*", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "mobile-chromium", "Desktop multi-persona switcher test.");
  test.setTimeout(90_000);

  const multiUser = await createIsolatedUser({
    templateEmail: "learner@anei.local",
    prefix: "qa-multi",
    personaOverride: { persona: "TEACHER", status: "ACTIVE" },
  });

  try {
    await grantExtraPersona(multiUser.userId, "STUDENT", "ACTIVE");
    await signInWithIsolatedUser(page, multiUser, "DemoLearner!2026");

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/fr/teacher");
    await page.waitForLoadState("load");

    const teacherSwitcher = page.locator("nav[aria-label='Changer d’espace']").first();
    await expect(teacherSwitcher).toBeVisible();
    await expect(teacherSwitcher.locator('a[href="/fr/portal/student"]')).toBeVisible();
    await saveShot(page, testInfo, "multi-persona-teacher-switcher.png");

    await teacherSwitcher.locator('a[href="/fr/portal/student"]').click();
    await expect(page).toHaveURL(/\/fr\/dashboard(\?.*)?$/);

    const studentSwitcher = page.locator("nav[aria-label='Changer d’espace']").first();
    await expect(studentSwitcher).toBeVisible();
    await expect(studentSwitcher.locator('a[href="/fr/portal/teacher"]')).toBeVisible();

    await studentSwitcher.locator('a[href="/fr/portal/teacher"]').click();
    await expect(page).toHaveURL(/\/fr\/teacher(\?.*)?$/);
  } finally {
    await multiUser.cleanup();
  }
});
