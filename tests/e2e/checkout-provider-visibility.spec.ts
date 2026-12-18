import { expect, test } from "@playwright/test";

test.describe("Paid course checkout provider visibility (FR & AR)", () => {
  test("never displays unconfigured payment providers and uses clear test-payment copy when mock-only", async ({ page }) => {
    for (const locale of ["fr", "ar"] as const) {
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(`/${locale}/formations/avs-accompagnement-professionnel`, {
        waitUntil: "domcontentloaded",
      });

      const methods = page.locator(".payment-methods .payment-method");
      const count = await methods.count();
      expect(count).toBeGreaterThan(0);

      for (let i = 0; i < count; i += 1) {
        await expect(methods.nth(i)).not.toBeDisabled();
      }

      const checkoutText = await page.locator(".checkout-box").innerText();
      expect(checkoutText).not.toContain("configuration requise");
      expect(checkoutText).not.toContain("يتطلب عقد التاجر");
      expect(checkoutText).not.toContain("Démo locale");
      expect(checkoutText).not.toContain("développement");
      expect(checkoutText).not.toContain("للتطوير");

      if (count === 1 && !checkoutText.includes("ClicToPay")) {
        if (locale === "fr") {
          expect(checkoutText).toContain("Paiement test (aucun débit réel)");
        } else {
          expect(checkoutText).toContain("دفع تجريبي (دون أي خصم فعلي)");
        }
      }
    }
  });
});
