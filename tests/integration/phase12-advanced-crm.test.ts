process.env.ENABLE_WHATSAPP = "true";
process.env.WHATSAPP_ACCESS_TOKEN = "test-access-token";
process.env.WHATSAPP_APP_SECRET = "test-app-secret";
process.env.WHATSAPP_VERIFY_TOKEN = "test-verify-token";

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Client } from "pg";
import { drainOutboxForOrg } from "./helpers/outbox";

const url =
  process.env.TEST_DATABASE_URL ??
  (process.env.NODE_ENV !== "production" ? "postgresql://anei:anei@127.0.0.1:5432/anei" : undefined);

async function withClient(run: (client: Client) => Promise<void>) {
  if (!url) return;
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await run(client);
  } finally {
    await client.end();
  }
}

async function seedUser(client: Client, role: "ADMIN" | "SUPER_ADMIN" | "USER" = "ADMIN") {
  const userId = crypto.randomUUID();
  await client.query(
    `insert into "user" (id, name, email, email_verified, role, profile_type, created_at, updated_at)
     values ($1, $2, $3, true, $4, 'learner', now(), now())`,
    [userId, `P12 ${role}`, `p12-${userId}@example.test`, role],
  );
  if (role === "ADMIN") {
    await client.query(
      `insert into admin_staff_role (user_id, role) values ($1, 'SUPPORT') on conflict do nothing`,
      [userId],
    );
  }
  return userId;
}

async function seedOrg(adminId: string, name = "Phase 12 Org") {
  const { createOrganization } = await import("../../src/server/services/organizations");
  return createOrganization(adminId, { name, slug: `p12-${crypto.randomUUID()}` }, adminId);
}

async function seedWhatsAppAndTemplates(client: Client, orgId: string) {
  const accountId = crypto.randomUUID();
  const phoneNumberId = `${Date.now()}${Math.floor(Math.random() * 100000)}`;
  await client.query(
    `insert into whatsapp_account (id, organization_id, provider, phone_number_id, business_account_id, display_phone_number, status, created_at, updated_at)
     values ($1, $2, 'meta', $3, 'waba_test', '+216 20 000 000', 'ACTIVE', now(), now())`,
    [accountId, orgId, phoneNumberId],
  );

  const approvedId = crypto.randomUUID();
  const pendingId = crypto.randomUUID();
  const rejectedId = crypto.randomUUID();

  await client.query(
    `insert into whatsapp_template (id, organization_id, name, language, category, status, parameter_count, last_synced_at, created_at, updated_at)
     values
       ($1, $4, 'welcome_approved', 'fr', 'UTILITY', 'APPROVED', 1, now(), now(), now()),
       ($2, $4, 'welcome_pending', 'fr', 'MARKETING', 'PENDING', 1, now(), now(), now()),
       ($3, $4, 'welcome_rejected', 'fr', 'MARKETING', 'REJECTED', 0, now(), now(), now())`,
    [approvedId, pendingId, rejectedId, orgId],
  );

  return { accountId, phoneNumberId, approvedId, pendingId, rejectedId };
}

function providerSendOk(wamid: string) {
  return new Response(JSON.stringify({ messages: [{ id: wamid }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

async function cleanupOrgsAndUsers(client: Client, orgIds: string[], userIds: string[]) {
  if (orgIds.length) {
    await client.query("delete from outbox_event where organization_id = any($1)", [orgIds]);
    await client.query("delete from crm_broadcast where organization_id = any($1)", [orgIds]);
    await client.query("delete from crm_automation_rule where organization_id = any($1)", [orgIds]);
    await client.query("delete from whatsapp_webhook_event where organization_id = any($1)", [orgIds]);
    await client.query("delete from whatsapp_message where organization_id = any($1)", [orgIds]);
    await client.query("delete from whatsapp_template where organization_id = any($1)", [orgIds]);
    await client.query("delete from whatsapp_account where organization_id = any($1)", [orgIds]);
    await client.query("delete from admission where organization_id = any($1)", [orgIds]);
    await client.query("delete from assessment where organization_id = any($1)", [orgIds]);
    await client.query("delete from appointment where organization_id = any($1)", [orgIds]);
    await client.query("delete from appointment_availability_rule where organization_id = any($1)", [orgIds]);
    await client.query(
      "delete from crm_contact_activity where contact_id in (select id from crm_contact where organization_id = any($1))",
      [orgIds],
    );
    await client.query(
      "delete from crm_contact_tag where tag_id in (select id from crm_tag where organization_id = any($1))",
      [orgIds],
    );
    await client.query("delete from crm_contact where organization_id = any($1)", [orgIds]);
    await client.query("delete from crm_pipeline_stage where organization_id = any($1)", [orgIds]);
    await client.query("delete from crm_pipeline where organization_id = any($1)", [orgIds]);
    await client.query("delete from crm_tag where organization_id = any($1)", [orgIds]);
    await client.query("delete from organization where id = any($1)", [orgIds]);
  }
  if (userIds.length) {
    await client.query("delete from audit_logs where actor_user_id = any($1)", [userIds]);
    await client.query('delete from "user" where id = any($1)', [userIds]);
  }
}

test(
  "authorizeAdminCrmOrgAccess enforces live membership, active org, and STAFF+ role across tenants",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      process.env.TEST_DATABASE_URL = url;
      const { authorizeAdminCrmOrgAccess } = await import("../../src/server/services/crm-advanced-auth");
      const { db } = await import("../../src/server/db");
      const { organization, organizationMembership } = await import("../../src/server/db/schema");
      const { and, eq } = await import("drizzle-orm");

      const ownerA = await seedUser(client, "ADMIN");
      const viewerA = await seedUser(client, "ADMIN");
      const plainUser = await seedUser(client, "USER");
      const orgA = await seedOrg(ownerA, "Org A");
      const orgB = await seedOrg(ownerA, "Org B");

      // Add viewerA as VIEWER in Org A
      await db.insert(organizationMembership).values({
        organizationId: orgA.id,
        userId: viewerA,
        role: "VIEWER",
        status: "ACTIVE",
      });
      // Remove ownerA's membership in Org B to verify cross-org isolation
      await db
        .delete(organizationMembership)
        .where(and(eq(organizationMembership.organizationId, orgB.id), eq(organizationMembership.userId, ownerA)));

      try {
        const okOwner = await authorizeAdminCrmOrgAccess({
          userId: ownerA,
          platformRole: "ADMIN",
          organizationId: orgA.id,
          platformPermission: "crm.manage",
        });
        assert.equal(okOwner.allowed, true);

        const deniedCrossOrg = await authorizeAdminCrmOrgAccess({
          userId: ownerA,
          platformRole: "ADMIN",
          organizationId: orgB.id,
          platformPermission: "crm.read",
        });
        assert.deepEqual(deniedCrossOrg, {
          allowed: false,
          status: 403,
          reason: "Active organization membership with sufficient role required",
        });

        const deniedViewer = await authorizeAdminCrmOrgAccess({
          userId: viewerA,
          platformRole: "ADMIN",
          organizationId: orgA.id,
          platformPermission: "crm.read",
        });
        assert.equal(deniedViewer.allowed, false);

        const deniedPlatformUser = await authorizeAdminCrmOrgAccess({
          userId: plainUser,
          platformRole: "USER",
          organizationId: orgA.id,
          platformPermission: "crm.read",
        });
        assert.equal(deniedPlatformUser.allowed, false);

        // Suspend Org A and revoke ownerA's membership sequentially
        await db.update(organization).set({ status: "SUSPENDED" }).where(eq(organization.id, orgA.id));
        const deniedSuspended = await authorizeAdminCrmOrgAccess({
          userId: ownerA,
          platformRole: "ADMIN",
          organizationId: orgA.id,
          platformPermission: "crm.read",
        });
        assert.equal(deniedSuspended.allowed, false);

        await db.update(organization).set({ status: "ACTIVE" }).where(eq(organization.id, orgA.id));
        await db
          .update(organizationMembership)
          .set({ status: "REVOKED" })
          .where(and(eq(organizationMembership.organizationId, orgA.id), eq(organizationMembership.userId, ownerA)));
        const deniedRevoked = await authorizeAdminCrmOrgAccess({
          userId: ownerA,
          platformRole: "ADMIN",
          organizationId: orgA.id,
          platformPermission: "crm.read",
        });
        assert.equal(deniedRevoked.allowed, false);
      } finally {
        await cleanupOrgsAndUsers(client, [orgA.id, orgB.id], [ownerA, viewerA, plainUser]);
      }
    });
  },
);

test(
  "CRM automations validate templates, enforce consent/loop guards, avoid duplicates, and never send after consent or template revocation",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      process.env.TEST_DATABASE_URL = url;
      const { createCrmPipeline, createCrmPipelineStage, createCrmTag, createCrmContact, moveCrmContactStage, attachCrmContactTag, updateCrmContact } =
        await import("../../src/server/services/crm");
      const { createCrmAutomationRule, enqueueMatchingCrmAutomations } = await import(
        "../../src/server/services/crm-automations"
      );
      const { db } = await import("../../src/server/db");
      const { crmAutomationRun, whatsappTemplate } = await import("../../src/server/db/schema");
      const { and, eq } = await import("drizzle-orm");

      const adminId = await seedUser(client, "ADMIN");
      const org = await seedOrg(adminId, "Auto Org");
      const { approvedId, pendingId, rejectedId } = await seedWhatsAppAndTemplates(client, org.id);

      let fetchCalls = 0;
      const wamidRunPrefix = crypto.randomUUID().slice(0, 8);
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async () => {
        fetchCalls += 1;
        return providerSendOk(`wamid.auto.${wamidRunPrefix}.${fetchCalls}`);
      }) as typeof fetch;

      try {
        const pRes = await createCrmPipeline(adminId, org.id, "Admissions");
        assert.equal(pRes.kind, "ok");
        const sRes = await createCrmPipelineStage(adminId, org.id, pRes.id, "Qualifié", 1);
        assert.equal(sRes.kind, "ok");
        const tagRes = await createCrmTag(adminId, org.id, "VIP");
        assert.equal(tagRes.kind, "ok");

        // Non-approved templates are rejected on rule creation
        const badPending = await createCrmAutomationRule(adminId, "OWNER", org.id, {
          name: "Pending rule",
          triggerEventType: "STAGE_CHANGED",
          actionType: "SEND_WHATSAPP_TEMPLATE",
          templateId: pendingId,
          templateLanguage: "fr",
          parameterMode: "CONTACT_FIRST_NAME",
          status: "ACTIVE",
        });
        assert.equal(badPending.kind, "invalid_template");

        const badRejected = await createCrmAutomationRule(adminId, "OWNER", org.id, {
          name: "Rejected rule",
          triggerEventType: "STAGE_CHANGED",
          actionType: "SEND_WHATSAPP_TEMPLATE",
          templateId: rejectedId,
          templateLanguage: "fr",
          parameterMode: "NONE",
          status: "ACTIVE",
        });
        assert.equal(badRejected.kind, "invalid_template");

        // Active WhatsApp rule + Draft rule (must not fire) + Tag rule on TAG_ATTACHED (must not loop)
        const activeRule = await createCrmAutomationRule(adminId, "OWNER", org.id, {
          name: "Stage Welcome WA",
          triggerEventType: "STAGE_CHANGED",
          conditionStageId: sRes.id,
          actionType: "SEND_WHATSAPP_TEMPLATE",
          templateId: approvedId,
          templateLanguage: "fr",
          parameterMode: "CONTACT_FIRST_NAME",
          status: "ACTIVE",
        });
        assert.equal(activeRule.kind, "ok");

        const draftRule = await createCrmAutomationRule(adminId, "OWNER", org.id, {
          name: "Draft should skip",
          triggerEventType: "STAGE_CHANGED",
          conditionStageId: sRes.id,
          actionType: "SEND_WHATSAPP_TEMPLATE",
          templateId: approvedId,
          templateLanguage: "fr",
          parameterMode: "CONTACT_FIRST_NAME",
          status: "DRAFT",
        });
        assert.equal(draftRule.kind, "ok");

        const loopTagRule = await createCrmAutomationRule(adminId, "OWNER", org.id, {
          name: "Self Tag Rule",
          triggerEventType: "TAG_ATTACHED",
          actionType: "ATTACH_TAG",
          targetTagId: tagRes.id,
          status: "ACTIVE",
        });
        assert.equal(loopTagRule.kind, "ok");

        // Contact with consent
        const c1 = await createCrmContact(adminId, org.id, {
          firstName: "Yasmine",
          lastName: "Khelil",
          phone: "+216 20 111 222",
          whatsappOptIn: true,
        });
        assert.equal(c1.kind, "ok");

        const moved = await moveCrmContactStage(adminId, org.id, c1.id, sRes.id);
        assert.equal(moved.kind, "ok");

        // Ensure no synchronous fetch call happened during request/mutation handler!
        assert.equal(fetchCalls, 0);

        await drainOutboxForOrg(org.id);
        assert.equal(fetchCalls, 1, "Active rule must trigger exactly one outbound Meta call after outbox drain");

        // Duplicate delivery of the exact same trigger key must be idempotent
        await db.transaction(async (tx) => {
          await enqueueMatchingCrmAutomations(tx, {
            organizationId: org.id,
            triggerEventType: "STAGE_CHANGED",
            contactId: c1.id,
            stageId: sRes.id,
            sourceEventKey: "STAGE_CHANGED:dup-key-test",
          });
          await enqueueMatchingCrmAutomations(tx, {
            organizationId: org.id,
            triggerEventType: "STAGE_CHANGED",
            contactId: c1.id,
            stageId: sRes.id,
            sourceEventKey: "STAGE_CHANGED:dup-key-test",
          });
        });
        await drainOutboxForOrg(org.id);
        assert.equal(fetchCalls, 2, "Identical sourceEventKey delivered twice must send once");

        // Tag attach triggers loopTagRule -> inserts tag directly without re-enqueuing TAG_ATTACHED again
        await attachCrmContactTag(adminId, org.id, c1.id, tagRes.id);
        await drainOutboxForOrg(org.id);
        const tagRuns = await db
          .select()
          .from(crmAutomationRun)
          .where(and(eq(crmAutomationRun.organizationId, org.id), eq(crmAutomationRun.ruleId, loopTagRule.id)));
        assert.equal(tagRuns.length, 1);

        // Consent revoked AFTER enqueue (before worker dispatch) -> aborts Meta call cleanly
        const c2 = await createCrmContact(adminId, org.id, {
          firstName: "Nour",
          lastName: "Mansouri",
          phone: "+216 22 333 444",
          whatsappOptIn: true,
        });
        assert.equal(c2.kind, "ok");
        await moveCrmContactStage(adminId, org.id, c2.id, sRes.id);
        await updateCrmContact(adminId, org.id, c2.id, { whatsappOptIn: false });
        const beforeConsentRevokeFetch = fetchCalls;
        await drainOutboxForOrg(org.id);
        assert.equal(fetchCalls, beforeConsentRevokeFetch, "Revoked consent before dispatch must not invoke Meta");

        // Template revoked (APPROVED -> PAUSED) AFTER enqueue -> aborts Meta call cleanly
        const c3 = await createCrmContact(adminId, org.id, {
          firstName: "Sami",
          lastName: "Trabelsi",
          phone: "+216 29 555 666",
          whatsappOptIn: true,
        });
        assert.equal(c3.kind, "ok");
        await moveCrmContactStage(adminId, org.id, c3.id, sRes.id);
        await db.update(whatsappTemplate).set({ status: "PAUSED" }).where(eq(whatsappTemplate.id, approvedId));
        const beforeTemplatePauseFetch = fetchCalls;
        await drainOutboxForOrg(org.id);
        assert.equal(fetchCalls, beforeTemplatePauseFetch, "Paused template at dispatch time must not invoke Meta");
      } finally {
        globalThis.fetch = originalFetch;
        await cleanupOrgsAndUsers(client, [org.id], [adminId]);
      }
    });
  },
);

test(
  "WhatsApp broadcasts enforce segment exclusions, approved templates, dispatch-time rechecks, webhooks, concurrency-safe daily quota & TZ rollover, and PG reporting",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      process.env.TEST_DATABASE_URL = url;
      const { createCrmPipeline, createCrmPipelineStage, createCrmContact, archiveCrmContact, updateCrmContact, moveCrmContactStage } =
        await import("../../src/server/services/crm");
      const { createAppointment } = await import("../../src/server/services/appointments");
      const { previewCrmBroadcast, createAndQueueCrmBroadcast } = await import(
        "../../src/server/services/crm-broadcasts"
      );
      const { ingestWebhookEvents } = await import("../../src/server/services/whatsapp-webhook");
      const { getCrmPipelineReport, getCrmBroadcastDetail } = await import(
        "../../src/server/queries/crm-advanced"
      );
      const { db } = await import("../../src/server/db");
      const { whatsappTemplate } = await import("../../src/server/db/schema");
      const { eq } = await import("drizzle-orm");

      const adminId = await seedUser(client, "ADMIN");
      const orgA = await seedOrg(adminId, "Broadcast Org A");
      const orgB = await seedOrg(adminId, "Isolated Org B");
      const { approvedId, pendingId, phoneNumberId } = await seedWhatsAppAndTemplates(client, orgA.id);

      let fetchCalls = 0;
      let nextWamid = 1;
      const wamidRunPrefix = crypto.randomUUID().slice(0, 8);
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async () => {
        fetchCalls += 1;
        return providerSendOk(`wamid.bc.${wamidRunPrefix}.${nextWamid++}`);
      }) as typeof fetch;

      try {
        const pA = await createCrmPipeline(adminId, orgA.id, "Parcours A");
        assert.equal(pA.kind, "ok");
        const sA = await createCrmPipelineStage(adminId, orgA.id, pA.id, "Découverte", 1);
        assert.equal(sA.kind, "ok");

        // Contacts in Org A:
        // 1 & 2 eligible, 3 no consent, 4 suppressed, 5 invalid phone, 6 duplicate phone of 1, 7 archived
        const e1 = await createCrmContact(adminId, orgA.id, { firstName: "Ali", lastName: "One", phone: "+216 21 000 001", whatsappOptIn: true });
        const e2 = await createCrmContact(adminId, orgA.id, { firstName: "Beya", lastName: "Two", phone: "+216 21 000 002", whatsappOptIn: true });
        const noConsent = await createCrmContact(adminId, orgA.id, { firstName: "C", lastName: "No", phone: "+216 21 000 003", whatsappOptIn: false });
        const suppressed = await createCrmContact(adminId, orgA.id, { firstName: "D", lastName: "Sup", phone: "+216 21 000 004", whatsappOptIn: true, whatsappSuppressed: true });
        const badPhone = await createCrmContact(adminId, orgA.id, { firstName: "E", lastName: "Bad", phone: "123", whatsappOptIn: true });
        const dupPhone = await createCrmContact(adminId, orgA.id, { firstName: "F", lastName: "Dup", phone: "+216 21 000 001", whatsappOptIn: true });
        const archived = await createCrmContact(adminId, orgA.id, { firstName: "G", lastName: "Arch", phone: "+216 21 000 007", whatsappOptIn: true });
        assert.ok(e1.kind === "ok" && e2.kind === "ok" && archived.kind === "ok");
        assert.ok(noConsent.kind === "ok" && suppressed.kind === "ok" && badPhone.kind === "ok" && dupPhone.kind === "ok");

        await moveCrmContactStage(adminId, orgA.id, e1.id, sA.id);
        await archiveCrmContact(adminId, orgA.id, archived.id);
        const apptStart = new Date("2026-06-15T10:00:00.000Z");
        const apptEnd = new Date("2026-06-15T10:45:00.000Z");
        await createAppointment(adminId, "OWNER", orgA.id, {
          contactId: e1.id,
          assignedToUserId: adminId,
          type: "ASSESSMENT",
          startAt: apptStart,
          endAt: apptEnd,
        });

        // Cross-org contact in Org B (same phone, must never leak into Org A)
        const orgBContact = await createCrmContact(adminId, orgB.id, {
          firstName: "Foreign",
          lastName: "Contact",
          phone: "+216 55 999 888",
          whatsappOptIn: true,
        });
        assert.equal(orgBContact.kind, "ok");

        // Reject pending template at preview & enqueue
        const badPreview = await previewCrmBroadcast("OWNER", orgA.id, {
          templateId: pendingId,
          language: "fr",
          parameterMode: "CONTACT_FIRST_NAME",
          segmentFilter: {},
        });
        assert.equal(badPreview.kind, "invalid_template");

        const badEnqueue = await createAndQueueCrmBroadcast(adminId, "OWNER", orgA.id, {
          name: "Bad template campaign",
          templateId: pendingId,
          language: "fr",
          parameterMode: "CONTACT_FIRST_NAME",
          segmentFilter: {},
        });
        assert.equal(badEnqueue.kind, "invalid_template");

        // Viewer denied
        const viewerPreview = await previewCrmBroadcast("VIEWER", orgA.id, {
          templateId: approvedId,
          language: "fr",
          parameterMode: "CONTACT_FIRST_NAME",
          segmentFilter: {},
        });
        assert.equal(viewerPreview.kind, "forbidden");

        // Preview validates segment breakdown accurately
        const okPreview = await previewCrmBroadcast("STAFF", orgA.id, {
          templateId: approvedId,
          language: "fr",
          parameterMode: "CONTACT_FIRST_NAME",
          segmentFilter: {},
        });
        assert.equal(okPreview.kind, "ok");
        assert.equal(okPreview.eligibleCount, 2);
        assert.equal(okPreview.skippedNoConsent, 1);
        assert.equal(okPreview.skippedSuppressedOrOptOut, 1);
        assert.equal(okPreview.skippedInvalidPhone, 1);
        assert.equal(okPreview.skippedDuplicatePhone, 1);

        // Concurrency-safe daily limit: dailyLimit = 2 (each broadcast targets 2 contacts)
        const day1Tunis = new Date("2026-06-01T22:30:00.000Z"); // 2026-06-01 23:30 Africa/Tunis
        const [r1, r2] = await Promise.all([
          createAndQueueCrmBroadcast(
            adminId,
            "OWNER",
            orgA.id,
            {
              name: "Concurrent Campaign 1",
              templateId: approvedId,
              language: "fr",
              parameterMode: "CONTACT_FIRST_NAME",
              segmentFilter: {},
            },
            { now: day1Tunis, dailyLimit: 2, timeZone: "Africa/Tunis" },
          ),
          createAndQueueCrmBroadcast(
            adminId,
            "OWNER",
            orgA.id,
            {
              name: "Concurrent Campaign 2",
              templateId: approvedId,
              language: "fr",
              parameterMode: "CONTACT_FIRST_NAME",
              segmentFilter: {},
            },
            { now: day1Tunis, dailyLimit: 2, timeZone: "Africa/Tunis" },
          ),
        ]);
        const outcomes = [r1, r2];
        const okBroadcasts = outcomes.filter((r) => r.kind === "ok");
        const quotaBlocked = outcomes.filter((r) => r.kind === "daily_limit_exceeded");
        assert.equal(okBroadcasts.length, 1, "Exactly one concurrent broadcast fits within dailyLimit=2");
        assert.equal(quotaBlocked.length, 1, "Second concurrent broadcast must hit advisory-locked daily quota");
        assert.equal(fetchCalls, 0, "Enqueue must never call Meta synchronously");

        // Revoke e2's consent after enqueue, before outbox dispatch
        await updateCrmContact(adminId, orgA.id, e2.id, { whatsappOptIn: false });
        await drainOutboxForOrg(orgA.id);
        assert.equal(fetchCalls, 1, "Only e1 should send; e2 consented-revoked after enqueue must be aborted");

        const detailAfterSend = await getCrmBroadcastDetail(orgA.id, okBroadcasts[0].id);
        assert.ok(detailAfterSend);
        const sentRec = detailAfterSend.recipients.find((r) => r.contactId === e1.id);
        const blockedRec = detailAfterSend.recipients.find((r) => r.contactId === e2.id);
        assert.equal(sentRec?.status, "SENT");
        assert.equal(blockedRec?.status, "SKIPPED");
        assert.equal(blockedRec?.skipOrErrorCode, "CONSENT_REVOKED");

        // Simulate Meta DELIVERED webhook for e1
        await ingestWebhookEvents([
          {
            kind: "status_update",
            messageId: `wamid.bc.${wamidRunPrefix}.1`,
            status: "DELIVERED",
            timestamp: 1780000000,
            providerErrorCode: null,
            providerErrorMessage: null,
          },
        ]);
        void phoneNumberId;
        const detailAfterWebhook = await getCrmBroadcastDetail(orgA.id, okBroadcasts[0].id);
        assert.equal(detailAfterWebhook?.recipients.find((r) => r.contactId === e1.id)?.status, "DELIVERED");
        assert.equal(detailAfterWebhook?.broadcast.status, "PARTIAL_FAILURE");

        // Next calendar day in Africa/Tunis (+61 mins -> 00:31 next day): quota resets!
        await updateCrmContact(adminId, orgA.id, e2.id, { whatsappOptIn: true });
        const day2Tunis = new Date("2026-06-01T23:31:00.000Z"); // 2026-06-02 00:31 Africa/Tunis
        const nextDayBroadcast = await createAndQueueCrmBroadcast(
          adminId,
          "OWNER",
          orgA.id,
          {
            name: "Day 2 Reset Campaign",
            templateId: approvedId,
            language: "fr",
            parameterMode: "CONTACT_FIRST_NAME",
            segmentFilter: {},
          },
          { now: day2Tunis, dailyLimit: 2, timeZone: "Africa/Tunis" },
        );
        assert.equal(nextDayBroadcast.kind, "ok");
        assert.equal(nextDayBroadcast.dailyWindowKey, "2026-06-02");

        // Template changed from APPROVED -> REJECTED before dispatch stops sends completely
        await db.update(whatsappTemplate).set({ status: "REJECTED" }).where(eq(whatsappTemplate.id, approvedId));
        const beforeTemplateBlocked = fetchCalls;
        await drainOutboxForOrg(orgA.id);
        assert.equal(fetchCalls, beforeTemplateBlocked, "Non-approved template at dispatch time must send 0 messages");

        // PostgreSQL-aggregated reporting checks Org A isolation vs Org B
        const [reportA, reportB] = await Promise.all([
          getCrmPipelineReport(orgA.id, "30d"),
          getCrmPipelineReport(orgB.id, "30d"),
        ]);
        assert.equal(reportA.contacts.activeTotal, 6);
        assert.equal(reportA.contacts.archivedTotal, 1);
        assert.equal(reportA.stageTransitionsInWindow, 1);
        assert.equal(reportA.appointmentsInWindow.scheduled, 1);
        assert.equal(reportA.messagingInWindow.outboundDelivered, 1);
        assert.equal(reportA.messagingInWindow.broadcastsCreated, 2);

        assert.equal(reportB.contacts.activeTotal, 1);
        assert.equal(reportB.messagingInWindow.broadcastsCreated, 0);
        assert.equal(reportB.appointmentsInWindow.scheduled, 0);
      } finally {
        globalThis.fetch = originalFetch;
        await cleanupOrgsAndUsers(client, [orgA.id, orgB.id], [adminId]);
      }
    });
  },
);

test(
  "bookLearnerAppointment atomically triggers APPOINTMENT_CREATED automation once and rolls back booking if outbox persistence fails",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      process.env.TEST_DATABASE_URL = url;
      const { createCrmContact } = await import("../../src/server/services/crm");
      const { createCrmAutomationRule } = await import("../../src/server/services/crm-automations");
      const { createAvailabilityRules, listAdminAvailabilityRules, bookLearnerAppointment } = await import(
        "../../src/server/services/learner-appointments"
      );
      const { runOutboxCycle } = await import("../../src/server/queue/worker-engine");

      const adminId = await seedUser(client, "ADMIN");
      const learnerId = await seedUser(client, "USER");
      const org = await seedOrg(adminId, "Learner Booking Org");
      const { approvedId } = await seedWhatsAppAndTemplates(client, org.id);

      const triggerSuffix = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
      const fnName = `fn_p12_fail_outbox_${triggerSuffix}`;
      const trgName = `trg_p12_fail_outbox_${triggerSuffix}`;

      let fetchCalls = 0;
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async () => {
        fetchCalls += 1;
        return providerSendOk(`wamid.learner.${triggerSuffix}.${fetchCalls}`);
      }) as typeof fetch;

      try {
        const contactRes = await createCrmContact(adminId, org.id, {
          firstName: "Lina",
          lastName: "Apprenante",
          phone: "+216 24 111 222",
          linkedUserId: learnerId,
          whatsappOptIn: true,
        });
        assert.equal(contactRes.kind, "ok");

        const ruleRes = await createCrmAutomationRule(adminId, "OWNER", org.id, {
          name: "Booking confirmation WA",
          triggerEventType: "APPOINTMENT_CREATED",
          actionType: "SEND_WHATSAPP_TEMPLATE",
          templateId: approvedId,
          templateLanguage: "fr",
          parameterMode: "CONTACT_FIRST_NAME",
          status: "ACTIVE",
        });
        assert.equal(ruleRes.kind, "ok");

        const futureDate = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Africa/Tunis",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date(Date.now() + 3 * 86_400_000));

        const avail = await createAvailabilityRules(adminId, {
          specificDate: futureDate,
          startMinute: 600,
          endMinute: 720,
          durationMinutes: 30,
          type: "ASSESSMENT",
          sessionType: "INDIVIDUAL",
          capacity: 1,
        });
        assert.equal(avail.kind, "ok");

        const adminRules = await listAdminAvailabilityRules(adminId);
        assert.equal(adminRules.length, 1);
        assert.ok(adminRules[0]!.instances.length >= 2);

        const slot1 = adminRules[0]!.instances[0]!;
        const slot2 = adminRules[0]!.instances[1]!;

        const booking = await bookLearnerAppointment(learnerId, adminRules[0]!.id, new Date(slot1.startAt));
        assert.equal(booking.kind, "ok");
        assert.equal(fetchCalls, 0, "Booking handler must never invoke Meta synchronously");

        const runRows = await client.query(
          `select id, status, trigger_event_key from crm_automation_run where organization_id = $1`,
          [org.id],
        );
        assert.equal(runRows.rowCount, 1);
        assert.equal(runRows.rows[0].trigger_event_key, `appointment-created:${booking.id}`);

        const outboxRows = await client.query(
          `select id, event_type from outbox_event where organization_id = $1 and event_type = 'CRM_AUTOMATION_EXECUTE'`,
          [org.id],
        );
        assert.equal(outboxRows.rowCount, 1);

        await drainOutboxForOrg(org.id);
        await runOutboxCycle({ organizationId: org.id });
        assert.equal(fetchCalls, 1, "Draining and retrying outbox must produce exactly one Meta send");

        const doneRuns = await client.query(
          `select status from crm_automation_run where organization_id = $1`,
          [org.id],
        );
        assert.equal(doneRuns.rows[0].status, "SUCCEEDED");

        // Atomicity check: an outbox persistence failure must roll back the entire learner booking transaction.
        await client.query(`
          create function ${fnName}() returns trigger as $$
          begin
            if NEW.event_type = 'CRM_AUTOMATION_EXECUTE' and NEW.organization_id = '${org.id}' then
              raise exception 'simulated outbox persistence failure';
            end if;
            return NEW;
          end;
          $$ language plpgsql;
        `);
        await client.query(`
          create trigger ${trgName}
          before insert on outbox_event
          for each row execute function ${fnName}();
        `);

        await assert.rejects(
          () => bookLearnerAppointment(learnerId, adminRules[0]!.id, new Date(slot2.startAt)),
          (err: unknown) => {
            const e = err as { message?: string; cause?: { message?: string } };
            return Boolean(
              e?.message?.includes("simulated outbox persistence failure") ||
                e?.cause?.message?.includes("simulated outbox persistence failure"),
            );
          },
        );

        const apptsAfterRollback = await client.query(
          `select count(*)::int as cnt from appointment where organization_id = $1`,
          [org.id],
        );
        assert.equal(apptsAfterRollback.rows[0].cnt, 1, "Failed outbox persist must roll back the new booking cleanly");
      } finally {
        globalThis.fetch = originalFetch;
        await client.query(`drop trigger if exists ${trgName} on outbox_event`).catch(() => {});
        await client.query(`drop function if exists ${fnName}()`).catch(() => {});
        await cleanupOrgsAndUsers(client, [org.id], [adminId, learnerId]);
      }
    });
  },
);

test(
  "Broadcast preview and enqueue agree on blank/whitespace personalization eligibility and leave zero partial rows on failure",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      process.env.TEST_DATABASE_URL = url;
      const { createCrmContact } = await import("../../src/server/services/crm");
      const { previewCrmBroadcast, createAndQueueCrmBroadcast } = await import(
        "../../src/server/services/crm-broadcasts"
      );
      const { listCrmBroadcasts } = await import("../../src/server/queries/crm-advanced");

      const adminId = await seedUser(client, "ADMIN");
      const org = await seedOrg(adminId, "Broadcast Preflight Org");
      const { approvedId } = await seedWhatsAppAndTemplates(client, org.id);

      try {
        // 1 valid recipient followed by 1 legacy/fixture contact with whitespace-only firstName
        const valid = await createCrmContact(adminId, org.id, {
          firstName: "Amine",
          lastName: "Ben Salem",
          phone: "+216 20 777 001",
          whatsappOptIn: true,
        });
        assert.equal(valid.kind, "ok");

        await client.query(
          `insert into crm_contact (id, organization_id, first_name, last_name, phone, status, whatsapp_opt_in, whatsapp_opt_in_phone, whatsapp_suppressed, created_by_user_id, created_at, updated_at)
           values ($1, $2, '   ', 'LegacyContact', '+216 20 777 002', 'ACTIVE', true, '21620777002', false, $3, now() + interval '1 second', now())`,
          [crypto.randomUUID(), org.id, adminId],
        );

        const previewRes = await previewCrmBroadcast("OWNER", org.id, {
          templateId: approvedId,
          language: "fr",
          parameterMode: "CONTACT_FIRST_NAME",
          segmentFilter: {},
        });
        assert.equal(previewRes.kind, "invalid_parameters");

        const enqueueRes = await createAndQueueCrmBroadcast(adminId, "OWNER", org.id, {
          name: "Must Abort Before Any Write",
          templateId: approvedId,
          language: "fr",
          parameterMode: "CONTACT_FIRST_NAME",
          segmentFilter: {},
        });
        assert.equal(enqueueRes.kind, "invalid_parameters");

        const [bcCount, recCount, msgCount, outboxCount, auditCount, listed] = await Promise.all([
          client.query("select count(*)::int as cnt from crm_broadcast where organization_id = $1", [org.id]),
          client.query("select count(*)::int as cnt from crm_broadcast_recipient where organization_id = $1", [org.id]),
          client.query("select count(*)::int as cnt from whatsapp_message where organization_id = $1", [org.id]),
          client.query("select count(*)::int as cnt from outbox_event where organization_id = $1", [org.id]),
          client.query("select count(*)::int as cnt from audit_logs where actor_user_id = $1 and action = 'crm.broadcast.queue'", [adminId]),
          listCrmBroadcasts(org.id),
        ]);

        assert.equal(bcCount.rows[0].cnt, 0);
        assert.equal(recCount.rows[0].cnt, 0);
        assert.equal(msgCount.rows[0].cnt, 0);
        assert.equal(outboxCount.rows[0].cnt, 0);
        assert.equal(auditCount.rows[0].cnt, 0);
        assert.equal(listed.quota.usedToday, 0);
      } finally {
        await cleanupOrgsAndUsers(client, [org.id], [adminId]);
      }
    });
  },
);

test(
  "Concurrent broadcast requests with identical requestId are serialized safely and create exactly one campaign and quota charge",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      process.env.TEST_DATABASE_URL = url;
      const { createCrmContact } = await import("../../src/server/services/crm");
      const { createAndQueueCrmBroadcast } = await import("../../src/server/services/crm-broadcasts");
      const { listCrmBroadcasts } = await import("../../src/server/queries/crm-advanced");

      const adminId = await seedUser(client, "ADMIN");
      const org = await seedOrg(adminId, "Concurrent Idem Org");
      const { approvedId } = await seedWhatsAppAndTemplates(client, org.id);

      try {
        const c1 = await createCrmContact(adminId, org.id, {
          firstName: "Youssef",
          lastName: "One",
          phone: "+216 25 100 001",
          whatsappOptIn: true,
        });
        const c2 = await createCrmContact(adminId, org.id, {
          firstName: "Salma",
          lastName: "Two",
          phone: "+216 25 100 002",
          whatsappOptIn: true,
        });
        assert.ok(c1.kind === "ok" && c2.kind === "ok");

        const sharedRequestId = `idem-${crypto.randomUUID()}`;
        const [r1, r2] = await Promise.all([
          createAndQueueCrmBroadcast(adminId, "OWNER", org.id, {
            name: "Concurrent Idempotent Broadcast",
            templateId: approvedId,
            language: "fr",
            parameterMode: "CONTACT_FIRST_NAME",
            segmentFilter: {},
            requestId: sharedRequestId,
          }),
          createAndQueueCrmBroadcast(adminId, "OWNER", org.id, {
            name: "Concurrent Idempotent Broadcast",
            templateId: approvedId,
            language: "fr",
            parameterMode: "CONTACT_FIRST_NAME",
            segmentFilter: {},
            requestId: sharedRequestId,
          }),
        ]);

        assert.equal(r1.kind, "ok");
        assert.equal(r2.kind, "ok");
        assert.equal(r1.id, r2.id);
        assert.deepEqual([r1.created, r2.created].sort(), [false, true]);
        assert.equal(r1.totalTargeted, 2);
        assert.equal(r2.totalTargeted, 2);

        const [bcCount, recCount, msgCount, outboxCount, listed] = await Promise.all([
          client.query("select count(*)::int as cnt from crm_broadcast where organization_id = $1", [org.id]),
          client.query("select count(*)::int as cnt from crm_broadcast_recipient where organization_id = $1", [org.id]),
          client.query("select count(*)::int as cnt from whatsapp_message where organization_id = $1", [org.id]),
          client.query("select count(*)::int as cnt from outbox_event where organization_id = $1", [org.id]),
          listCrmBroadcasts(org.id),
        ]);

        assert.equal(bcCount.rows[0].cnt, 1);
        assert.equal(recCount.rows[0].cnt, 2);
        assert.equal(msgCount.rows[0].cnt, 2);
        assert.equal(outboxCount.rows[0].cnt, 2);
        assert.equal(listed.quota.usedToday, 2);
      } finally {
        await cleanupOrgsAndUsers(client, [org.id], [adminId]);
      }
    });
  },
);

test(
  "Broadcast scalability: 50,000-contact tag segment matches reference counts, rejects quota fast without writes, and streams bounded batches without N+1 queries",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const { createCrmTag } = await import("../../src/server/services/crm");
      const { previewCrmBroadcast, createAndQueueCrmBroadcast } = await import(
        "../../src/server/services/crm-broadcasts"
      );
      const { normalizeWhatsAppPhone } = await import("../../src/server/whatsapp/phone");
      const { resolveContactTemplateParameters } = await import("../../src/modules/crm/domain/permissions");
      const { Client: PgClient } = await import("pg");

      const adminId = await seedUser(client, "ADMIN");
      const org = await seedOrg(adminId, "Scale Org A");
      const otherOrg = await seedOrg(adminId, "Scale Isolated Org B");
      const { approvedId } = await seedWhatsAppAndTemplates(client, org.id);

      const tagLarge = await createCrmTag(adminId, org.id, "Scale40k");
      const tagBatch = await createCrmTag(adminId, org.id, "ScaleBatch");
      const tagOther = await createCrmTag(adminId, otherOrg.id, "OtherOrgTag");
      assert.ok(tagLarge.kind === "ok" && tagBatch.kind === "ok" && tagOther.kind === "ok");

      // Wrap PgClient.prototype.query to measure real SQL statements across both non-tx and tx calls cleanly.
      const originalProtoQuery = PgClient.prototype.query as (...args: unknown[]) => unknown;
      let trackedQueries = 0;
      let trackingEnabled = false;
      (PgClient.prototype as unknown as { query: (...args: unknown[]) => unknown }).query = function (
        this: unknown,
        ...args: unknown[]
      ) {
        if (trackingEnabled) trackedQueries += 1;
        return originalProtoQuery.apply(this, args);
      };

      try {
        // Seed 50,000 synthetic contacts cleanly in PG with mixed consent, suppression, archive, legacy formatted & duplicate phones.
        await client.query(
          `with seed as (
             select
               gs,
               case
                 when (gs % 10) = 4 then
                   case (gs % 3)
                     when 0 then '123'
                     when 1 then '+21 000 001'
                     else '21600001'
                   end
                 else
                   case (gs % 4)
                     when 0 then '+216 (22) ' || lpad(((gs % 10000) / 100)::text, 3, '0') || '-' || lpad(((gs % 10000) % 1000)::text, 3, '0')
                     when 1 then '22 ' || lpad(((gs % 10000) / 1000)::text, 3, '0') || ' ' || lpad((gs % 1000)::text, 3, '0')
                     when 2 then '00216 22.' || lpad((gs % 10000)::text, 6, '0')
                     else '22-' || lpad((gs % 10000)::text, 6, '0')
                   end
               end as raw_phone,
               ((gs % 10) <> 3 and (gs % 10) <> 4) as opt_in
             from generate_series(1, 50000) as gs
           )
           insert into crm_contact (
             id, organization_id, first_name, last_name, phone, status,
             whatsapp_opt_in, whatsapp_opt_in_phone, whatsapp_opt_out_at, whatsapp_suppressed,
             created_by_user_id, created_at, updated_at
           )
           select
             'scale-' || s.gs::text,
             $1,
             'Learner' || s.gs::text,
             'Test',
             s.raw_phone,
             case when (s.gs % 25) = 0 then 'ARCHIVED' else 'ACTIVE' end,
             s.opt_in,
             case
               when s.opt_in then
                 case
                   when length(regexp_replace(s.raw_phone, '[^0123456789]', '', 'g')) = 8
                     and left(regexp_replace(s.raw_phone, '[^0123456789]', '', 'g'), 3) <> '216'
                     and strpos(s.raw_phone, '+') = 0
                   then '216' || regexp_replace(s.raw_phone, '[^0123456789]', '', 'g')
                   else regexp_replace(s.raw_phone, '[^0123456789]', '', 'g')
                 end
               else null
             end,
             case when (s.gs % 20) = 2 then timestamp with time zone '2026-01-10T00:00:00Z' else null end,
             ((s.gs % 10) = 1),
             $2,
             timestamp with time zone '2026-01-01T00:00:00Z' + (s.gs * interval '1 millisecond'),
             timestamp with time zone '2026-01-01T00:00:00Z'
           from seed s`,
          [org.id, adminId],
        );

        // Attach tagLarge to 40,000 contacts and tagBatch to the first 1,600 contacts (producing > 250 eligible).
        await client.query(
          `insert into crm_contact_tag (contact_id, tag_id, created_at)
           select 'scale-' || gs::text, $1, now()
           from generate_series(1, 40000) as gs`,
          [tagLarge.id],
        );
        await client.query(
          `insert into crm_contact_tag (contact_id, tag_id, created_at)
           select 'scale-' || gs::text, $1, now()
           from generate_series(1, 1600) as gs`,
          [tagBatch.id],
        );

        // Cross-org isolation contacts in otherOrg (must never leak into Scale Org A counts).
        await client.query(
          `insert into crm_contact (
             id, organization_id, first_name, last_name, phone, status,
             whatsapp_opt_in, whatsapp_opt_in_phone, whatsapp_suppressed, created_by_user_id, created_at, updated_at
           )
           select
             'other-scale-' || gs::text,
             $1,
             'Foreign',
             'OrgB',
             '+216 29 000 ' || lpad(gs::text, 3, '0'),
             'ACTIVE',
             true,
             '21629000' || lpad(gs::text, 3, '0'),
             false,
             $2,
             now(),
             now()
           from generate_series(1, 200) as gs`,
          [otherOrg.id, adminId],
        );

        // Independent JS reference evaluator on fetched test rows to verify 100% SQL/batch parity.
        async function computeReferenceForTag(targetTagId: string) {
          const { rows } = await client.query<{
            id: string;
            first_name: string;
            last_name: string;
            phone: string | null;
            whatsapp_opt_in: boolean;
            whatsapp_opt_in_phone: string | null;
            whatsapp_opt_out_at: Date | null;
            whatsapp_suppressed: boolean;
          }>(
            `select c.id, c.first_name, c.last_name, c.phone, c.whatsapp_opt_in, c.whatsapp_opt_in_phone, c.whatsapp_opt_out_at, c.whatsapp_suppressed
             from crm_contact c
             where c.organization_id = $1
               and c.status = 'ACTIVE'
               and exists (select 1 from crm_contact_tag ct where ct.contact_id = c.id and ct.tag_id = $2)
             order by c.created_at asc, c.id asc`,
            [org.id, targetTagId],
          );

          const seen = new Set<string>();
          const eligible: Array<{ contactId: string; firstName: string; lastName: string; normalizedPhone: string }> = [];
          let skippedNoConsent = 0;
          let skippedSuppressedOrOptOut = 0;
          let skippedInvalidPhone = 0;
          let skippedDuplicatePhone = 0;

          for (const row of rows) {
            if (row.whatsapp_suppressed || row.whatsapp_opt_out_at !== null) {
              skippedSuppressedOrOptOut += 1;
              continue;
            }
            const norm = normalizeWhatsAppPhone(row.phone);
            if (!norm && row.phone && row.phone.trim() !== "") {
              skippedInvalidPhone += 1;
              continue;
            }
            if (!norm || !row.whatsapp_opt_in || !row.whatsapp_opt_in_phone || row.whatsapp_opt_in_phone !== norm) {
              skippedNoConsent += 1;
              continue;
            }
            if (seen.has(norm)) {
              skippedDuplicatePhone += 1;
              continue;
            }
            seen.add(norm);
            eligible.push({
              contactId: row.id,
              firstName: row.first_name,
              lastName: row.last_name,
              normalizedPhone: norm,
            });
          }

          return {
            totalInSegment: rows.length,
            eligible,
            skippedNoConsent,
            skippedSuppressedOrOptOut,
            skippedInvalidPhone,
            skippedDuplicatePhone,
          };
        }

        async function sampleMemoryPeak<T>(fn: () => Promise<T>) {
          const baseline = process.memoryUsage();
          let peakHeapBytes = baseline.heapUsed;
          let peakRssBytes = baseline.rss;
          let samples = 1;
          const timer = setInterval(() => {
            const m = process.memoryUsage();
            samples += 1;
            if (m.heapUsed > peakHeapBytes) peakHeapBytes = m.heapUsed;
            if (m.rss > peakRssBytes) peakRssBytes = m.rss;
          }, 5);
          const t0 = performance.now();
          try {
            const result = await fn();
            const after = process.memoryUsage();
            samples += 1;
            if (after.heapUsed > peakHeapBytes) peakHeapBytes = after.heapUsed;
            if (after.rss > peakRssBytes) peakRssBytes = after.rss;
            const elapsedMs = performance.now() - t0;
            const toMB = (bytes: number) => Math.round((bytes / (1024 * 1024)) * 10) / 10;
            return {
              result,
              elapsedMs: Math.round(elapsedMs * 10) / 10,
              samples,
              baselineHeapMB: toMB(baseline.heapUsed),
              peakHeapMB: toMB(peakHeapBytes),
              peakHeapDeltaMB: toMB(peakHeapBytes - baseline.heapUsed),
              baselineRssMB: toMB(baseline.rss),
              peakRssMB: toMB(peakRssBytes),
              peakRssDeltaMB: toMB(peakRssBytes - baseline.rss),
            };
          } finally {
            clearInterval(timer);
          }
        }

        // 1. Large 50k preview: bounded SQL statements + sampled high-water Node heap/RSS delta.
        // Note: synthetic reference arrays are computed AFTER all measured intervals so they are not retained in heap.
        trackedQueries = 0;
        trackingEnabled = true;
        const previewMeasure = await sampleMemoryPeak(() =>
          previewCrmBroadcast(
            "OWNER",
            org.id,
            {
              templateId: approvedId,
              language: "fr",
              parameterMode: "CONTACT_FIRST_NAME",
              segmentFilter: { tagId: tagLarge.id },
            },
            { dailyLimit: 500, now: new Date("2026-07-01T10:00:00Z"), timeZone: "Africa/Tunis" },
          ),
        );
        trackingEnabled = false;
        const previewLarge = previewMeasure.result;
        const previewQueries = trackedQueries;

        assert.equal(previewLarge.kind, "ok");
        assert.equal(previewLarge.sampleRecipients.length, 20);
        assert.ok(previewQueries <= 8, `Expected bounded preview queries (got ${previewQueries})`);

        // 2. Quota-exceeded on 50k segment: rejects cleanly without creating rows or truncating.
        trackedQueries = 0;
        trackingEnabled = true;
        const quotaRejectMeasure = await sampleMemoryPeak(() =>
          createAndQueueCrmBroadcast(
            adminId,
            "OWNER",
            org.id,
            {
              name: "Should Reject Quota 50k",
              templateId: approvedId,
              language: "fr",
              parameterMode: "CONTACT_FIRST_NAME",
              segmentFilter: { tagId: tagLarge.id },
            },
            { dailyLimit: 500, now: new Date("2026-07-01T10:00:00Z"), timeZone: "Africa/Tunis" },
          ),
        );
        trackingEnabled = false;
        const quotaRejectLarge = quotaRejectMeasure.result;
        const quotaRejectQueries = trackedQueries;

        assert.equal(quotaRejectLarge.kind, "daily_limit_exceeded");
        assert.equal(quotaRejectLarge.limit, 500);
        assert.equal(quotaRejectLarge.usedToday, 0);
        assert.equal(quotaRejectLarge.requested, previewLarge.eligibleCount);
        assert.equal(quotaRejectLarge.remaining, 500);
        assert.ok(
          quotaRejectQueries >= 5 && quotaRejectQueries <= 15,
          `Expected bounded quota-check queries (got ${quotaRejectQueries})`,
        );

        const rowsAfterReject = await client.query(
          `select
             (select count(*)::int from crm_broadcast where organization_id = $1) as bc,
             (select count(*)::int from crm_broadcast_recipient where organization_id = $1) as rec,
             (select count(*)::int from whatsapp_message where organization_id = $1) as msg,
             (select count(*)::int from outbox_event where organization_id = $1) as obx`,
          [org.id],
        );
        assert.deepEqual(rowsAfterReject.rows[0], { bc: 0, rec: 0, msg: 0, obx: 0 });

        // 3. Multi-batch enqueue (`tagBatch` -> > 500 eligible contacts) on clean day2 window.
        const day2 = new Date("2026-07-02T10:00:00Z");
        trackedQueries = 0;
        trackingEnabled = true;
        const enqueueMeasure = await sampleMemoryPeak(() =>
          createAndQueueCrmBroadcast(
            adminId,
            "OWNER",
            org.id,
            {
              name: "Multi-batch Scale Campaign",
              templateId: approvedId,
              language: "fr",
              parameterMode: "CONTACT_FIRST_NAME",
              segmentFilter: { tagId: tagBatch.id },
            },
            { dailyLimit: 2000, now: day2, timeZone: "Africa/Tunis" },
          ),
        );
        trackingEnabled = false;
        const batchEnqueue = enqueueMeasure.result;
        const batchQueries = trackedQueries;

        assert.equal(batchEnqueue.kind, "ok");
        assert.ok(
          batchEnqueue.totalTargeted > 500,
          `Expected >500 eligible in batch segment, got ${batchEnqueue.totalTargeted}`,
        );
        // Bounded batch queries (not N+1): for ~976 recipients in 250-row batches + staging table, query count <= 40 (vs >2900 for N+1).
        assert.ok(
          batchQueries >= 15 && batchQueries <= 40,
          `Expected batched SQL without N+1 (got ${batchQueries} queries for ${batchEnqueue.totalTargeted} recipients)`,
        );

        // 4. Already-exhausted quota (remaining = 0) short-circuits BEFORE touching crm_contact at all.
        trackedQueries = 0;
        trackingEnabled = true;
        const zeroQuotaReject = await createAndQueueCrmBroadcast(
          adminId,
          "OWNER",
          org.id,
          {
            name: "Zero Remaining Quota",
            templateId: approvedId,
            language: "fr",
            parameterMode: "CONTACT_FIRST_NAME",
            segmentFilter: { tagId: tagLarge.id },
          },
          { dailyLimit: batchEnqueue.totalTargeted, now: day2, timeZone: "Africa/Tunis" },
        );
        trackingEnabled = false;
        const zeroQuotaQueries = trackedQueries;

        assert.equal(zeroQuotaReject.kind, "daily_limit_exceeded");
        assert.equal(zeroQuotaReject.remaining, 0);
        assert.equal(zeroQuotaReject.usedToday, batchEnqueue.totalTargeted);
        assert.ok(
          zeroQuotaQueries >= 4 && zeroQuotaQueries <= 12,
          `Zero-remaining quota should short-circuit without contact scan (got ${zeroQuotaQueries} queries)`,
        );

        // 5. Compute small reference evaluators AFTER measured operations and verify exact 1:1 parity.
        const refLarge = await computeReferenceForTag(tagLarge.id);
        assert.ok(refLarge.totalInSegment > 35000);
        assert.ok(refLarge.eligible.length > 5000);
        assert.ok(refLarge.skippedDuplicatePhone > 1000);
        assert.ok(refLarge.skippedInvalidPhone > 1000);
        assert.ok(refLarge.skippedNoConsent > 1000);
        assert.ok(refLarge.skippedSuppressedOrOptOut > 1000);

        assert.equal(previewLarge.totalInSegment, refLarge.totalInSegment);
        assert.equal(previewLarge.eligibleCount, refLarge.eligible.length);
        assert.equal(previewLarge.skippedNoConsent, refLarge.skippedNoConsent);
        assert.equal(previewLarge.skippedSuppressedOrOptOut, refLarge.skippedSuppressedOrOptOut);
        assert.equal(previewLarge.skippedInvalidPhone, refLarge.skippedInvalidPhone);
        assert.equal(previewLarge.skippedDuplicatePhone, refLarge.skippedDuplicatePhone);
        assert.equal(quotaRejectLarge.requested, refLarge.eligible.length);
        assert.deepEqual(
          previewLarge.sampleRecipients.map((s) => ({
            contactId: s.contactId,
            firstName: s.firstName,
            lastName: s.lastName,
            phone: s.phone,
          })),
          refLarge.eligible.slice(0, 20).map((r) => ({
            contactId: r.contactId,
            firstName: r.firstName,
            lastName: r.lastName,
            phone: `+${r.normalizedPhone}`,
          })),
        );

        const refBatch = await computeReferenceForTag(tagBatch.id);
        assert.equal(batchEnqueue.totalTargeted, refBatch.eligible.length);

        const persistedRecs = await client.query<{
          contact_id: string;
          normalized_phone: string;
          body_parameters: string[];
        }>(
          `select r.contact_id, r.normalized_phone, m.body_parameters
           from crm_broadcast_recipient r
           join whatsapp_message m on m.id = r.whatsapp_message_id
           where r.broadcast_id = $1`,
          [batchEnqueue.id],
        );
        assert.equal(persistedRecs.rowCount, refBatch.eligible.length);

        const persistedMap = new Map(persistedRecs.rows.map((r) => [r.contact_id, r]));
        for (const exp of refBatch.eligible) {
          const got = persistedMap.get(exp.contactId);
          assert.ok(got, `Missing recipient ${exp.contactId}`);
          assert.equal(got.normalized_phone, exp.normalizedPhone);
          assert.deepEqual(
            got.body_parameters,
            resolveContactTemplateParameters("CONTACT_FIRST_NAME", 1, exp),
          );
        }

        console.info(
          JSON.stringify({
            event: "phase12.scalability_measurement",
            totalOrgContacts: 50000,
            tagLargeSegment: refLarge.totalInSegment,
            tagLargeEligible: refLarge.eligible.length,
            batchEnqueued: refBatch.eligible.length,
            previewQueries,
            quotaRejectQueries,
            batchQueries,
            zeroQuotaQueries,
            previewMs: previewMeasure.elapsedMs,
            previewSamples: previewMeasure.samples,
            previewBaselineHeapMB: previewMeasure.baselineHeapMB,
            previewPeakHeapMB: previewMeasure.peakHeapMB,
            previewPeakHeapDeltaMB: previewMeasure.peakHeapDeltaMB,
            previewBaselineRssMB: previewMeasure.baselineRssMB,
            previewPeakRssMB: previewMeasure.peakRssMB,
            previewPeakRssDeltaMB: previewMeasure.peakRssDeltaMB,
            quotaRejectMs: quotaRejectMeasure.elapsedMs,
            quotaRejectPeakHeapDeltaMB: quotaRejectMeasure.peakHeapDeltaMB,
            quotaRejectPeakRssDeltaMB: quotaRejectMeasure.peakRssDeltaMB,
            enqueueMs: enqueueMeasure.elapsedMs,
            enqueueSamples: enqueueMeasure.samples,
            enqueueBaselineHeapMB: enqueueMeasure.baselineHeapMB,
            enqueuePeakHeapMB: enqueueMeasure.peakHeapMB,
            enqueuePeakHeapDeltaMB: enqueueMeasure.peakHeapDeltaMB,
            enqueueBaselineRssMB: enqueueMeasure.baselineRssMB,
            enqueuePeakRssMB: enqueueMeasure.peakRssMB,
            enqueuePeakRssDeltaMB: enqueueMeasure.peakRssDeltaMB,
          }),
        );
      } finally {
        trackingEnabled = false;
        (PgClient.prototype as unknown as { query: (...args: unknown[]) => unknown }).query = originalProtoQuery;
        await cleanupOrgsAndUsers(client, [org.id, otherOrg.id], [adminId]);
      }
    });
  },
);

test(
  "Broadcast snapshot consistency: post-snapshot contact mutations cannot skew counters, queue rows, quota, or requestId idempotency",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const adminId = await seedUser(client, "ADMIN");
      const org = await seedOrg(adminId, "Phase 12 Snapshot Org");
      const { approvedId } = await seedWhatsAppAndTemplates(client, org.id);

      const cKeepId = crypto.randomUUID();
      const cFormatId = crypto.randomUUID();
      const cPhoneChangedId = crypto.randomUUID();
      const cRevokedId = crypto.randomUUID();
      const cLateId = crypto.randomUUID();

      await client.query(
        `insert into crm_contact (
           id, organization_id, first_name, last_name, phone, status,
           whatsapp_opt_in, whatsapp_opt_in_phone, whatsapp_suppressed, created_by_user_id, created_at, updated_at
         )
         values
           ($1, $6, 'KeepName', 'One', '+216 25 200 001', 'ACTIVE', true, '21625200001', false, $7, now() - interval '5 minutes', now()),
           ($2, $6, 'FormatName', 'Two', '+216 25 200 004', 'ACTIVE', true, '21625200004', false, $7, now() - interval '4 minutes', now()),
           ($3, $6, 'ChangedPhone', 'Three', '+216 25 200 005', 'ACTIVE', true, '21625200005', false, $7, now() - interval '3 minutes', now()),
           ($4, $6, 'RevokeName', 'Four', '+216 25 200 002', 'ACTIVE', true, '21625200002', false, $7, now() - interval '2 minutes', now()),
           ($5, $6, 'LateName', 'Five', '+216 25 200 003', 'ACTIVE', false, null, false, $7, now() - interval '1 minute', now())`,
        [cKeepId, cFormatId, cPhoneChangedId, cRevokedId, cLateId, org.id, adminId],
      );

      const suffix = crypto.randomUUID().replaceAll("-", "");
      const fnName = `p12_mutate_snapshot_${suffix}`;
      const trgName = `p12_trg_snapshot_${suffix}`;
      const originalFetch = globalThis.fetch;
      const providerCalls: string[] = [];

      try {
        // Trigger fires AFTER crm_broadcast INSERT (after summary/staging, BEFORE cursor declaration/consumption).
        await client.query(`
          create function ${fnName}() returns trigger as $$
          begin
            -- Unchanged valid phone, blanked name post-snapshot: snapshot params/target survive.
            update crm_contact
            set first_name = '   ', updated_at = now()
            where id = '${cKeepId}';

            -- Formatting-only change: still matches canonical normalized phone & sends cleanly.
            update crm_contact
            set phone = '25 200 004', updated_at = now()
            where id = '${cFormatId}';

            -- Normalized phone changed after snapshot: must be terminally skipped without sending.
            update crm_contact
            set phone = '+216 25 200 099', updated_at = now()
            where id = '${cPhoneChangedId}';

            -- Consent revoked after snapshot: must be terminally skipped without sending.
            update crm_contact
            set whatsapp_opt_in = false, whatsapp_suppressed = true, updated_at = now()
            where id = '${cRevokedId}';

            -- Late opt-in after snapshot: must NOT leak into already snapshotted campaign.
            update crm_contact
            set whatsapp_opt_in = true, whatsapp_opt_in_phone = '21625200003', whatsapp_suppressed = false, updated_at = now()
            where id = '${cLateId}';

            return new;
          end;
          $$ language plpgsql;
        `);
        await client.query(`
          create trigger ${trgName}
          after insert on crm_broadcast
          for each row
          when (new.organization_id = '${org.id}')
          execute function ${fnName}();
        `);

        const { createAndQueueCrmBroadcast, previewCrmBroadcast } = await import(
          "../../src/server/services/crm-broadcasts"
        );
        const { listCrmBroadcasts } = await import("../../src/server/queries/crm-advanced");
        const now = new Date("2026-08-01T10:00:00Z");

        const [resA, resB] = await Promise.all([
          createAndQueueCrmBroadcast(
            adminId,
            "OWNER",
            org.id,
            {
              name: "Snapshot Race Campaign",
              templateId: approvedId,
              language: "fr",
              parameterMode: "CONTACT_FIRST_NAME",
              requestId: "snap-race-req-1",
              segmentFilter: {},
            },
            { dailyLimit: 4, now, timeZone: "Africa/Tunis" },
          ),
          createAndQueueCrmBroadcast(
            adminId,
            "OWNER",
            org.id,
            {
              name: "Snapshot Race Campaign",
              templateId: approvedId,
              language: "fr",
              parameterMode: "CONTACT_FIRST_NAME",
              requestId: "snap-race-req-1",
              segmentFilter: {},
            },
            { dailyLimit: 4, now, timeZone: "Africa/Tunis" },
          ),
        ]);

        assert.equal(resA.kind, "ok");
        assert.equal(resB.kind, "ok");
        assert.equal(resA.id, resB.id);
        assert.deepEqual([resA.created, resB.created].sort(), [false, true]);
        assert.equal(resA.totalTargeted, 4);

        const bcRows = await client.query<{ id: string; total_targeted: number }>(
          "select id, total_targeted from crm_broadcast where organization_id = $1",
          [org.id],
        );
        assert.equal(bcRows.rowCount, 1);
        assert.equal(bcRows.rows[0]?.total_targeted, 4);

        const recRows = await client.query<{ contact_id: string; normalized_phone: string }>(
          "select contact_id, normalized_phone from crm_broadcast_recipient where broadcast_id = $1 order by created_at asc",
          [resA.id],
        );
        assert.equal(recRows.rowCount, 4);
        assert.deepEqual(
          recRows.rows.map((r) => r.contact_id).sort(),
          [cKeepId, cFormatId, cPhoneChangedId, cRevokedId].sort(),
        );

        const msgRows = await client.query<{
          contact_id: string;
          to_phone: string;
          body_parameters: string[];
          status: string;
        }>(
          "select contact_id, to_phone, body_parameters, status from whatsapp_message where organization_id = $1",
          [org.id],
        );
        assert.equal(msgRows.rowCount, 4);
        const keepMsg = msgRows.rows.find((m) => m.contact_id === cKeepId);
        assert.ok(keepMsg);
        assert.equal(keepMsg.to_phone, "21625200001");
        assert.deepEqual(keepMsg.body_parameters, ["KeepName"]);

        const outboxRows = await client.query<{ count: number }>(
          "select count(*)::int as count from outbox_event where organization_id = $1 and event_type = 'WHATSAPP_TEMPLATE_SEND'",
          [org.id],
        );
        assert.equal(outboxRows.rows[0]?.count, 4);

        // Quota must match the persisted committed count (4/4 used, 0 remaining).
        const listedAfter = await listCrmBroadcasts(org.id, 30, now);
        assert.equal(listedAfter.quota.usedToday, 4);

        const previewAfterBlank = await previewCrmBroadcast(
          "OWNER",
          org.id,
          {
            templateId: approvedId,
            language: "fr",
            parameterMode: "CONTACT_FIRST_NAME",
            segmentFilter: {},
          },
          { dailyLimit: 4, now, timeZone: "Africa/Tunis" },
        );
        assert.equal(previewAfterBlank.kind, "invalid_parameters");

        await client.query("update crm_contact set first_name = 'KeepName' where id = $1", [cKeepId]);

        const previewAfter = await previewCrmBroadcast(
          "OWNER",
          org.id,
          {
            templateId: approvedId,
            language: "fr",
            parameterMode: "CONTACT_FIRST_NAME",
            segmentFilter: {},
          },
          { dailyLimit: 4, now, timeZone: "Africa/Tunis" },
        );
        assert.equal(previewAfter.kind, "ok");
        assert.equal(previewAfter.usedToday, 4);
        assert.equal(previewAfter.remainingToday, 0);

        globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
          const payload = typeof init?.body === "string" ? init.body : "";
          providerCalls.push(payload);
          return providerSendOk(`wamid.snap.${providerCalls.length}`);
        }) as typeof fetch;

        await drainOutboxForOrg(org.id);

        // Only unchanged (cKeep) and formatting-only (cFormat) send; changed phone, revoked, and late do NOT send.
        assert.equal(providerCalls.length, 2);
        const joinedCalls = providerCalls.join("\n");
        assert.ok(joinedCalls.includes("21625200001"));
        assert.ok(joinedCalls.includes("21625200004"));
        assert.ok(!joinedCalls.includes("21625200005"));
        assert.ok(!joinedCalls.includes("21625200099"));
        assert.ok(!joinedCalls.includes("21625200002"));
        assert.ok(!joinedCalls.includes("21625200003"));

        const finalRecs = await client.query<{
          contact_id: string;
          status: string;
          skip_or_error_code: string | null;
        }>(
          "select contact_id, status, skip_or_error_code from crm_broadcast_recipient where broadcast_id = $1",
          [resA.id],
        );
        const recMap = new Map(finalRecs.rows.map((r) => [r.contact_id, r]));
        assert.equal(recMap.get(cKeepId)?.status, "SENT");
        assert.equal(recMap.get(cFormatId)?.status, "SENT");
        assert.equal(recMap.get(cPhoneChangedId)?.status, "SKIPPED");
        assert.equal(recMap.get(cPhoneChangedId)?.skip_or_error_code, "DESTINATION_PHONE_CHANGED");
        assert.equal(recMap.get(cRevokedId)?.status, "SKIPPED");
        assert.equal(recMap.get(cRevokedId)?.skip_or_error_code, "CONSENT_REVOKED");

        const finalMsgs = await client.query<{
          contact_id: string;
          status: string;
          provider_error_code: string | null;
        }>(
          "select contact_id, status, provider_error_code from whatsapp_message where organization_id = $1",
          [org.id],
        );
        const msgMap = new Map(finalMsgs.rows.map((r) => [r.contact_id, r]));
        assert.equal(msgMap.get(cKeepId)?.status, "SENT");
        assert.equal(msgMap.get(cFormatId)?.status, "SENT");
        assert.equal(msgMap.get(cPhoneChangedId)?.status, "FAILED");
        assert.equal(msgMap.get(cPhoneChangedId)?.provider_error_code, "DESTINATION_PHONE_CHANGED");
        assert.equal(msgMap.get(cRevokedId)?.status, "FAILED");
        assert.equal(msgMap.get(cRevokedId)?.provider_error_code, "CONSENT_REVOKED");
      } finally {
        globalThis.fetch = originalFetch;
        await client.query(`drop trigger if exists ${trgName} on crm_broadcast`);
        await client.query(`drop function if exists ${fnName}()`);
        await cleanupOrgsAndUsers(client, [org.id], [adminId]);
      }
    });
  },
);

test(
  "Recipient-phone consent binding: legacy unbound rows fail closed, phone change invalidates without false opt-out, and queued broadcast + automation sends never retarget",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const { createCrmContact, updateCrmContact } = await import("../../src/server/services/crm");
      const { createCrmAutomationRule, enqueueMatchingCrmAutomations, updateCrmAutomationRule } = await import(
        "../../src/server/services/crm-automations"
      );
      const { createAndQueueCrmBroadcast, previewCrmBroadcast } = await import(
        "../../src/server/services/crm-broadcasts"
      );

      const adminId = await seedUser(client, "ADMIN");
      const org = await seedOrg(adminId, "Phone Binding Safety Org");
      const { approvedId } = await seedWhatsAppAndTemplates(client, org.id);
      const originalFetch = globalThis.fetch;
      const providerCalls: string[] = [];

      try {
        // 1. Pre-0074 legacy/unbound row (whatsapp_opt_in = true, whatsapp_opt_in_phone = null) fails closed safely.
        const legacyId = crypto.randomUUID();
        await client.query(
          `insert into crm_contact (
             id, organization_id, first_name, last_name, phone, status,
             whatsapp_opt_in, whatsapp_opt_in_phone, whatsapp_suppressed, created_by_user_id, created_at, updated_at
           )
           values ($1, $2, 'Legacy', 'Unbound', '+216 25 300 001', 'ACTIVE', true, null, false, $3, now(), now())`,
          [legacyId, org.id, adminId],
        );

        const legacyPreview = await previewCrmBroadcast("OWNER", org.id, {
          templateId: approvedId,
          language: "fr",
          parameterMode: "CONTACT_FIRST_NAME",
          segmentFilter: {},
        });
        assert.equal(legacyPreview.kind, "ok");
        assert.equal(legacyPreview.eligibleCount, 0);
        assert.equal(legacyPreview.skippedNoConsent, 1);

        // Confirm fresh consent binds normalized phone and unlocks eligibility.
        await updateCrmContact(adminId, org.id, legacyId, { whatsappOptIn: true });
        const boundRow = await client.query<{
          whatsapp_opt_in: boolean;
          whatsapp_opt_in_phone: string | null;
          whatsapp_opt_out_at: Date | null;
        }>("select whatsapp_opt_in, whatsapp_opt_in_phone, whatsapp_opt_out_at from crm_contact where id = $1", [legacyId]);
        assert.equal(boundRow.rows[0]?.whatsapp_opt_in, true);
        assert.equal(boundRow.rows[0]?.whatsapp_opt_in_phone, "21625300001");
        assert.equal(boundRow.rows[0]?.whatsapp_opt_out_at, null);

        // 2. Formatting-only update preserves consent and binding.
        await updateCrmContact(adminId, org.id, legacyId, { phone: "25 300 001" });
        const afterFormat = await client.query<{
          whatsapp_opt_in: boolean;
          whatsapp_opt_in_phone: string | null;
          whatsapp_opt_out_at: Date | null;
        }>("select whatsapp_opt_in, whatsapp_opt_in_phone, whatsapp_opt_out_at from crm_contact where id = $1", [legacyId]);
        assert.equal(afterFormat.rows[0]?.whatsapp_opt_in, true);
        assert.equal(afterFormat.rows[0]?.whatsapp_opt_in_phone, "21625300001");
        assert.equal(afterFormat.rows[0]?.whatsapp_opt_out_at, null);

        // 3. Normalized phone edit by admin invalidates consent WITHOUT setting whatsapp_opt_out_at.
        await updateCrmContact(adminId, org.id, legacyId, { phone: "+216 25 300 099" });
        const afterPhoneChange = await client.query<{
          whatsapp_opt_in: boolean;
          whatsapp_opt_in_phone: string | null;
          whatsapp_opt_out_at: Date | null;
        }>("select whatsapp_opt_in, whatsapp_opt_in_phone, whatsapp_opt_out_at from crm_contact where id = $1", [legacyId]);
        assert.equal(afterPhoneChange.rows[0]?.whatsapp_opt_in, false);
        assert.equal(afterPhoneChange.rows[0]?.whatsapp_opt_in_phone, null);
        assert.equal(afterPhoneChange.rows[0]?.whatsapp_opt_out_at, null);

        // Archive legacy contact before next scenario so only contact B is targeted.
        await client.query("update crm_contact set status = 'ARCHIVED' where id = $1", [legacyId]);

        // 4. Shared handler for BOTH Broadcast + Automation: queue on phone A, rebind + fresh consent on phone B BEFORE drain.
        const cB = await createCrmContact(adminId, org.id, {
          firstName: "Nadia",
          lastName: "PhoneSwap",
          phone: "+216 25 300 003",
          whatsappOptIn: true,
        });
        assert.equal(cB.kind, "ok");

        const ruleRes = await createCrmAutomationRule(adminId, "OWNER", org.id, {
          name: "Appointment WhatsApp Rule",
          triggerEventType: "APPOINTMENT_CREATED",
          actionType: "SEND_WHATSAPP_TEMPLATE",
          templateId: approvedId,
          templateLanguage: "fr",
          parameterMode: "CONTACT_FIRST_NAME",
        });
        assert.equal(ruleRes.kind, "ok");
        await updateCrmAutomationRule(adminId, "OWNER", org.id, ruleRes.id, { status: "ACTIVE" });

        // Enqueue broadcast #1 + automation run #1 (both targeting 21625300003).
        const bc1 = await createAndQueueCrmBroadcast(
          adminId,
          "OWNER",
          org.id,
          {
            name: "Broadcast Before Phone Edit",
            templateId: approvedId,
            language: "fr",
            parameterMode: "CONTACT_FIRST_NAME",
            segmentFilter: {},
          },
          { dailyLimit: 10, now: new Date("2026-08-05T10:00:00Z"), timeZone: "Africa/Tunis" },
        );
        assert.equal(bc1.kind, "ok");
        assert.equal(bc1.totalTargeted, 1);

        const { db } = await import("../../src/server/db");
        const runs1 = await enqueueMatchingCrmAutomations(db, {
          organizationId: org.id,
          triggerEventType: "APPOINTMENT_CREATED",
          contactId: cB.id,
          sourceEventKey: "appt-phone-swap-1",
        });
        assert.equal(runs1.length, 1);

        // Run CRM_AUTOMATION_EXECUTE only (creates QUEUED whatsapp_message + WHATSAPP_TEMPLATE_SEND to 21625300003) BEFORE changing phone.
        const autoJobRow = await client.query<{ id: string }>(
          "select id from outbox_event where organization_id = $1 and event_type = 'CRM_AUTOMATION_EXECUTE'",
          [org.id],
        );
        assert.equal(autoJobRow.rowCount, 1);
        const { executeCrmAutomationRun } = await import("../../src/server/services/crm-automations");
        await executeCrmAutomationRun(org.id, runs1[0]!);
        await client.query(
          "update outbox_event set status = 'SUCCEEDED', processed_at = now() where id = $1",
          [autoJobRow.rows[0]!.id],
        );

        // Now change phone to +216 25 300 088 AND grant fresh consent BEFORE WHATSAPP_TEMPLATE_SEND runs.
        await updateCrmContact(adminId, org.id, cB.id, {
          phone: "+216 25 300 088",
          whatsappOptIn: true,
        });

        globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
          const payload = typeof init?.body === "string" ? init.body : "";
          providerCalls.push(payload);
          return providerSendOk(`wamid.bind.${providerCalls.length}`);
        }) as typeof fetch;

        await drainOutboxForOrg(org.id);

        // Neither broadcast #1 nor automation #1 may call Meta (no stale send, no retargeting to new number).
        assert.equal(providerCalls.length, 0);

        const [oldMsgs, oldBcRec, oldAutoRun, oldObx] = await Promise.all([
          client.query<{
            status: string;
            provider_error_code: string | null;
            provider_error_message: string | null;
            body_parameters: string[] | null;
          }>(
            "select status, provider_error_code, provider_error_message, body_parameters from whatsapp_message where organization_id = $1",
            [org.id],
          ),
          client.query<{ status: string; skip_or_error_code: string | null; skip_or_error_message: string | null }>(
            "select status, skip_or_error_code, skip_or_error_message from crm_broadcast_recipient where broadcast_id = $1",
            [bc1.id],
          ),
          client.query<{ status: string; skip_reason: string | null; last_error_code: string | null; last_error_message: string | null }>(
            "select status, skip_reason, last_error_code, last_error_message from crm_automation_run where id = $1",
            [runs1[0]!],
          ),
          client.query<{ status: string; last_error_code: string | null; last_error_message: string | null }>(
            "select status, last_error_code, last_error_message from outbox_event where organization_id = $1 and event_type = 'WHATSAPP_TEMPLATE_SEND'",
            [org.id],
          ),
        ]);

        assert.equal(oldMsgs.rowCount, 2);
        for (const m of oldMsgs.rows) {
          assert.equal(m.status, "FAILED");
          assert.equal(m.provider_error_code, "DESTINATION_PHONE_CHANGED");
          assert.equal(m.body_parameters, null);
          assert.ok(!m.provider_error_message?.includes("21625300003"));
          assert.ok(!m.provider_error_message?.includes("21625300088"));
        }
        assert.equal(oldBcRec.rows[0]?.status, "SKIPPED");
        assert.equal(oldBcRec.rows[0]?.skip_or_error_code, "DESTINATION_PHONE_CHANGED");
        assert.ok(!oldBcRec.rows[0]?.skip_or_error_message?.includes("21625300003"));
        assert.equal(oldAutoRun.rows[0]?.status, "SKIPPED");
        assert.equal(oldAutoRun.rows[0]?.skip_reason, "DESTINATION_PHONE_CHANGED");
        assert.equal(oldAutoRun.rows[0]?.last_error_code, "DESTINATION_PHONE_CHANGED");
        assert.ok(!oldAutoRun.rows[0]?.last_error_message?.includes("21625300088"));
        assert.equal(oldObx.rowCount, 2);
        for (const o of oldObx.rows) {
          assert.equal(o.status, "FAILED");
          assert.equal(o.last_error_code, "DESTINATION_PHONE_CHANGED");
          assert.ok(!o.last_error_message?.includes("21625300003"));
        }

        // Verify zero phone numbers leaked in audit_logs for org / actor.
        const auditRows = await client.query<{ metadata: unknown }>(
          "select metadata from audit_logs where actor_user_id = $1 or (metadata->>'organizationId') = $2",
          [adminId, org.id],
        );
        const serializedAudits = JSON.stringify(auditRows.rows);
        assert.ok(!serializedAudits.includes("21625300003"));
        assert.ok(!serializedAudits.includes("21625300088"));
        assert.ok(!serializedAudits.includes("21625300099"));

        // 5. Fresh consent permits NEW broadcast #2 and NEW automation #2 on +216 25 300 088 without reviving old messages.
        const bc2 = await createAndQueueCrmBroadcast(
          adminId,
          "OWNER",
          org.id,
          {
            name: "Broadcast After Fresh Consent",
            templateId: approvedId,
            language: "fr",
            parameterMode: "CONTACT_FIRST_NAME",
            segmentFilter: {},
          },
          { dailyLimit: 10, now: new Date("2026-08-05T10:00:00Z"), timeZone: "Africa/Tunis" },
        );
        assert.equal(bc2.kind, "ok");

        const runs2 = await enqueueMatchingCrmAutomations(db, {
          organizationId: org.id,
          triggerEventType: "APPOINTMENT_CREATED",
          contactId: cB.id,
          sourceEventKey: "appt-phone-swap-2",
        });
        assert.equal(runs2.length, 1);

        await drainOutboxForOrg(org.id);

        assert.equal(providerCalls.length, 2);
        assert.ok(providerCalls.every((p) => p.includes("21625300088")));

        // Verify old skipped rows remained terminally SKIPPED/FAILED.
        const [bc1RecAfter, run1After] = await Promise.all([
          client.query<{ status: string }>("select status from crm_broadcast_recipient where broadcast_id = $1", [bc1.id]),
          client.query<{ status: string }>("select status from crm_automation_run where id = $1", [runs1[0]!]),
        ]);
        assert.equal(bc1RecAfter.rows[0]?.status, "SKIPPED");
        assert.equal(run1After.rows[0]?.status, "SKIPPED");

        // 6. Broadcast recipient normalizedPhone mismatch & CONTACT_MISSING dispatch guards.
        const bc3 = await createAndQueueCrmBroadcast(
          adminId,
          "OWNER",
          org.id,
          {
            name: "Recipient Phone Mismatch Guard",
            templateId: approvedId,
            language: "fr",
            parameterMode: "CONTACT_FIRST_NAME",
            segmentFilter: {},
          },
          { dailyLimit: 10, now: new Date("2026-08-05T10:00:00Z"), timeZone: "Africa/Tunis" },
        );
        assert.equal(bc3.kind, "ok");
        await client.query(
          "update crm_broadcast_recipient set normalized_phone = '21699999999' where broadcast_id = $1",
          [bc3.id],
        );

        const runs3 = await enqueueMatchingCrmAutomations(db, {
          organizationId: org.id,
          triggerEventType: "APPOINTMENT_CREATED",
          contactId: cB.id,
          sourceEventKey: "appt-phone-swap-3",
        });
        assert.equal(runs3.length, 1);
        await executeCrmAutomationRun(org.id, runs3[0]!);
        await client.query(
          `update outbox_event set status = 'SUCCEEDED', processed_at = now()
           where organization_id = $1 and event_type = 'CRM_AUTOMATION_EXECUTE' and aggregate_id = $2`,
          [org.id, runs3[0]!],
        );
        await client.query(
          "update whatsapp_message set contact_id = null where local_request_id = $1",
          [`crm-auto:${runs3[0]!}`],
        );

        const callsBeforeGuardCheck = providerCalls.length;
        await drainOutboxForOrg(org.id);
        assert.equal(providerCalls.length, callsBeforeGuardCheck);

        const [bc3Rec, run3After] = await Promise.all([
          client.query<{ status: string; skip_or_error_code: string | null }>(
            "select status, skip_or_error_code from crm_broadcast_recipient where broadcast_id = $1",
            [bc3.id],
          ),
          client.query<{ status: string; skip_reason: string | null }>(
            "select status, skip_reason from crm_automation_run where id = $1",
            [runs3[0]!],
          ),
        ]);
        assert.equal(bc3Rec.rows[0]?.status, "SKIPPED");
        assert.equal(bc3Rec.rows[0]?.skip_or_error_code, "DESTINATION_PHONE_CHANGED");
        assert.equal(run3After.rows[0]?.status, "SKIPPED");
        assert.equal(run3After.rows[0]?.skip_reason, "CONTACT_MISSING");
      } finally {
        globalThis.fetch = originalFetch;
        await cleanupOrgsAndUsers(client, [org.id], [adminId]);
      }
    });
  },
);

test(
  "Migration 0074 populated rollback clears unbound and mismatched consent under pre-0074 eligibility rules without recording false user opt-outs, and reapplies cleanly",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const fs = await import("node:fs");
      const path = await import("node:path");
      const upSql = fs.readFileSync(
        path.join(process.cwd(), "drizzle/0074_whatsapp_consent_phone_binding.sql"),
        "utf8",
      );
      const downSql = fs.readFileSync(
        path.join(process.cwd(), "drizzle/rollbacks/0074_whatsapp_consent_phone_binding.down.sql"),
        "utf8",
      );

      const suffix = crypto.randomUUID().replaceAll("-", "");
      const schemaName = `p12_m0074_drill_${suffix}`;

      try {
        await client.query(`create schema ${schemaName}`);
        await client.query(`set search_path to ${schemaName}`);

        // Minimal pre-0074 crm_contact schema matching 0006 + 0073 columns and index.
        await client.query(`
          create table crm_contact (
            id text primary key not null,
            organization_id text not null,
            first_name text not null,
            last_name text not null,
            phone text,
            status text not null default 'ACTIVE',
            whatsapp_opt_in boolean not null default false,
            whatsapp_opt_in_at timestamp with time zone,
            whatsapp_opt_out_at timestamp with time zone,
            whatsapp_suppressed boolean not null default false,
            created_by_user_id text not null,
            created_at timestamp with time zone not null default now(),
            updated_at timestamp with time zone not null default now()
          )
        `);
        await client.query(`
          create index crm_contact_org_wa_eligible_idx
            on crm_contact (organization_id, status, whatsapp_opt_in, whatsapp_suppressed)
            where status = 'ACTIVE' and whatsapp_opt_in = true and whatsapp_suppressed = false and whatsapp_opt_out_at is null
        `);

        // Apply 0074 forward migration verbatim.
        await client.query(upSql);

        const orgId = crypto.randomUUID();
        const legacyUnboundId = crypto.randomUUID();
        const mismatchedId = crypto.randomUUID();
        const boundInvalidPhoneId = crypto.randomUUID();
        const validBoundId = crypto.randomUUID();
        const optedOutId = crypto.randomUUID();
        const optOutAtExpected = new Date("2026-12-12T10:00:00.000Z");

        // Populate with:
        // 1. legacy unbound row (opt_in=true, opt_in_phone=null)
        // 2. post-0074 phone-mismatched row (phone edited manually in SQL)
        // 3. bound active row whose current non-empty phone is invalid and normalizes to NULL
        // 4. valid post-0074 bound row (formatting diff '25 400 002' <-> '21625400002')
        // 5. explicit user opt-out row (opt_out_at set)
        await client.query(
          `insert into crm_contact (
             id, organization_id, first_name, last_name, phone, status,
             whatsapp_opt_in, whatsapp_opt_in_phone, whatsapp_opt_in_at, whatsapp_opt_out_at, whatsapp_suppressed, created_by_user_id
           )
           values
             ($1, $6, 'Legacy', 'Unbound', '+216 25 400 001', 'ACTIVE', true, null, now() - interval '30 days', null, false, 'u1'),
             ($2, $6, 'Mismatch', 'Edited', '+216 25 400 099', 'ACTIVE', true, '21625400001', now() - interval '10 days', null, false, 'u1'),
             ($3, $6, 'Bound', 'InvalidPhone', 'invalid-phone-123', 'ACTIVE', true, '21625400004', now() - interval '7 days', null, false, 'u1'),
             ($4, $6, 'Valid', 'Bound', '25 400 002', 'ACTIVE', true, '21625400002', now() - interval '5 days', null, false, 'u1'),
             ($5, $6, 'User', 'OptOut', '+216 25 400 003', 'ACTIVE', false, null, null, $7, false, 'u1')`,
          [legacyUnboundId, mismatchedId, boundInvalidPhoneId, validBoundId, optedOutId, orgId, optOutAtExpected],
        );

        // Execute 0074 rollback SQL verbatim.
        await client.query(downSql);

        const colAfterDown = await client.query<{ cnt: number }>(
          `select count(*)::int as cnt from information_schema.columns
           where table_schema = $1 and table_name = 'crm_contact' and column_name = 'whatsapp_opt_in_phone'`,
          [schemaName],
        );
        assert.equal(colAfterDown.rows[0]?.cnt, 0);

        // Verify OLD application's pre-0074 consent rule (ignores whatsapp_opt_in_phone)
        // for EVERY formerly opted-in row AND verify no false explicit opt-outs were recorded.
        const selectOldAppEligibility = `
          select
            id,
            phone,
            whatsapp_opt_in,
            whatsapp_opt_in_at,
            whatsapp_opt_out_at,
            (status = 'ACTIVE' and whatsapp_opt_in = true and whatsapp_suppressed = false and whatsapp_opt_out_at is null) as old_app_send_eligible
          from crm_contact`;

        const afterDownRows = await client.query<{
          id: string;
          phone: string | null;
          whatsapp_opt_in: boolean;
          whatsapp_opt_in_at: Date | null;
          whatsapp_opt_out_at: Date | null;
          old_app_send_eligible: boolean;
        }>(selectOldAppEligibility);
        const downMap = new Map(afterDownRows.rows.map((r) => [r.id, r]));

        for (const clearedId of [legacyUnboundId, mismatchedId, boundInvalidPhoneId, validBoundId]) {
          assert.equal(downMap.get(clearedId)?.whatsapp_opt_in, false);
          assert.equal(downMap.get(clearedId)?.whatsapp_opt_in_at, null);
          assert.equal(downMap.get(clearedId)?.whatsapp_opt_out_at, null);
          assert.equal(downMap.get(clearedId)?.old_app_send_eligible, false);
        }

        assert.equal(downMap.get(optedOutId)?.whatsapp_opt_in, false);
        assert.equal(downMap.get(optedOutId)?.whatsapp_opt_out_at?.toISOString(), optOutAtExpected.toISOString());
        assert.equal(downMap.get(optedOutId)?.old_app_send_eligible, false);

        // Simulate legacy pre-0074 code editing contact phones after rollback:
        // must NEVER make any formerly consented contact eligible again.
        await client.query(
          `update crm_contact set phone = '+216 25 400 088', updated_at = now() where id = $1`,
          [validBoundId],
        );
        await client.query(
          `update crm_contact set phone = '+216 25 400 004', updated_at = now() where id = $1`,
          [boundInvalidPhoneId],
        );

        const afterLegacyEdit = await client.query<{
          id: string;
          whatsapp_opt_in: boolean;
          whatsapp_opt_out_at: Date | null;
          old_app_send_eligible: boolean;
        }>(selectOldAppEligibility);
        for (const row of afterLegacyEdit.rows) {
          assert.equal(row.whatsapp_opt_in, false);
          assert.equal(row.old_app_send_eligible, false);
          if (row.id !== optedOutId) {
            assert.equal(row.whatsapp_opt_out_at, null);
          } else {
            assert.equal(row.whatsapp_opt_out_at?.toISOString(), optOutAtExpected.toISOString());
          }
        }

        // Reapply 0074 forward migration cleanly on populated schema.
        await client.query(upSql);

        const colAfterReapply = await client.query<{ cnt: number }>(
          `select count(*)::int as cnt from information_schema.columns
           where table_schema = $1 and table_name = 'crm_contact' and column_name = 'whatsapp_opt_in_phone'`,
          [schemaName],
        );
        assert.equal(colAfterReapply.rows[0]?.cnt, 1);

        // Reapplying 0074 must NOT restore cleared consent; opt-out remains preserved.
        const reapplyCheck = await client.query<{
          id: string;
          whatsapp_opt_in: boolean;
          whatsapp_opt_in_phone: string | null;
          whatsapp_opt_in_at: Date | null;
          whatsapp_opt_out_at: Date | null;
          post_0074_eligible: boolean;
        }>(
          `select
             id,
             whatsapp_opt_in,
             whatsapp_opt_in_phone,
             whatsapp_opt_in_at,
             whatsapp_opt_out_at,
             (status = 'ACTIVE' and whatsapp_opt_in = true and whatsapp_suppressed = false and whatsapp_opt_out_at is null and whatsapp_opt_in_phone is not null) as post_0074_eligible
           from crm_contact`,
        );
        for (const row of reapplyCheck.rows) {
          assert.equal(row.whatsapp_opt_in, false);
          assert.equal(row.whatsapp_opt_in_phone, null);
          assert.equal(row.whatsapp_opt_in_at, null);
          assert.equal(row.post_0074_eligible, false);
          if (row.id === optedOutId) {
            assert.equal(row.whatsapp_opt_out_at?.toISOString(), optOutAtExpected.toISOString());
          } else {
            assert.equal(row.whatsapp_opt_out_at, null);
          }
        }

        // Only a new explicit phone-bound confirmation re-enables consent for the confirmed contact.
        await client.query(
          `update crm_contact
           set whatsapp_opt_in = true, whatsapp_opt_in_phone = '21625400088', whatsapp_opt_in_at = now()
           where id = $1`,
          [validBoundId],
        );
        const afterConfirm = await client.query<{ id: string; eligible: boolean }>(
          `select
             id,
             (status = 'ACTIVE' and whatsapp_opt_in = true and whatsapp_suppressed = false and whatsapp_opt_out_at is null and whatsapp_opt_in_phone = '21625400088') as eligible
           from crm_contact`,
        );
        const confirmMap = new Map(afterConfirm.rows.map((r) => [r.id, r.eligible]));
        assert.equal(confirmMap.get(validBoundId), true);
        assert.equal(confirmMap.get(legacyUnboundId), false);
        assert.equal(confirmMap.get(mismatchedId), false);
        assert.equal(confirmMap.get(boundInvalidPhoneId), false);
        assert.equal(confirmMap.get(optedOutId), false);
      } finally {
        await client.query("set search_path to public").catch(() => {});
        await client.query(`drop schema if exists ${schemaName} cascade`).catch(() => {});
      }
    });
  },
);

test(
  "getCrmPipelineReport separates bound send-eligible consent from historical unbound opt-ins",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      const { getCrmPipelineReport } = await import("../../src/server/queries/crm-advanced");
      const adminId = await seedUser(client, "ADMIN");
      const org = await seedOrg(adminId, "Report Consent Accuracy Org");

      try {
        await client.query(
          `insert into crm_contact (
             id, organization_id, first_name, last_name, phone, status,
             whatsapp_opt_in, whatsapp_opt_in_phone, whatsapp_opt_out_at, whatsapp_suppressed, created_by_user_id, created_at, updated_at
           )
           values
             ($1, $5, 'Bound', 'Eligible', '25 500 001', 'ACTIVE', true, '21625500001', null, false, $6, now(), now()),
             ($2, $5, 'Legacy', 'Unbound', '+216 25 500 002', 'ACTIVE', true, null, null, false, $6, now(), now()),
             ($3, $5, 'Phone', 'Mismatch', '+216 25 500 099', 'ACTIVE', true, '21625500003', null, false, $6, now(), now()),
             ($4, $5, 'User', 'OptOut', '+216 25 500 004', 'ACTIVE', false, null, now(), false, $6, now(), now())`,
          [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), org.id, adminId],
        );

        const report = await getCrmPipelineReport(org.id, "30d");
        assert.equal(report.contacts.activeTotal, 4);
        assert.equal(report.contacts.whatsappOptInActive, 1);
        assert.equal(report.contacts.whatsappOptInUnbound, 2);
        assert.equal(report.contacts.whatsappSuppressedOrOptOutActive, 1);
      } finally {
        await cleanupOrgsAndUsers(client, [org.id], [adminId]);
      }
    });
  },
);
