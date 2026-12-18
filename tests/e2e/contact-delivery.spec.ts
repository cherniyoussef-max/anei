import "dotenv/config";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { Client } from "pg";

const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const captureDirectory = process.env.CONTACT_TEST_SMTP_CAPTURE_DIR;
const local = (value?: string) => value && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(value).hostname);

test("contact persists once, sends both emails through SMTP, and retries only the failed delivery", async ({ page, baseURL }, testInfo) => {
  test.skip(!local(baseURL) || !local(connectionString) || !captureDirectory, "Requires a local ANEI instance, PostgreSQL, and SMTP capture directory.");
  const db = new Client({ connectionString });
  await db.connect();
  let id: string | undefined;

  async function captureMessages(reference: string) {
    const files = await readdir(captureDirectory!);
    const messages = await Promise.all(files.map(async file =>
      JSON.parse(await readFile(`${captureDirectory}/${file}`, "utf8")) as { recipient: string; mime: string }
    ));
    return messages.filter(message => message.mime.includes(reference));
  }

  try {
    const subject = `Vérification formulaire ${randomUUID()}`;
    await page.goto("/fr/contact");
    const form = page.getByRole("button", { name: "Envoyer le message" });
    await form.click();
    const errorSummary = page.locator(".anei-contact-errors");
    await expect(errorSummary).toBeFocused();
    await errorSummary.getByRole("link", { name: "Saisissez votre nom complet." }).click();
    await expect(page.getByLabel("Nom complet")).toBeFocused();

    const input = {
      name: "Test de livraison ANEI", email: "flaky-contact@example.test", subject,
      message: "Vérification locale du trajet depuis le formulaire jusqu’au serveur SMTP.",
      locale: "fr",
    };
    await page.getByLabel("Nom complet").fill(input.name);
    await page.getByLabel("Adresse e-mail").fill(input.email);
    await page.getByLabel("Sujet", { exact: true }).fill(input.subject);
    await page.getByLabel("Message", { exact: true }).fill(input.message);
    const submitted = page.waitForResponse(response => response.url().endsWith("/api/contact") && response.request().method() === "POST");
    await form.click();
    const response = await submitted;
    expect(response.status()).toBe(201);
    const result = await response.json() as { id: string };
    id = result.id;
    await expect(page.getByRole("status").filter({ hasText: "Votre message a été reçu" })).toBeFocused();
    await expect(page.getByText(id, { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("contact-receipt-fr.png") });

    const delivery = () => db.query<{ idempotency_key: string; status: string; last_error_code: string | null }>(
      "select idempotency_key,status,last_error_code from outbox_event where aggregate_id=$1 order by idempotency_key", [id]);
    await expect.poll(async () => (await delivery()).rows.map(row => row.status)).toEqual(["PENDING", "SUCCEEDED"]);
    expect((await delivery()).rows[0].last_error_code).toBeTruthy();
    expect((await captureMessages(id)).map(mail => mail.recipient)).toEqual(["support@example.test"]);

    const duplicate = await page.request.post("/api/contact", { headers: { origin: new URL(baseURL!).origin }, data: { ...input, requestId: id } });
    expect(duplicate.status()).toBe(200);
    expect((await duplicate.json()).id).toBe(id);
    expect((await db.query("select count(*)::int as count from contact_messages where id=$1", [id])).rows[0].count).toBe(1);
    expect((await delivery()).rows).toHaveLength(2);

    await page.goto("/fr/connexion");
    await page.locator("#login-email-input").fill("admin@anei.local");
    await page.locator("#login-password-input").fill("DemoAdmin!!2026");
    await page.getByRole("button", { name: "Accéder à mon espace" }).click();
    const cookie = async () => (await page.context().cookies()).find(item => item.name.includes("session_token"));
    await expect.poll(async () => Boolean(await cookie())).toBe(true);
    await db.query(`insert into auth_session_assurance (id,session_id,user_id,method,verified_at,completed_at,expires_at,created_at,updated_at)
      select gen_random_uuid()::text,id,user_id,'EMAIL',now(),now(),expires_at,now(),now() from session where token=$1
      on conflict(session_id) do update set completed_at=now(),verified_at=now(),expires_at=excluded.expires_at`,
    [decodeURIComponent((await cookie())!.value).split(".")[0]]);

    await page.goto(`/fr/admin/contacts?reference=${id}`);
    await expect(page.getByRole("searchbox", { name: "Rechercher dans les messages" })).toHaveValue(id);
    const row = page.getByRole("row").filter({ hasText: subject });
    await row.getByRole("button", { name: "Lire le message" }).click();
    await expect(page.getByText("Nouvelle tentative prévue")).toBeVisible();
    await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes(`/api/admin/contacts/${id}`) &&
          res.request().method() === "PATCH" &&
          res.status() === 200,
      ),
      page.getByRole("button", { name: "Relancer les e-mails en échec" }).click(),
    ]);
    await expect(page.getByText("Accepté par le serveur mail", { exact: true })).toHaveCount(2, { timeout: 15_000 });
    await expect.poll(async () => (await delivery()).rows.map(item => item.status)).toEqual(["SUCCEEDED", "SUCCEEDED"]);
    const mail = await captureMessages(id);
    expect(mail.map(item => item.recipient).sort()).toEqual([input.email, "support@example.test"]);
    expect(mail.find(item => item.recipient === "support@example.test")?.mime).toContain(`Reply-To: ${input.email}`);
    await expect(page.getByRole("button", { name: "Relancer les e-mails en échec" })).toHaveCount(0);
    await page.getByRole("button", { name: "Marquer comme traité" }).click();
    await expect(row).toContainText("Clôturé");
  } finally {
    if (id) {
      await db.query("delete from outbox_event where aggregate_id=$1", [id]);
      await db.query("delete from audit_logs where entity_id=$1 and entity_type='contactMessage'", [id]);
      await db.query("delete from contact_messages where id=$1", [id]);
    }
    await db.end();
  }
});

for (const locale of ["fr", "ar"]) {
  test(`the ${locale} contact page remains usable across widths`, async ({ page }, testInfo) => {
    await page.goto(`/${locale}/contact`);
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    await expect(page.locator("#contact-name")).toBeVisible();
    for (const width of [375, 768, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (width === 375 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`contact-${locale}-${width}.png`), fullPage: true });
    }
  });
}
