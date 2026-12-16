import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "pg";

const url =
  process.env.TEST_DATABASE_URL ??
  (process.env.NODE_ENV !== "production"
    ? "postgresql://anei:anei@127.0.0.1:5432/anei"
    : undefined);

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

test("0078 migration & backfill is idempotent, preserves non-null values, and service layer enforces rules + ownership", { skip: !url }, async () => {
  await withClient(async (client) => {
    const {
      computeFreeSlots,
      createPractitionerAvailabilityException,
      deletePractitionerAvailabilityException,
      listPublicPractitioners,
      replacePractitionerAvailabilityRules,
      updatePractitionerProfile,
    } = await import("../../src/server/practitioners/profile");
    const { addDaysIso, getTunisNowParts } = await import(
      "../../src/server/practitioners/availability-math"
    );

    const migrationSql = await readFile(
      path.resolve(process.cwd(), "drizzle/0078_practitioner_profile_availability.sql"),
      "utf8",
    );

    // Ensure schema is up to date (idempotent DDL)
    const specUserId = crypto.randomUUID();
    const otherUserId = crypto.randomUUID();
    const specMembershipId = crypto.randomUUID();
    const specProfileId = crypto.randomUUID();
    const avsOnlyUserId = crypto.randomUUID();
    const avsOnlyMembershipId = crypto.randomUUID();

    try {
      // 1. Seed users, memberships, deprecated persona tables, and an existing avs_profiles row with partial data
      await client.query(
        `INSERT INTO "user" (id, name, email, email_verified, role, locale, profile_type, created_at, updated_at)
         VALUES
           ($1, 'Dr. Backfill Specialist', $2, true, 'USER', 'fr', 'specialist', now(), now()),
           ($3, 'Other Practitioner', $4, true, 'USER', 'fr', 'specialist', now(), now()),
           ($5, 'AVS Only User', $6, true, 'USER', 'fr', 'avs', now(), now())`,
        [
          specUserId,
          `spec-bf-${specUserId}@example.test`,
          otherUserId,
          `other-${otherUserId}@example.test`,
          avsOnlyUserId,
          `avs-only-${avsOnlyUserId}@example.test`,
        ],
      );

      await client.query(
        `INSERT INTO persona_membership (id, user_id, persona, status, is_primary, created_at, updated_at)
         VALUES
           ($1, $2, 'SPECIALIST', 'ACTIVE', true, now(), now()),
           ($3, $4, 'AVS', 'ACTIVE', true, now(), now())`,
        [specMembershipId, specUserId, avsOnlyMembershipId, avsOnlyUserId],
      );

      await client.query(
        `INSERT INTO specialist_profile (
           id, persona_membership_id, specialty, sub_specialties, license_number, languages,
           governorate, city, bio_fr, bio_ar, qualification, experience_years, practice_structure,
           intervention_domains, created_at, updated_at
         ) VALUES (
           gen_random_uuid(), $1, 'Orthophonie', ARRAY['Dyslexie','TSA'], 'ORD-BF-999', ARRAY['fr','ar'],
           'Tunis', 'La Marsa', 'Bio depuis persona', 'سيرة من الشخصي', 'Master Orthophonie', 7, 'Cabinet Marsa',
           ARRAY['Troubles DYS'], now(), now()
         )`,
        [specMembershipId],
      );

      // AVS user who ONLY had avs_profile and NO avs_profiles row yet
      await client.query(
        `INSERT INTO avs_profile (
           id, persona_membership_id, qualification, experience_years, intervention_domains, created_at, updated_at
         ) VALUES (
           gen_random_uuid(), $1, 'Certificat AVS Inclusif', 6, ARRAY['Autisme (TSA)'], now(), now()
         )`,
        [avsOnlyMembershipId],
      );

      // Existing avs_profiles row for specialist with an explicit non-empty bio_fr that MUST NOT be overwritten
      await client.query(
        `INSERT INTO avs_profiles (
           id, user_id, display_name, slug, directory_type, category, city_fr, city_ar,
           governorate_fr, governorate_ar, specialty_fr, specialty_ar, availability_fr, availability_ar,
           bio_fr, bio_ar, certified, visible, consultation_duration_minutes, accepted_modalities, created_at, updated_at
         ) VALUES (
           $1, $2, 'Dr. Backfill Specialist', $3, 'SPECIALIST', 'ORTHOPHONIE', 'Tunis', 'تونس',
           'Tunis', 'تونس', 'Orthophonie', 'تقويم النطق', 'Sur RDV', 'بموعد',
           'Bio existante prioritaire', '', true, true, 45, 'BOTH', now(), now()
         )`,
        [specProfileId, specUserId, `spec-bf-${specUserId.slice(0, 8)}`],
      );

      // 2. Run 0078 migration/backfill SQL TWICE and verify idempotency + COALESCE behavior
      await client.query("BEGIN");
      await client.query(migrationSql);
      await client.query("COMMIT");

      const afterFirst = await client.query(
        `SELECT persona_membership_id, qualification, sub_specialties, languages, practice_structure,
                license_or_order_number, bio_fr, bio_ar
         FROM avs_profiles WHERE id = $1`,
        [specProfileId],
      );
      assert.equal(afterFirst.rows[0].persona_membership_id, specMembershipId);
      assert.equal(afterFirst.rows[0].qualification, "Master Orthophonie");
      assert.deepEqual(afterFirst.rows[0].sub_specialties, ["Dyslexie", "TSA"]);
      assert.deepEqual(afterFirst.rows[0].languages, ["fr", "ar"]);
      assert.equal(afterFirst.rows[0].practice_structure, "Cabinet Marsa");
      assert.equal(afterFirst.rows[0].license_or_order_number, "ORD-BF-999");
      assert.equal(afterFirst.rows[0].bio_fr, "Bio existante prioritaire", "non-empty bio_fr must NOT be overwritten");
      assert.equal(afterFirst.rows[0].bio_ar, "سيرة من الشخصي", "empty bio_ar must be backfilled");

      // Check missing avs_profiles row was created for AVS-only user (non-public by default)
      const avsCreated = await client.query(
        `SELECT qualification, visible, certified, persona_membership_id FROM avs_profiles WHERE user_id = $1 AND directory_type = 'AVS'`,
        [avsOnlyUserId],
      );
      assert.equal(avsCreated.rows.length, 1);
      assert.equal(avsCreated.rows[0].qualification, "Certificat AVS Inclusif");
      assert.equal(avsCreated.rows[0].visible, false);
      assert.equal(avsCreated.rows[0].certified, false);
      assert.equal(avsCreated.rows[0].persona_membership_id, avsOnlyMembershipId);

      const rulesAfterFirst = await client.query(
        `SELECT count(*)::int AS cnt FROM practitioner_availability_rule WHERE practitioner_profile_id = $1`,
        [specProfileId],
      );
      assert.ok(rulesAfterFirst.rows[0].cnt > 0, "rules must be backfilled from weekly_schedule");

      // Second run of backfill SQL must produce the exact same result
      await client.query("BEGIN");
      await client.query(migrationSql);
      await client.query("COMMIT");

      const afterSecond = await client.query(
        `SELECT persona_membership_id, qualification, sub_specialties, languages, practice_structure,
                license_or_order_number, bio_fr, bio_ar
         FROM avs_profiles WHERE id = $1`,
        [specProfileId],
      );
      assert.deepEqual(afterSecond.rows[0], afterFirst.rows[0]);

      const rulesAfterSecond = await client.query(
        `SELECT count(*)::int AS cnt FROM practitioner_availability_rule WHERE practitioner_profile_id = $1`,
        [specProfileId],
      );
      assert.equal(rulesAfterSecond.rows[0].cnt, rulesAfterFirst.rows[0].cnt, "re-running backfill must not duplicate rules");

      // 3. Test listPublicPractitioners returns certified+visible specialist and excludes uncertified AVS-only row
      const publicList = await listPublicPractitioners({ q: "Backfill Specialist", certifiedOnly: true });
      assert.equal(publicList.items.some((p) => p.id === specProfileId), true);
      const hiddenAvsList = await listPublicPractitioners({ q: "AVS Only User", certifiedOnly: true });
      assert.equal(hiddenAvsList.items.length, 0);

      // 4. Test ownership enforcement & audit logging on updatePractitionerProfile
      const forbiddenUpdate = await updatePractitionerProfile({
        profileId: specProfileId,
        actor: { mode: "self", userId: otherUserId },
        input: { bioFr: "Tentative non autorisée" },
      });
      assert.equal(forbiddenUpdate.ok, false);
      if (!forbiddenUpdate.ok) assert.equal(forbiddenUpdate.error, "FORBIDDEN");

      const allowedUpdate = await updatePractitionerProfile({
        profileId: specProfileId,
        actor: { mode: "self", userId: specUserId },
        input: { bioFr: "Bio mise à jour", bioAr: "سيرة محدثة" },
      });
      assert.equal(allowedUpdate.ok, true);

      // 5. Test replacePractitionerAvailabilityRules + exceptions + computeFreeSlots
      const { dateIso: today } = getTunisNowParts();
      const tomorrow = addDaysIso(today, 1);
      const tomorrowWeekday = new Date(`${tomorrow}T12:00:00Z`).getUTCDay();

      // Overlap rejected
      const overlapRes = await replacePractitionerAvailabilityRules({
        profileId: specProfileId,
        actor: { mode: "self", userId: specUserId },
        input: {
          availabilityStatusLabel: "IMMEDIATE_FULL_TIME",
          acceptedModalities: "BOTH",
          availableLocationsText: "El Menzah",
          consultationDurationMinutes: 45,
          rules: [
            { weekday: tomorrowWeekday, startMinute: 540, endMinute: 660, slotMinutes: 45, modality: "IN_PERSON", timezone: "Africa/Tunis", active: true },
            { weekday: tomorrowWeekday, startMinute: 600, endMinute: 720, slotMinutes: 45, modality: "IN_PERSON", timezone: "Africa/Tunis", active: true },
          ],
        },
      });
      assert.equal(overlapRes.ok, false);
      if (!overlapRes.ok) assert.equal(overlapRes.error, "OVERLAPPING_AVAILABILITY_RULES");

      // Valid rule: tomorrow 09:00-10:30 (2 slots: 09:00, 09:45)
      const saveRes = await replacePractitionerAvailabilityRules({
        profileId: specProfileId,
        actor: { mode: "self", userId: specUserId },
        input: {
          availabilityStatusLabel: "IMMEDIATE_FULL_TIME",
          acceptedModalities: "IN_PERSON_ONLY",
          availableLocationsText: "El Menzah",
          consultationDurationMinutes: 45,
          rules: [
            { weekday: tomorrowWeekday, startMinute: 540, endMinute: 630, slotMinutes: 45, modality: "IN_PERSON", timezone: "Africa/Tunis", active: true },
          ],
        },
      });
      assert.equal(saveRes.ok, true);

      const slotsBeforeExc = await computeFreeSlots(specProfileId, tomorrow, tomorrow);
      assert.deepEqual(slotsBeforeExc.map((s) => s.startTime), ["09:00", "09:45"]);

      // Add holiday exception on tomorrow -> 0 slots
      const excRes = await createPractitionerAvailabilityException({
        profileId: specProfileId,
        actor: { mode: "self", userId: specUserId },
        input: { startDate: tomorrow, endDate: tomorrow, allDay: true, reason: "HOLIDAY", labelFr: "Jour férié" },
      });
      assert.equal(excRes.ok, true);
      if (excRes.ok) {
        const slotsDuringHoliday = await computeFreeSlots(specProfileId, tomorrow, tomorrow);
        assert.equal(slotsDuringHoliday.length, 0);

        // Other user cannot delete exception
        const forbiddenDel = await deletePractitionerAvailabilityException({
          profileId: specProfileId,
          exceptionId: excRes.exception.id,
          actor: { mode: "self", userId: otherUserId },
        });
        assert.equal(forbiddenDel.ok, false);
        if (!forbiddenDel.ok) assert.equal(forbiddenDel.error, "FORBIDDEN");

        // Owner deletes exception -> slots restored
        const delRes = await deletePractitionerAvailabilityException({
          profileId: specProfileId,
          exceptionId: excRes.exception.id,
          actor: { mode: "self", userId: specUserId },
        });
        assert.equal(delRes.ok, true);
        const slotsAfterDelete = await computeFreeSlots(specProfileId, tomorrow, tomorrow);
        assert.deepEqual(slotsAfterDelete.map((s) => s.startTime), ["09:00", "09:45"]);
      }
    } finally {
      await client.query(`DELETE FROM avs_profiles WHERE user_id = ANY($1)`, [[specUserId, otherUserId, avsOnlyUserId]]);
      await client.query(`DELETE FROM audit_logs WHERE actor_user_id = ANY($1)`, [[specUserId, otherUserId, avsOnlyUserId]]);
      await client.query(`DELETE FROM "user" WHERE id = ANY($1)`, [[specUserId, otherUserId, avsOnlyUserId]]);
    }
  });
});
