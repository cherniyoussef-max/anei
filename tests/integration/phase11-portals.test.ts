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
  "Phase 11 integration: shared course across two orgs isolates teacher rosters, cohort counts, learner counts, ENDED assignments, suspended orgs, and null-org fail-closed semantics",
  { skip: !url },
  async () => {
    await withClient(async (client) => {
      process.env.TEST_DATABASE_URL = url;
      const { createOrganization } = await import("../../src/server/services/organizations");
      const {
        getAssignedCohortsWithRosterForTeacher,
        getAssignedLearnerCountForTeacher,
        getCohortCountForTeacher,
      } = await import("../../src/server/queries/teacher-assignments");

      const admin = await seedUser(client, "admin-tc");
      const ownerA = await seedUser(client, "owner-a");
      const ownerB = await seedUser(client, "owner-b");
      const teacherA = await seedUser(client, "teacher-a");
      const teacherB = await seedUser(client, "teacher-b");
      const teacherNull = await seedUser(client, "teacher-null");
      const teacherSusp = await seedUser(client, "teacher-susp");
      const learnerA = await seedUser(client, "learner-a");
      const learnerB1 = await seedUser(client, "learner-b1");
      const learnerB2 = await seedUser(client, "learner-b2");
      const learnerNull = await seedUser(client, "learner-null");
      const learnerSusp = await seedUser(client, "learner-susp");

      const orgA = await createOrganization(
        admin.userId,
        { name: "Org Shared A", slug: `p11-tca-${crypto.randomUUID()}` },
        ownerA.userId,
      );
      const orgB = await createOrganization(
        admin.userId,
        { name: "Org Shared B", slug: `p11-tcb-${crypto.randomUUID()}` },
        ownerB.userId,
      );
      const orgSuspended = await createOrganization(
        admin.userId,
        { name: "Org Suspended", slug: `p11-tcs-${crypto.randomUUID()}` },
        ownerA.userId,
      );
      await client.query(`update organization set status = 'SUSPENDED', updated_at = now() where id = $1`, [
        orgSuspended.id,
      ]);

      const sharedCourseId = crypto.randomUUID();
      const cohortAId = crypto.randomUUID();
      const cohortBId = crypto.randomUUID();
      const cohortNullId = crypto.randomUUID();
      const cohortSuspId = crypto.randomUUID();
      const enrAId = crypto.randomUUID();
      const enrB1Id = crypto.randomUUID();
      const enrB2Id = crypto.randomUUID();
      const enrNullId = crypto.randomUUID();
      const enrSuspId = crypto.randomUUID();

      await client.query(
        `insert into courses (id, slug, title_fr, title_ar, summary_fr, summary_ar, description_fr, description_ar, category, level, mode, trainer_name, duration_minutes, price_millimes, published, objectives, created_at, updated_at)
         values
           ($1, $2, 'Cours Partagé', 'دورة مشتركة', 'Résumé', 'ملخص', 'Desc', 'وصف', 'inclusion', 'beginner', 'online', 'Formateur ANEI', 120, 0, true, '{"fr":[],"ar":[]}'::jsonb, now(), now())`,
        [sharedCourseId, `p11-shared-${sharedCourseId.slice(0, 8)}`],
      );

      // teacherA: ACTIVE on orgA + ENDED on orgB; teacherB: ACTIVE on orgB;
      // teacherNull: ACTIVE with NULL organizationId; teacherSusp: ACTIVE on suspended org.
      await client.query(
        `insert into teacher_course_assignment (id, teacher_user_id, course_id, organization_id, status, created_by, created_at, updated_at)
         values
           ($1, $2, $3, $4, 'ACTIVE', $5, now(), now()),
           ($6, $2, $3, $7, 'ENDED', $5, now(), now()),
           ($8, $9, $3, $7, 'ACTIVE', $5, now(), now()),
           ($10, $11, $3, null, 'ACTIVE', $5, now(), now()),
           ($12, $13, $3, $14, 'ACTIVE', $5, now(), now())`,
        [
          crypto.randomUUID(),
          teacherA.userId,
          sharedCourseId,
          orgA.id,
          admin.userId,
          crypto.randomUUID(),
          orgB.id,
          crypto.randomUUID(),
          teacherB.userId,
          crypto.randomUUID(),
          teacherNull.userId,
          crypto.randomUUID(),
          teacherSusp.userId,
          orgSuspended.id,
        ],
      );

      await client.query(
        `insert into cohort (id, course_id, organization_id, name, status, capacity, created_by_user_id, created_at, updated_at)
         values
           ($1, $2, $3, 'Cohorte Org A', 'ACTIVE', 20, $4, now(), now()),
           ($5, $2, $6, 'Cohorte Org B', 'ACTIVE', 20, $4, now(), now()),
           ($7, $2, null, 'Cohorte Sans Org', 'ACTIVE', 20, $4, now(), now()),
           ($8, $2, $9, 'Cohorte Suspendue', 'ACTIVE', 20, $4, now(), now())`,
        [
          cohortAId,
          sharedCourseId,
          orgA.id,
          admin.userId,
          cohortBId,
          orgB.id,
          cohortNullId,
          cohortSuspId,
          orgSuspended.id,
        ],
      );

      await client.query(
        `insert into enrollments (id, user_id, course_id, status, progress_percent, enrolled_at)
         values
           ($1, $2, $3, 'active', 0, now()),
           ($4, $5, $3, 'active', 0, now()),
           ($6, $7, $3, 'active', 0, now()),
           ($8, $9, $3, 'active', 0, now()),
           ($10, $11, $3, 'active', 0, now())`,
        [
          enrAId,
          learnerA.userId,
          sharedCourseId,
          enrB1Id,
          learnerB1.userId,
          enrB2Id,
          learnerB2.userId,
          enrNullId,
          learnerNull.userId,
          enrSuspId,
          learnerSusp.userId,
        ],
      );

      await client.query(
        `insert into cohort_membership (id, cohort_id, enrollment_id, created_at)
         values
           ($1, $2, $3, now()),
           ($4, $5, $6, now()),
           ($7, $5, $8, now()),
           ($9, $10, $11, now()),
           ($12, $13, $14, now())`,
        [
          crypto.randomUUID(),
          cohortAId,
          enrAId,
          crypto.randomUUID(),
          cohortBId,
          enrB1Id,
          crypto.randomUUID(),
          enrB2Id,
          crypto.randomUUID(),
          cohortNullId,
          enrNullId,
          crypto.randomUUID(),
          cohortSuspId,
          enrSuspId,
        ],
      );

      // teacherA: ONLY Org A cohort & 1 learner
      const rosterA = await getAssignedCohortsWithRosterForTeacher(teacherA.userId);
      assert.equal(rosterA.length, 1);
      assert.equal(rosterA[0]?.cohort.id, cohortAId);
      assert.deepEqual(
        rosterA[0]?.learners.map((l) => l.studentId),
        [learnerA.userId],
      );
      assert.equal(await getCohortCountForTeacher(teacherA.userId), 1);
      assert.equal(await getAssignedLearnerCountForTeacher(teacherA.userId), 1);

      // teacherB: ONLY Org B cohort & 2 learners
      const rosterB = await getAssignedCohortsWithRosterForTeacher(teacherB.userId);
      assert.equal(rosterB.length, 1);
      assert.equal(rosterB[0]?.cohort.id, cohortBId);
      assert.deepEqual(
        rosterB[0]?.learners.map((l) => l.studentId).sort(),
        [learnerB1.userId, learnerB2.userId].sort(),
      );
      assert.equal(await getCohortCountForTeacher(teacherB.userId), 1);
      assert.equal(await getAssignedLearnerCountForTeacher(teacherB.userId), 2);

      // teacherNull (organizationId IS NULL): fail closed — zero org-owned or null-org cohorts/learners
      assert.deepEqual(await getAssignedCohortsWithRosterForTeacher(teacherNull.userId), []);
      assert.equal(await getCohortCountForTeacher(teacherNull.userId), 0);
      assert.equal(await getAssignedLearnerCountForTeacher(teacherNull.userId), 0);

      // teacherSusp (SUSPENDED organization): fail closed — zero cohorts/learners
      assert.deepEqual(await getAssignedCohortsWithRosterForTeacher(teacherSusp.userId), []);
      assert.equal(await getCohortCountForTeacher(teacherSusp.userId), 0);
      assert.equal(await getAssignedLearnerCountForTeacher(teacherSusp.userId), 0);

      await client.query(`delete from cohort_membership where cohort_id = any($1)`, [
        [cohortAId, cohortBId, cohortNullId, cohortSuspId],
      ]);
      await client.query(`delete from enrollments where id = any($1)`, [
        [enrAId, enrB1Id, enrB2Id, enrNullId, enrSuspId],
      ]);
      await client.query(`delete from cohort where id = any($1)`, [
        [cohortAId, cohortBId, cohortNullId, cohortSuspId],
      ]);
      await client.query(`delete from teacher_course_assignment where course_id = $1`, [sharedCourseId]);
      await client.query(`delete from courses where id = $1`, [sharedCourseId]);
      await client.query(`delete from organization where id = any($1)`, [[orgA.id, orgB.id, orgSuspended.id]]);
      await client.query(`delete from "user" where id = any($1)`, [
        [
          admin.userId,
          ownerA.userId,
          ownerB.userId,
          teacherA.userId,
          teacherB.userId,
          teacherNull.userId,
          teacherSusp.userId,
          learnerA.userId,
          learnerB1.userId,
          learnerB2.userId,
          learnerNull.userId,
          learnerSusp.userId,
        ],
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
