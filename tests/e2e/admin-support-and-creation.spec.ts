import "dotenv/config";
import { expect, test } from "@playwright/test";
import { createIsolatedUser, signInWithIsolatedUser } from "./fixtures/isolated-auth";

test.describe("Admin Enterprise Support & Advanced Creation Studios", () => {
  test.setTimeout(120000);

  test("Enterprise Support Console & Upgraded Creation Workflows", async ({ page }, testInfo) => {
    const admin = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: "admin-support",
    });

    try {
      await signInWithIsolatedUser(page, admin, "DemoAdmin!!2026");
      await page.setViewportSize({ width: 1440, height: 900 });

      // 1. Admin Users list and Enterprise Support Console on user detail page
      await page.goto(`/fr/admin/users?q=${encodeURIComponent(admin.email)}`);
      await expect(page.locator("h1")).toContainText(/Utilisateurs/i);

      const userLink = page.locator(`a[href*="/admin/users/${admin.userId}"]`).first();
      await expect(userLink).toBeVisible();
      await userLink.click();

      // Verify Enterprise Support Console
      const consoleHeading = page.locator(".admin-support-console h3");
      await expect(consoleHeading).toBeVisible();
      await expect(consoleHeading).toContainText(/Console Support & Contrôle Opérationnel/i);

      const navButtons = page.locator(".admin-support-console nav button");
      await expect(navButtons).toHaveCount(4);

      await page.screenshot({
        path: testInfo.outputPath("admin_support_console_fr_desktop.png"),
        fullPage: false,
      });

      // Switch to Formations LMS tab
      await navButtons.nth(1).click();
      await expect(page.locator(".admin-support-console")).toContainText(/Accorder l'accès à une nouvelle formation/i);

      // Switch to Certificats tab
      await navButtons.nth(2).click();
      await expect(page.locator(".admin-support-console")).toContainText(/Délivrer manuellement un certificat officiel/i);

      // Switch to Sécurité & Accès tab
      await navButtons.nth(3).click();
      await expect(page.locator(".admin-support-console")).toContainText(/Révocation de toutes les sessions/i);
      await expect(page.locator(".admin-support-console")).toContainText(/Réinitialisation de mot de passe/i);

      await page.screenshot({
        path: testInfo.outputPath("admin_support_security_fr_desktop.png"),
        fullPage: false,
      });

      // Both creation URLs lead to the same recoverable studio draft.
      await page.goto("/fr/admin/courses/editor");
      await expect(page.locator("h1")).toContainText(/Créer une formation/i);
      const courseForm = page.locator(".admin-course-form");
      await expect(page.locator(".studio-creation-steps li")).toHaveCount(6);
      const titleFrInput = courseForm.locator('input[name="titleFr"]');
      await titleFrInput.fill("Formation inclusive");
      await expect(courseForm.locator('input[name="slug"]')).toHaveValue("formation-inclusive");
      await page.goto("/fr/admin/courses/new");
      await expect(titleFrInput).toHaveValue("Formation inclusive");
      await expect(courseForm.locator('input[name="titleAr"]')).toHaveAttribute("dir", "rtl");

      await page.screenshot({
        path: testInfo.outputPath("admin_course_creation_fr_desktop.png"),
        fullPage: false,
      });

      // 3. Enhanced Webinars page with Collapsible Create Panel and Auto-Slug
      await page.goto("/fr/admin/webinars");
      await expect(page.locator("h1")).toContainText(/Gestion des webinaires/i);

      const webinarPanel = page.locator("details.admin-editor-create-panel");
      await expect(webinarPanel).toBeVisible();
      const webinarSummary = webinarPanel.locator("summary");
      await expect(webinarSummary).toContainText(/Ajouter un nouveau webinaire/i);

      await webinarSummary.click();
      const webinarForm = webinarPanel.locator("form.admin-course-form");
      await expect(webinarForm).toBeVisible();

      const webTitleFr = webinarForm.locator('input[name="titleFr"]');
      const webSlug = webinarForm.locator('input[name="slug"]');
      await webTitleFr.fill("Atelier pratique AVS et autisme 2026");
      await expect(webSlug).toHaveValue("atelier-pratique-avs-et-autisme-2026");

      await page.screenshot({
        path: testInfo.outputPath("admin_webinar_creation_fr_desktop.png"),
        fullPage: false,
      });

      // 4. Advanced Resource Library Studio with Typology & Readiness Gauge
      await page.goto("/fr/admin/resources");
      await expect(page.locator("h1")).toContainText(/Gestion des ressources/i);

      const resourcePanel = page.locator("details.admin-editor-create-panel");
      await expect(resourcePanel).toBeVisible();
      const resourceSummary = resourcePanel.locator("summary");
      await expect(resourceSummary).toContainText(/Ajouter une ressource/i);

      await resourceSummary.click();
      const resourceForm = resourcePanel.locator("form.admin-course-form");
      await expect(resourceForm).toBeVisible();

      // Verify readiness gauge
      await expect(resourceForm).toContainText(/Indicateur d'exhaustivité documentaire/i);

      const typePill = resourceForm.locator('button:has-text("Fiche pédagogique")');
      await expect(typePill).toBeVisible();
      await typePill.click();
      await expect(resourceForm.locator('input[name="type"]')).toHaveValue("Fiche pédagogique");

      const resTitleFr = resourceForm.locator('input[name="titleFr"]');
      const resSlug = resourceForm.locator('input[name="slug"]');
      await resTitleFr.fill("Fiche d'adaptation curriculaire pour classe inclusive");
      await expect(resSlug).toHaveValue("fiche-dadaptation-curriculaire-pour-classe-inclusive");

      // Toggle live library card preview
      const resPreviewBtn = resourceForm.locator('button:has-text("Aperçu carte bibliothèque")');
      await expect(resPreviewBtn).toBeVisible();
      await resPreviewBtn.click();
      await expect(resourceForm).toContainText(/Aperçu en direct : Rendu de la ressource dans la bibliothèque/i);

      await page.screenshot({
        path: testInfo.outputPath("admin_resource_creation_fr_desktop.png"),
        fullPage: false,
      });

      // 5. Arabic RTL parity of Enterprise Support Console and Course Studio
      await page.goto(`/ar/admin/users?q=${encodeURIComponent(admin.email)}`);
      const arUserLink = page.locator(`a[href*="/admin/users/${admin.userId}"]`).first();
      await arUserLink.click();

      const arConsoleHeading = page.locator(".admin-support-console h3");
      await expect(arConsoleHeading).toBeVisible();
      await expect(arConsoleHeading).toContainText(/لوحة دعم وتحكم Super Admin/i);

      await page.screenshot({
        path: testInfo.outputPath("admin_support_console_ar_desktop.png"),
        fullPage: false,
      });

      // Arabic Full Course Studio
      await page.goto("/ar/admin/courses/new");
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.locator("h1")).toContainText(/إنشاء دورة/i);
      const arCourseForm = page.locator(".admin-course-form");
      await expect(arCourseForm).toBeVisible();
      await expect(arCourseForm).toContainText(/حفظ المسودة/i);

      await page.screenshot({
        path: testInfo.outputPath("admin_course_creation_ar_desktop.png"),
        fullPage: false,
      });
    } finally {
      await admin.cleanup();
    }
  });
});
