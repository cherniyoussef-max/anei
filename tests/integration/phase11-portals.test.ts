import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Client } from "pg";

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

async function seedUser(client: Client, label: string) {
  const userId = crypto.randomUUID();
  const email = `p11-${label}-${userId}@example.test`;
  await client.query(
    `insert into "user" (id, name, email, email_verified, role, profile_type, created_at, updated_at)
     values ($1, $2, $3, true, 'USER', 'learner', now(), now())`,
    [userId, `P11 ${label}`, email],
  );
  return { userId, email };
}

test(
  "Phase 11 integration: suspended org denies getOwnOrganizationMembership, getUserOrganizationMemberships, and requireOrgMembership",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      process.env.TEST_DATABASE_URL = url;
      const { createOrganization } = await import("../../src/server/services/organizations");
      const {
        getOwnOrganizationMembership,
        getUserOrganizationMemberships,
        requireOrgMembership,
      } = await import("../../src/server/queries/organizations");

      const admin = await seedUser(client, "admin-susp");
      const owner = await seedUser(client, "owner-susp");
      const org = await createOrganization(
        admin.userId,
        { name: "Org Suspend Test", slug: `p11-susp-${crypto.randomUUID()}` },
        owner.userId,
      );

      assert.notEqual(await getOwnOrganizationMembership(owner.userId, org.id), undefined);
      assert.equal((await getUserOrganizationMemberships(owner.userId)).length, 1);

      await client.query(`update organization set status = 'SUSPENDED', updated_at = now() where id = $1`, [org.id]);

      assert.equal(await getOwnOrganizationMembership(owner.userId, org.id), undefined);
      assert.equal(await requireOrgMembership(owner.userId, org.id, "VIEWER"), null);
      assert.equal((await getUserOrganizationMemberships(owner.userId)).length, 0);

      await client.query(`delete from organization where id = $1`, [org.id]);
      await client.query(`delete from "user" where id = any($1)`, [[admin.userId, owner.userId]]);
    });
  },
);

test(
  "Phase 11 integration: getAssignedCohortsWithRosterForTeacher isolates assigned courses within the same organization and excludes ENDED assignments",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      process.env.TEST_DATABASE_URL = url;
      const { createOrganization } = await import("../../src/server/services/organizations");
      const { getAssignedCohortsWithRosterForTeacher } = await import(
        "../../src/server/queries/teacher-assignments"
      );

      const admin = await seedUser(client, "admin-tc");
      const owner = await seedUser(client, "owner-tc");
      const teacherA = await seedUser(client, "teacher-a");
      const teacherB = await seedUser(client, "teacher-b");
      const learnerA = await seedUser(client, "learner-a");
      const learnerB = await seedUser(client, "learner-b");

      const org = await createOrganization(
        admin.userId,
        { name: "Shared Org Cohorts", slug: `p11-tc-${crypto.randomUUID()}` },
        owner.userId,
      );

      const courseAId = crypto.randomUUID();
      const courseBId = crypto.randomUUID();
      const cohortAId = crypto.randomUUID();
      const cohortBId = crypto.randomUUID();
      const enrAId = crypto.randomUUID();
      const enrBId = crypto.randomUUID();

      await client.query(
        `insert into courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar, category, level, mode, trainer_name, duration_minutes, price_millimes, published, objectives, created_at, updated_at)
         values
           ($1, $2, 'Cours A', 'الدورة أ', 'Résumé', 'ملخص', 'Desc', 'وصف', 'inclusion', 'beginner', 'online', 'Formateur ANEI', 120, 0, true, '{"fr":[],"ar":[]}'::jsonb, now(), now()),
           ($3, $4, 'Cours B', 'الدورة ب', 'Résumé', 'ملخص', 'Desc', 'وصف', 'inclusion', 'beginner', 'online', 'Formateur ANEI', 120, 0, true, '{"fr":[],"ar":[]}'::jsonb, now(), now())`,
        [courseAId, `p11-ca-${courseAId.slice(0, 8)}`, courseBId, `p11-cb-${courseBId.slice(0, 8)}`],
      );

      await client.query(
        `insert into teacher_course_assignment (id, teacher_user_id, course_id, organization_id, status, created_by, created_at, updated_at)
         values
           ($1, $2, $3, $4, 'ACTIVE', $5, now(), now()),
           ($6, $7, $8, $4, 'ACTIVE', $5, now(), now()),
           ($9, $2, $8, $4, 'ENDED', $5, now(), now())`,
        [
          crypto.randomUUID(),
          teacherA.userId,
          courseAId,
          org.id,
          admin.userId,
          crypto.randomUUID(),
          teacherB.userId,
          courseBId,
          crypto.randomUUID(),
        ],
      );

      await client.query(
        `insert into cohort (id, course_id, organization_id, name, status, capacity, created_by_user_id, created_at, updated_at)
         values
           ($1, $2, $3, 'Cohorte A', 'ACTIVE', 20, $4, now(), now()),
           ($5, $6, $3, 'Cohorte B', 'ACTIVE', 20, $4, now(), now())`,
        [cohortAId, courseAId, org.id, admin.userId, cohortBId, courseBId],
      );

      await client.query(
        `insert into enrollments (id, user_id, course_id, status, progress_percent, enrolled_at)
         values
           ($1, $2, $3, 'active', 0, now()),
           ($4, $5, $6, 'active', 0, now())`,
        [enrAId, learnerA.userId, courseAId, enrBId, learnerB.userId, courseBId],
      );

      await client.query(
        `insert into cohort_membership (id, cohort_id, enrollment_id, created_at)
         values
           ($1, $2, $3, now()),
           ($4, $5, $6, now())`,
        [crypto.randomUUID(), cohortAId, enrAId, crypto.randomUUID(), cohortBId, enrBId],
      );

      const teacherARoster = await getAssignedCohortsWithRosterForTeacher(teacherA.userId);
      assert.equal(teacherARoster.length, 1);
      assert.equal(teacherARoster[0]?.cohort.id, cohortAId);
      assert.deepEqual(
        teacherARoster[0]?.learners.map((l) => l.studentId),
        [learnerA.userId],
      );

      const teacherBRoster = await getAssignedCohortsWithRosterForTeacher(teacherB.userId);
      assert.equal(teacherBRoster.length, 1);
      assert.equal(teacherBRoster[0]?.cohort.id, cohortBId);
      assert.deepEqual(
        teacherBRoster[0]?.learners.map((l) => l.studentId),
        [learnerB.userId],
      );

      await client.query(`delete from cohort_membership where cohort_id = any($1)`, [[cohortAId, cohortBId]]);
      await client.query(`delete from enrollments where id = any($1)`, [[enrAId, enrBId]]);
      await client.query(`delete from cohort where id = any($1)`, [[cohortAId, cohortBId]]);
      await client.query(`delete from teacher_course_assignment where organization_id = $1`, [org.id]);
      await client.query(`delete from courses where id = any($1)`, [[courseAId, courseBId]]);
      await client.query(`delete from organization where id = $1`, [org.id]);
      await client.query(`delete from "user" where id = any($1)`, [
        [admin.userId, owner.userId, teacherA.userId, teacherB.userId, learnerA.userId, learnerB.userId],
      ]);
    });
  },
);

test(
  "Phase 11 integration: updateLearnerProfile strictly rejects privilege escalation fields and only SUPER_ADMIN has personas.manage",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      process.env.TEST_DATABASE_URL = url;
      const { updateLearnerProfile } = await import("../../src/server/auth/profile");
      const { hasAdminPermission } = await import("../../src/modules/admin/domain/permissions");

      const learner = await seedUser(client, "prof-esc");
      await client.query(
        `insert into user_profile (id, user_id, first_name, last_name, country, governorate, city, preferred_locale, requested_persona, education_level, institution_name, created_at, updated_at)
         values ($1, $2, 'Amira', 'Benali', 'Tunisie', 'Tunis', 'Tunis', 'fr', 'STUDENT', 'Licence', 'Université', now(), now())`,
        [crypto.randomUUID(), learner.userId],
      );

      const rejected = await updateLearnerProfile(learner.userId, {
        firstName: "Amira",
        lastName: "Benali",
        country: "Tunisie",
        governorate: "Tunis",
        city: "Tunis",
        preferredLocale: "fr",
        educationLevel: "Licence",
        institutionName: "Université",
        requestedPersona: "TEACHER",
      });
      assert.equal(rejected.ok, false);
      assert.equal(rejected.error, "INVALID_PROFILE");

      const userRow = await client.query<{ role: string; profile_type: string }>(
        `select role, profile_type from "user" where id = $1`,
        [learner.userId],
      );
      assert.equal(userRow.rows[0]?.role, "USER");
      assert.equal(userRow.rows[0]?.profile_type, "learner");

      assert.equal(hasAdminPermission("USER", "personas.manage"), false);
      assert.equal(hasAdminPermission("ADMIN", "personas.manage"), false);
      assert.equal(hasAdminPermission("SUPER_ADMIN", "personas.manage"), true);

      await client.query(`delete from user_profile where user_id = $1`, [learner.userId]);
      await client.query(`delete from "user" where id = $1`, [learner.userId]);
    });
  },
);
