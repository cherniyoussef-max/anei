import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { Client } from "pg";
import { expect, test } from "@playwright/test";

const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
const databaseUrl = process.env.ANEI_SPECIALIST_TEST_DATABASE_URL;

test("specialist request persists with accurate payment state and rejects a duplicate", async ({ page, baseURL, request }) => {
  test.skip(!databaseUrl || !baseURL, "An explicit local test database and local browser URL are required.");
  if (!loopback.has(new URL(databaseUrl!).hostname) || !loopback.has(new URL(baseURL!).hostname)) {
    throw new Error("Specialist booking fixtures require loopback services.");
  }

  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  const id = randomUUID();
  const parentId = randomUUID();
  const slug = `specialist-test-${id}`;
  const email = `specialist-test-${parentId}@example.test`;
  const password = `LocalTest!${randomUUID()}`;
  const origin = new URL(baseURL!).origin;
  try {
    await db.query(
      `INSERT INTO "user" (id,name,email,email_verified,profile_type,created_at,updated_at) VALUES ($1,'Test parent',$2,true,'parent',now(),now())`,
      [parentId, email],
    );
    await db.query(
      `INSERT INTO account (id,account_id,provider_id,user_id,password,created_at,updated_at) VALUES ($1,$2,'credential',$2,$3,now(),now())`,
      [randomUUID(), parentId, await hashPassword(password)],
    );
    await db.query(
      `INSERT INTO avs_profiles (id,slug,display_name,city_fr,city_ar,specialty_fr,specialty_ar, availability_fr,availability_ar,directory_type,category,
        in_person_price_millimes,online_visio_price_millimes,certified,verification_status,created_at,updated_at)
       VALUES ($1,$2,'Test spécialiste','Tunis','تونس','Test orthophonie','تقويم النطق','Sur rendez-vous','بموعد','SPECIALIST','ORTHOPHONISTE',
        42500,38500,true,'CERTIFIED_ACTIVE',now(),now())`,
      [id, slug],
    );

    const anonymous = await request.post("/api/avs/bookings", { headers: { origin }, data: {} });
    expect(anonymous.status()).toBe(401);
    const signIn = await page.request.post("/api/auth/sign-in/email", { headers: { origin }, data: { email, password } });
    expect(signIn.status()).toBe(200);
    await page.goto("/fr/specialistes?category=ORTHOPHONISTE&certified=true");
    await expect(page.getByRole("heading", { name: "Test spécialiste" })).toBeVisible();

    let inPersonPayload: unknown;
    for (const online of [false, true]) {
      await page.goto(`/fr/specialistes/${slug}`);
      const widget = page.locator(".specialist-booking-widget");
      if (online) {
        await widget.getByRole("button", { name: "En ligne (Visioconférence)" }).click();
        await widget.locator(".anei-avs-time-options button").last().click();
      }
      await widget.getByRole("button", { name: "Prendre ce rendez-vous" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("heading", { name: "Vérifiez le créneau choisi" })).toBeVisible();
      await dialog.getByRole("button", { name: /Suivant/ }).click();
      await dialog.locator("#avs-booking-child-name").fill("Élève exemple");
      await dialog.locator("#avs-booking-child-needs").fill("Demande locale de test pour une consultation.");
      await dialog.getByRole("button", { name: "Vérifier la demande" }).click();
      await dialog.locator("#avs-booking-parent-phone").fill("+216 00000000");
      await expect(dialog.getByText(online ? "Frais de plateforme (15%)" : "Paiement au cabinet", { exact: true })).toBeVisible();

      const response = page.waitForResponse(res => res.url().endsWith("/api/avs/bookings") && res.request().method() === "POST");
      await dialog.locator('button[type="submit"]').click();
      const result = await response;
      expect(result.status()).toBe(201);
      if (!online) inPersonPayload = result.request().postDataJSON();
      const booking = (await result.json()).booking;
      expect(booking.paymentStatus).toBe(online ? "PENDING_PAYMENT" : "PAY_ON_SITE");
      expect(booking.escrow).toBeNull();
      await expect(dialog.getByRole("heading", { name: "Votre demande de rendez-vous a été envoyée" })).toBeVisible();
    }

    const duplicate = await page.request.post("/api/avs/bookings", { headers: { origin }, data: inPersonPayload! });
    expect(duplicate.status()).toBe(409);
    const requests = await page.request.get("/api/avs/bookings");
    expect(requests.status()).toBe(200);
    expect((await requests.json()).requests).toHaveLength(2);

    const rows = await db.query(
      `SELECT payment_status, platform_fee_millimes, amount_millimes, paid_at, live_session_id
       FROM avs_booking_requests WHERE avs_profile_id=$1 ORDER BY platform_fee_millimes`, [id],
    );
    expect(rows.rows).toEqual([
      { payment_status: "PAY_ON_SITE", platform_fee_millimes: 0, amount_millimes: 42500, paid_at: null, live_session_id: null },
      { payment_status: "PENDING_PAYMENT", platform_fee_millimes: 5775, amount_millimes: 44275, paid_at: null, live_session_id: null },
    ]);
  } finally {
    await db.query("DELETE FROM avs_profiles WHERE id=$1", [id]);
    await db.query('DELETE FROM "user" WHERE id=$1', [parentId]);
    await db.end();
  }
});
