import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import {
  createIsolatedUser,
  getTestDbUrl,
  signInWithIsolatedUser,
  verifyIsolatedRunDatabaseOwnership,
} from "./fixtures/isolated-auth";

const SEED_ADMIN_PASSWORD = process.env.TEST_SEED_PASSWORD ?? "DemoAdmin!!2026";

async function withIsolatedDb<T>(run: (db: Client) => Promise<T>): Promise<T> {
  const db = new Client({ connectionString: getTestDbUrl() });
  await db.connect();
  try {
    await verifyIsolatedRunDatabaseOwnership(db);
    return await run(db);
  } finally {
    await db.end();
  }
}

async function capturePhase12Screenshot(
  page: Page,
  testInfo: TestInfo,
  name: string,
  options?: string | { focusSelector?: string; preserveFocus?: boolean },
): Promise<void> {
  const focusSelector = typeof options === "string" ? options : options?.focusSelector;
  const preserveFocus = typeof options === "string" ? false : Boolean(options?.preserveFocus);
  const dir = process.env.ANEI_P12_SCREENSHOT_DIR?.trim();
  const target = dir
    ? path.join(dir, `${name}-${testInfo.project.name}.png`)
    : testInfo.outputPath(`${name}-${testInfo.project.name}.png`);
  if (dir) {
    fs.mkdirSync(dir, { recursive: true });
  }
  await page.evaluate(
    ({ selector, keepFocus }) => {
      if (selector) {
        const el = document.querySelector(selector);
        if (el) {
          const rect = el.getBoundingClientRect();
          window.scrollTo({
            top: Math.max(0, window.scrollY + rect.top - 76),
            behavior: "instant",
          });
        }
      } else {
        window.scrollTo({ top: 0, behavior: "instant" });
      }
      for (const el of document.querySelectorAll(".admin-table-scroll")) {
        el.scrollLeft = 0;
      }
      if (!keepFocus && document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    },
    { selector: focusSelector ?? null, keepFocus: preserveFocus },
  );
  await page.screenshot({ path: target, fullPage: testInfo.project.name === "chromium" });
}

async function assertNoHorizontalOverflowAcrossWidths(
  page: Page,
  testInfo: TestInfo,
  widths: number[],
): Promise<void> {
  const checkOverflow = async (label: string) => {
    const metrics = await page.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      let clippedRight = 0;
      for (const el of document.querySelectorAll(".admin-surface, .admin-list article")) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.right > vw + 2) {
          clippedRight = Math.max(clippedRight, Math.round(rect.right));
        }
      }
      return {
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: vw,
        clippedRight,
      };
    });
    expect(
      metrics.scrollWidth,
      `horizontal overflow at ${label} (scrollWidth=${metrics.scrollWidth}, clientWidth=${metrics.clientWidth})`,
    ).toBeLessThanOrEqual(metrics.clientWidth);
    expect(
      metrics.clippedRight,
      `clipped content beyond viewport at ${label} (right=${metrics.clippedRight}, clientWidth=${metrics.clientWidth})`,
    ).toBeLessThanOrEqual(metrics.clientWidth + 2);
  };

  if (testInfo.project.name === "mobile-chromium") {
    await page.setViewportSize({ width: 375, height: 812 });
    await checkOverflow("375px");
    return;
  }

  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await checkOverflow(`${width}px`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test.describe("Phase 12 Advanced CRM: automations, broadcasts, reporting, cross-org isolation, FR/AR RTL & responsiveness", () => {
  test("Admin CRM automations, broadcasts, reports, viewer/cross-org denials, FR/AR RTL and breakpoints", async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const suffix = randomUUID().replace(/-/g, "").slice(0, 10);

    const orgAId = randomUUID();
    const orgBId = randomUUID();
    const waAccountAId = randomUUID();
    const approvedTplId = randomUUID();
    const pendingTplId = randomUUID();
    const pipelineAId = randomUUID();
    const stageAId = randomUUID();
    const tagAId = randomUUID();
    const legacyUnboundContactId = randomUUID();

    const adminA = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: `p12-adm-a-${suffix}`,
      name: `Admin P12 A ${suffix}`,
    });
    const viewerAdmin = await createIsolatedUser({
      templateEmail: "admin@anei.local",
      prefix: `p12-vwr-${suffix}`,
      name: `Viewer P12 ${suffix}`,
    });

    await withIsolatedDb(async (db) => {
      await db.query(
        `insert into organization (id, name, slug, status, created_at, updated_at)
         values
           ($1, $2, $3, 'ACTIVE', now(), now()),
           ($4, $5, $6, 'ACTIVE', now(), now())`,
        [orgAId, `Centre Alpha ${suffix}`, `p12-a-${suffix}`, orgBId, `Centre Beta ${suffix}`, `p12-b-${suffix}`],
      );

      await db.query(
        `insert into organization_membership (id, organization_id, user_id, role, status, created_at, updated_at)
         values
           ($1, $2, $3, 'OWNER', 'ACTIVE', now(), now()),
           ($4, $2, $5, 'VIEWER', 'ACTIVE', now(), now())`,
        [randomUUID(), orgAId, adminA.userId, randomUUID(), viewerAdmin.userId],
      );

      await db.query(
        `insert into whatsapp_account (id, organization_id, provider, phone_number_id, business_account_id, display_phone_number, status, created_at, updated_at)
         values ($1, $2, 'meta', $3, $4, '+216 20 000 000', 'ACTIVE', now(), now())`,
        [waAccountAId, orgAId, `p12_phone_${suffix}`, `p12_waba_${suffix}`],
      );

      await db.query(
        `insert into whatsapp_template (id, organization_id, name, language, category, status, parameter_count, last_synced_at, created_at, updated_at)
         values
           ($1, $3, 'p12_welcome_ok', 'fr', 'UTILITY', 'APPROVED', 1, now(), now(), now()),
           ($2, $3, 'p12_promo_wait', 'fr', 'MARKETING', 'PENDING', 1, now(), now(), now())`,
        [approvedTplId, pendingTplId, orgAId],
      );

      await db.query(
        `insert into crm_pipeline (id, organization_id, name, created_at, updated_at)
         values ($1, $2, 'Admissions P12', now(), now())`,
        [pipelineAId, orgAId],
      );

      await db.query(
        `update "user" set created_at = now() - interval '365 days' where id = any($1)`,
        [[adminA.userId, viewerAdmin.userId]],
      );

      await db.query(
        `insert into crm_pipeline_stage (id, pipeline_id, organization_id, name, position, created_at, updated_at)
         values ($1, $2, $3, 'Entretien', 1, now(), now())`,
        [stageAId, pipelineAId, orgAId],
      );

      await db.query(
        `insert into crm_tag (id, organization_id, name, created_at)
         values ($1, $2, 'Prioritaire', now())`,
        [tagAId, orgAId],
      );

      // Contacts: 1 eligible (created earliest for deterministic dedup), 1 no-consent, 1 suppressed, 1 invalid phone, 1 duplicate phone, 1 archived, 1 legacy unbound, plus 1 in Org B
      await db.query(
        `insert into crm_contact (id, organization_id, first_name, last_name, phone, status, current_stage_id, whatsapp_opt_in, whatsapp_opt_in_phone, whatsapp_suppressed, created_by_user_id, created_at, updated_at)
         values
           ($1, $9, 'Salma', 'Eligible', '+216 21 888 001', 'ACTIVE', $10, true, '21621888001', false, $12, now() - interval '1 minute', now()),
           ($2, $9, 'Karim', 'NoOptIn', '+216 21 888 002', 'ACTIVE', $10, false, null, false, $12, now(), now()),
           ($3, $9, 'Rim', 'Suppressed', '+216 21 888 003', 'ACTIVE', $10, true, '21621888003', true, $12, now(), now()),
           ($4, $9, 'Tarek', 'BadPhone', '123', 'ACTIVE', $10, false, null, false, $12, now(), now()),
           ($5, $9, 'Ines', 'DupPhone', '+216 21 888 001', 'ACTIVE', $10, true, '21621888001', false, $12, now(), now()),
           ($6, $9, 'Mourad', 'Archived', '+216 21 888 006', 'ARCHIVED', $10, true, '21621888006', false, $12, now(), now()),
           ($7, $9, 'Youssef', 'LegacyUnbound', '+216 21 888 009', 'ACTIVE', $10, true, null, false, $12, now(), now()),
           ($8, $11, 'SecretOrgB', 'LeakedUser', '+216 55 777 999', 'ACTIVE', null, true, '21655777999', false, $12, now(), now())`,
        [
          randomUUID(),
          randomUUID(),
          randomUUID(),
          randomUUID(),
          randomUUID(),
          randomUUID(),
          legacyUnboundContactId,
          randomUUID(),
          orgAId,
          stageAId,
          orgBId,
          adminA.userId,
        ],
      );
    });

    try {
      // 1. Viewer role denial checks in an isolated browser context
      const viewerCtx = await browser.newContext();
      const viewerPage = await viewerCtx.newPage();
      try {
        await signInWithIsolatedUser(viewerPage, viewerAdmin, SEED_ADMIN_PASSWORD);
        const viewerReportRes = await viewerPage.request.get(
          `/api/admin/crm/reports?organizationId=${orgAId}&window=30d`,
        );
        expect(viewerReportRes.status()).toBe(403);

        const viewerAutoRes = await viewerPage.request.post(`/api/admin/crm/automations`, {
          data: {
            organizationId: orgAId,
            name: "Should fail for viewer",
            triggerEventType: "CONTACT_CREATED",
            actionType: "ATTACH_TAG",
            targetTagId: tagAId,
            status: "ACTIVE",
          },
        });
        expect(viewerAutoRes.status()).toBe(403);

        const viewerPreviewRes = await viewerPage.request.post(`/api/admin/crm/broadcasts/preview`, {
          data: {
            organizationId: orgAId,
            templateId: approvedTplId,
            language: "fr",
            parameterMode: "CONTACT_FIRST_NAME",
            segmentFilter: {},
          },
        });
        expect(viewerPreviewRes.status()).toBe(403);
      } finally {
        await viewerCtx.close();
      }

      // 2. Sign in as authorized Org A OWNER
      await signInWithIsolatedUser(page, adminA, SEED_ADMIN_PASSWORD);

      // Cross-org isolation on real HTTP endpoints
      const crossOrgAuto = await page.request.get(`/api/admin/crm/automations?organizationId=${orgBId}`);
      expect(crossOrgAuto.status()).toBe(403);

      const crossOrgReports = await page.request.get(`/api/admin/crm/reports?organizationId=${orgBId}&window=30d`);
      expect(crossOrgReports.status()).toBe(403);

      // Pending template rejected by API even when forged directly
      const pendingBcast = await page.request.post(`/api/admin/crm/broadcasts`, {
        data: {
          organizationId: orgAId,
          name: "Forged pending template",
          templateId: pendingTplId,
          language: "fr",
          parameterMode: "CONTACT_FIRST_NAME",
          segmentFilter: {},
        },
      });
      expect(pendingBcast.status()).toBe(422);

      // Concurrent identical requestId returns single campaign without 500 or double quota
      const sharedReqId = `p12-e2e-req-${suffix}`;
      const [c1Res, c2Res] = await Promise.all([
        page.request.post(`/api/admin/crm/broadcasts`, {
          data: {
            organizationId: orgAId,
            name: `Idem Concurrent ${suffix}`,
            templateId: approvedTplId,
            language: "fr",
            parameterMode: "CONTACT_FIRST_NAME",
            segmentFilter: {},
            requestId: sharedReqId,
          },
        }),
        page.request.post(`/api/admin/crm/broadcasts`, {
          data: {
            organizationId: orgAId,
            name: `Idem Concurrent ${suffix}`,
            templateId: approvedTplId,
            language: "fr",
            parameterMode: "CONTACT_FIRST_NAME",
            segmentFilter: {},
            requestId: sharedReqId,
          },
        }),
      ]);
      expect([200, 201]).toContain(c1Res.status());
      expect([200, 201]).toContain(c2Res.status());
      const c1Json = (await c1Res.json()) as { id: string; created: boolean; totalTargeted: number };
      const c2Json = (await c2Res.json()) as { id: string; created: boolean; totalTargeted: number };
      expect(c1Json.id).toBeTruthy();
      expect(c1Json.id).toBe(c2Json.id);
      expect([c1Json.created, c2Json.created].filter(Boolean).length).toBe(1);

      // 3. Browser UI: Automations (FR)
      await page.goto(`/fr/admin/crm/${orgAId}/automations`);
      await expect(page.getByRole("heading", { name: "Automatisations CRM" })).toBeVisible();
      await expect(page.getByText("1 modèle(s) non approuvé(s) masqué(s)")).toBeVisible();
      await expect(page.getByRole("option", { name: /p12_promo_wait/ })).toHaveCount(0);

      const ruleName = `Relance Entretien ${suffix}`;
      await page.getByLabel(/Nom de la règle/i).fill(ruleName);
      await page.getByLabel(/Événement déclencheur/i).selectOption("STAGE_CHANGED");
      await page.getByRole("button", { name: "Créer la règle" }).click();

      await expect(page.locator("table strong", { hasText: ruleName })).toBeVisible();
      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [1440, 1280, 1024, 768, 375]);
      await capturePhase12Screenshot(page, testInfo, "crm-automations-fr");

      // Pause then re-activate rule via real UI controls
      await page.getByRole("button", { name: "Mettre en pause" }).first().click();
      await expect(page.locator(".admin-stat-tag", { hasText: /^PAUSED$/ })).toBeVisible();
      await page.getByRole("button", { name: "Activer" }).first().click();
      await expect(page.locator(".admin-stat-tag", { hasText: /^ACTIVE$/ })).toBeVisible();

      // 4. Browser UI: Broadcasts (FR)
      await page.goto(`/fr/admin/crm/${orgAId}/broadcasts`);
      await expect(page.getByRole("heading", { name: "Diffusions WhatsApp" })).toBeVisible();
      await expect(page.getByText(/p12_promo_wait/)).toBeVisible();

      const campaignName = `Campagne Alpha ${suffix}`;
      await page.getByLabel(/Nom de la campagne/i).fill(campaignName);
      await page.getByRole("button", { name: "Prévisualiser l’audience" }).click();

      await expect(page.getByText(/Salma Eligible/)).toBeVisible();
      await expect(page.getByText("SecretOrgB")).toHaveCount(0);

      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: "Confirmer et mettre en file" }).click();

      await expect(page.locator("table strong", { hasText: campaignName })).toBeVisible();
      await page.getByRole("button", { name: "Voir destinataires" }).first().click();
      await expect(page.getByRole("heading", { name: new RegExp(`Destinataires — ${campaignName}`) })).toBeVisible();

      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [1440, 1280, 1024, 768, 375]);
      await capturePhase12Screenshot(page, testInfo, "crm-broadcasts-fr");

      // 5. Browser UI: Reports (FR & window switch)
      await page.goto(`/fr/admin/crm/${orgAId}/reports?window=30d`);
      await expect(page.getByRole("heading", { name: "Rapports pipeline & canaux" })).toBeVisible();
      await expect(page.locator(".admin-kpi-label", { hasText: /^Contacts actifs$/ })).toBeVisible();
      const waReportCardFr = page.locator(".admin-kpi-card", { hasText: "Consentement WhatsApp éligible" });
      await expect(waReportCardFr).toBeVisible();
      await expect(waReportCardFr.locator(".admin-kpi-value")).toHaveText("2");
      await expect(waReportCardFr).toContainText("Historiques non liés : 1");
      await page.getByRole("link", { name: "7 derniers jours" }).click();
      await expect(page).toHaveURL(/window=7d/);
      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [1440, 1280, 1024, 768, 375]);
      await capturePhase12Screenshot(page, testInfo, "crm-reports-fr");

      // 5b. Browser UI: Contact detail legacy unbound state, FR/AR RTL, touch targets, focus treatment, and fresh consent confirmation
      const verifyConsentSectionControls = async (confirmName: string, revokeName: string) => {
        const confirmBtn = page.locator("#crm-whatsapp-consent").getByRole("button", { name: confirmName });
        const revokeBtn = page.locator("#crm-whatsapp-consent").getByRole("button", { name: revokeName });
        await expect(confirmBtn).toBeVisible();
        await expect(revokeBtn).toBeVisible();

        const statusBtn = page.locator("#crm article").first().getByRole("button");
        await statusBtn.focus();
        await page.keyboard.press("Tab");
        await expect(confirmBtn).toBeFocused();

        const a11yMetrics = await page.evaluate(() => {
          const vw = document.documentElement.clientWidth;
          const active = document.activeElement as HTMLElement | null;
          const outlineStyle = active ? getComputedStyle(active).outlineStyle : "none";
          const outlineWidth = active ? parseFloat(getComputedStyle(active).outlineWidth || "0") : 0;
          const buttons = [...document.querySelectorAll("#crm-whatsapp-consent button")].map((b) => {
            const r = b.getBoundingClientRect();
            return { height: r.height, width: r.width, left: r.left, right: r.right };
          });
          return { vw, outlineStyle, outlineWidth, buttons };
        });

        expect(a11yMetrics.outlineStyle).not.toBe("none");
        expect(a11yMetrics.outlineWidth).toBeGreaterThanOrEqual(2);
        for (const box of a11yMetrics.buttons) {
          expect(box.height).toBeGreaterThanOrEqual(42);
          expect(box.width).toBeGreaterThanOrEqual(44);
          expect(box.left).toBeGreaterThanOrEqual(0);
          expect(box.right).toBeLessThanOrEqual(a11yMetrics.vw + 1);
        }
      };

      await page.goto(`/fr/admin/crm/${orgAId}/contacts/${legacyUnboundContactId}`);
      await expect(page.getByText(/Consentement historique non lié au numéro actuel \(\+21621888009\)/)).toBeVisible();
      await expect(page.getByText(/Déclaration opérateur/)).toBeVisible();
      await expect(page.getByText(/Consentement actif/i)).toHaveCount(0);
      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [1440, 1280, 1024, 768, 375]);
      await verifyConsentSectionControls("Confirmer pour ce numéro", "Retirer le consentement");
      await capturePhase12Screenshot(page, testInfo, "crm-contact-consent-fr", {
        focusSelector: "#crm-whatsapp-consent",
        preserveFocus: true,
      });

      await page.goto(`/ar/admin/crm/${orgAId}/contacts/${legacyUnboundContactId}`);
      expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
      await expect(page.getByText(/موافقة تاريخية غير مرتبطة بالرقم الحالي/)).toBeVisible();
      await expect(page.getByText(/تصريح المشغّل/)).toBeVisible();
      await expect(page.getByText(/Opt-in actif/i)).toHaveCount(0);
      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [1440, 1280, 1024, 768, 375]);
      await verifyConsentSectionControls("تأكيد الموافقة لهذا الرقم", "سحب الموافقة");
      await capturePhase12Screenshot(page, testInfo, "crm-contact-consent-ar-rtl", {
        focusSelector: "#crm-whatsapp-consent",
        preserveFocus: true,
      });

      // Confirm fresh consent for the current normalized number and verify UI + Report KPI update
      await page.goto(`/fr/admin/crm/${orgAId}/contacts/${legacyUnboundContactId}`);
      await page.getByRole("button", { name: "Confirmer pour ce numéro" }).click();
      await expect(page.getByText("Consentement éligible enregistré pour +21621888009")).toBeVisible();
      await expect(page.getByRole("button", { name: "Retirer le consentement" })).toBeVisible();

      await page.goto(`/fr/admin/crm/${orgAId}/reports?window=30d`);
      await expect(waReportCardFr.locator(".admin-kpi-value")).toHaveText("3");
      await expect(waReportCardFr).not.toContainText("Historiques non liés");

      // 6. Arabic RTL, keyboard navigation, and reduced motion checks
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`/ar/admin/crm/${orgAId}/broadcasts`);
      expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
      await expect(page.getByRole("heading", { name: "حملات البث عبر واتساب" })).toBeVisible();
      await page.keyboard.press("Tab");
      const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? null);
      expect(activeTag).not.toBeNull();
      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [1440, 1280, 1024, 768, 375]);
      await capturePhase12Screenshot(page, testInfo, "crm-broadcasts-ar-rtl");

      await page.goto(`/ar/admin/crm/${orgAId}/automations`);
      await expect(page.getByRole("heading", { name: "أتمتة إدارة العملاء" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [1440, 1280, 1024, 768, 375]);
      await capturePhase12Screenshot(page, testInfo, "crm-automations-ar-rtl");

      await page.goto(`/ar/admin/crm/${orgAId}/reports?window=30d`);
      await expect(page.getByRole("heading", { name: "تقارير المسار والقنوات" })).toBeVisible();
      await expect(page.locator(".admin-kpi-label", { hasText: "موافقة واتساب المؤهلة للإرسال" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
      await assertNoHorizontalOverflowAcrossWidths(page, testInfo, [1440, 1280, 1024, 768, 375]);
      await capturePhase12Screenshot(page, testInfo, "crm-reports-ar-rtl");
    } finally {
      await withIsolatedDb(async (db) => {
        await db.query("delete from outbox_event where organization_id = any($1)", [[orgAId, orgBId]]);
        await db.query("delete from crm_broadcast where organization_id = any($1)", [[orgAId, orgBId]]);
        await db.query("delete from crm_automation_rule where organization_id = any($1)", [[orgAId, orgBId]]);
        await db.query("delete from whatsapp_message where organization_id = any($1)", [[orgAId, orgBId]]);
        await db.query("delete from whatsapp_template where organization_id = any($1)", [[orgAId, orgBId]]);
        await db.query("delete from whatsapp_account where organization_id = any($1)", [[orgAId, orgBId]]);
        await db.query("delete from crm_contact where organization_id = any($1)", [[orgAId, orgBId]]);
        await db.query("delete from crm_pipeline_stage where organization_id = any($1)", [[orgAId, orgBId]]);
        await db.query("delete from crm_pipeline where organization_id = any($1)", [[orgAId, orgBId]]);
        await db.query("delete from crm_tag where organization_id = any($1)", [[orgAId, orgBId]]);
        await db.query("delete from organization where id = any($1)", [[orgAId, orgBId]]);
        await db.query("delete from audit_logs where actor_user_id = any($1)", [[adminA.userId, viewerAdmin.userId]]);
        await db.query('delete from "user" where id = any($1)', [[adminA.userId, viewerAdmin.userId]]);
      });
    }
  });
});
