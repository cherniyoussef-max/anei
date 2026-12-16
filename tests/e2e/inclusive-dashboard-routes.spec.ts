import "dotenv/config";
import { expect, test } from "@playwright/test";
import { createIsolatedUser, signInWithIsolatedUser } from "./fixtures/isolated-auth";

test.describe("Inclusive Dashboard Spaces Verification", () => {
  test("Ma classe inclusive renders correctly without error boundary", async ({ page }) => {
    test.setTimeout(60_000);
    const teacher = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "incl-teacher",
      personaOverride: { persona: "TEACHER", status: "ACTIVE" },
    });

    try {
      await page.setViewportSize({ width: 1280, height: 900 });
      await signInWithIsolatedUser(page, teacher, "DemoLearner!2026");

      await page.goto("/fr/dashboard/classe-inclusive");
      await page.waitForLoadState("load");

      // Must NOT show the error card
      await expect(page.locator("text=Votre espace n'a pas pu être chargé")).not.toBeVisible();
      await expect(page.locator("text=Erreur inattendue")).not.toBeVisible();

      // Must show the Teacher Classroom Workspace Heading
      await expect(page.getByRole("heading", { name: /Ma classe inclusive/ })).toBeVisible();
    } finally {
      await teacher.cleanup();
    }
  });

  test("Espace etablissement renders correctly without error boundary", async ({ page }) => {
    test.setTimeout(60_000);
    const org = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "incl-org",
      personaOverride: { persona: "ORGANIZATION", status: "ACTIVE" },
    });

    try {
      await page.setViewportSize({ width: 1280, height: 900 });
      await signInWithIsolatedUser(page, org, "DemoLearner!2026");

      await page.goto("/fr/dashboard/etablissement");
      await page.waitForLoadState("load");

      // Must NOT show the error card
      await expect(page.locator("text=Votre espace n'a pas pu être chargé")).not.toBeVisible();
      await expect(page.locator("text=Erreur inattendue")).not.toBeVisible();

      // Must show the Partner Establishment Workspace
      await expect(page.locator("text=Collège Ibn Khaldoun")).toBeVisible();
    } finally {
      await org.cleanup();
    }
  });

  test("Espace specialiste renders correctly without error boundary", async ({ page }) => {
    test.setTimeout(60_000);
    const specialist = await createIsolatedUser({
      templateEmail: "learner@anei.local",
      prefix: "incl-spec",
      personaOverride: { persona: "SPECIALIST", status: "ACTIVE" },
    });

    try {
      await page.setViewportSize({ width: 1280, height: 900 });
      await signInWithIsolatedUser(page, specialist, "DemoLearner!2026");

      await page.goto("/fr/dashboard/specialiste");
      await page.waitForLoadState("load");

      // Must NOT show the error card
      await expect(page.locator("text=Votre espace n'a pas pu être chargé")).not.toBeVisible();
      await expect(page.locator("text=Erreur inattendue")).not.toBeVisible();

      // Must show the Specialist Workspace Heading
      await expect(page.getByRole("heading", { name: /Interventions & Conseil pédagogique/ })).toBeVisible();
    } finally {
      await specialist.cleanup();
    }
  });
});
