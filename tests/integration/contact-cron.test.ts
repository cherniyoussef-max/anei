import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import net from "node:net";
import { Client } from "pg";

const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

type CapturedSmtp = { recipient: string; subject: string; body: string };

async function startEphemeralSmtp() {
  const deliveries: CapturedSmtp[] = [];
  const transientRecipientsOnce = new Set<string>();
  const seenFailures = new Set<string>();

  const server = net.createServer((socket) => {
    let buffer = "";
    let recipient = "";
    let dataLines: string[] = [];
    let inData = false;
    socket.setEncoding("utf8");

    const reply = (line: string) => socket.write(`${line}\r\n`);
    reply("220 anei-cron-test.local ESMTP");
    socket.on("error", () => {});

    socket.on("data", (chunk) => {
      buffer += chunk;
      for (let idx = buffer.indexOf("\r\n"); idx !== -1; idx = buffer.indexOf("\r\n")) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);

        if (inData) {
          if (line === ".") {
            const raw = dataLines.join("\r\n");
            const subjectLine = dataLines.find((entry) => /^Subject:/i.test(entry)) ?? "";
            deliveries.push({ recipient, subject: subjectLine, body: raw });
            reply("250 2.0.0 Queued");
            dataLines = [];
            inData = false;
          } else {
            dataLines.push(line.replace(/^\.\./, "."));
          }
          continue;
        }

        if (/^(EHLO|HELO)\b/i.test(line)) {
          reply("250 anei-cron-test.local");
        } else if (/^MAIL FROM:/i.test(line)) {
          reply("250 2.1.0 OK");
        } else if (/^RCPT TO:/i.test(line)) {
          recipient = /<([^>]+)>/.exec(line)?.[1] ?? "";
          if (transientRecipientsOnce.has(recipient) && !seenFailures.has(recipient)) {
            seenFailures.add(recipient);
            reply("451 4.2.0 Temporary deferral");
          } else {
            reply("250 2.1.5 OK");
          }
        } else if (line === "DATA") {
          inData = true;
          reply("354 Start mail input; end with <CRLF>.<CRLF>");
        } else if (line === "QUIT") {
          reply("221 2.0.0 Bye");
          socket.end();
        } else {
          reply("250 OK");
        }
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Unable to bind ephemeral SMTP test server");
  }

  return {
    port: addr.port,
    deliveries,
    failOnceFor(email: string) {
      transientRecipientsOnce.add(email);
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

test(
  "cron/contact-email enforces CRON_SECRET, drains queued batches across 4 workers without duplicates, and honors 451 backoff",
  { skip: !databaseUrl },
  async () => {
    const smtp = await startEphemeralSmtp();
    const prevEnv = {
      SMTP_HOST: process.env.SMTP_HOST,
      SMTP_PORT: process.env.SMTP_PORT,
      SMTP_SECURE: process.env.SMTP_SECURE,
      SMTP_USER: process.env.SMTP_USER,
      SMTP_PASS: process.env.SMTP_PASS,
      CONTACT_EMAIL: process.env.CONTACT_EMAIL,
      CRON_SECRET: process.env.CRON_SECRET,
    };

    const suffix = crypto.randomUUID().slice(0, 8);
    const supportEmail = `support-${suffix}@example.test`;
    const secret = `cron-secret-${crypto.randomUUID()}`;

    process.env.SMTP_HOST = "127.0.0.1";
    process.env.SMTP_PORT = String(smtp.port);
    process.env.SMTP_SECURE = "false";
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    process.env.CONTACT_EMAIL = supportEmail;
    process.env.CRON_SECRET = secret;

    const client = new Client({ connectionString: databaseUrl });
    await client.connect();

    const createdContactIds: string[] = [];

    try {
      const { GET } = await import("@/app/api/cron/contact-email/route");

      // Isolate any unrelated pending CONTACT_EMAIL_SEND jobs before running sweep assertions.
      const existingPending = await client.query<{ id: string }>(
        `select id from outbox_event where event_type = 'CONTACT_EMAIL_SEND' and status = 'PENDING'`,
      );
      assert.equal(
        existingPending.rowCount,
        0,
        "Expected isolated disposable database to start with zero pending CONTACT_EMAIL_SEND rows",
      );

      const msgA = crypto.randomUUID();
      const msgB = crypto.randomUUID();
      const msgFlaky = crypto.randomUUID();
      createdContactIds.push(msgA, msgB, msgFlaky);

      const emailA = `cron-a-${suffix}@example.test`;
      const emailB = `cron-b-${suffix}@example.test`;
      const emailFlaky = `cron-flaky-${suffix}@example.test`;

      for (const [id, name, email, locale] of [
        [msgA, "Parent Cron A", emailA, "fr"],
        [msgB, "Parent Cron B", emailB, "ar"],
      ] as const) {
        await client.query(
          `insert into contact_messages (id, name, email, subject, message, status, created_at)
           values ($1, $2, $3, $4, 'Test cron outbox sweep.', 'new', now())`,
          [id, name, email, `Sujet ${suffix}`],
        );

        for (const kind of ["notification", "acknowledgment"] as const) {
          await client.query(
            `insert into outbox_event (id, event_type, aggregate_type, aggregate_id, payload, idempotency_key, status, available_at, created_at, updated_at)
             values ($1, 'CONTACT_EMAIL_SEND', 'contactMessage', $2, $3::jsonb, $4, 'PENDING', now(), now(), now())`,
            [
              crypto.randomUUID(),
              id,
              JSON.stringify({ kind, messageId: id, locale }),
              `contact-email:${id}:${kind}`,
            ],
          );
        }
      }

      // 1. Unauthorized requests must fail closed without touching outbox_event rows.
      const unauthRes = await GET(
        new Request("https://anei.example/api/cron/contact-email", {
          headers: { authorization: "Bearer wrong-secret" },
        }),
      );
      assert.equal(unauthRes.status, 401);

      const { rows: beforeAuth } = await client.query<{ cnt: number }>(
        `select count(*)::int as cnt from outbox_event where aggregate_id = any($1) and status = 'PENDING'`,
        [[msgA, msgB]],
      );
      assert.equal(beforeAuth[0]?.cnt, 4);

      // 2. Authorized sweep drains all 4 rows cleanly across 4 parallel batchSize=1 workers with zero duplicates.
      const authorizedRes = await GET(
        new Request("https://anei.example/api/cron/contact-email", {
          headers: { authorization: `Bearer ${secret}` },
        }),
      );
      assert.equal(authorizedRes.status, 200);
      const drainBody = (await authorizedRes.json()) as { claimed: number; succeeded: number };
      assert.deepEqual(drainBody, { claimed: 4, succeeded: 4 });

      const { rows: settledRows } = await client.query<{ status: string }>(
        `select status from outbox_event where aggregate_id = any($1)`,
        [[msgA, msgB]],
      );
      assert.equal(settledRows.length, 4);
      assert.ok(settledRows.every((row) => row.status === "SUCCEEDED"));

      const recipients = smtp.deliveries.map((d) => d.recipient).sort();
      assert.deepEqual(recipients, [emailA, emailB, supportEmail, supportEmail].sort());

      // Immediate second sweep must claim nothing.
      const idleRes = await GET(
        new Request("https://anei.example/api/cron/contact-email", {
          headers: { authorization: `Bearer ${secret}` },
        }),
      );
      assert.equal(idleRes.status, 200);
      assert.deepEqual(await idleRes.json(), { claimed: 0, succeeded: 0 });

      // 3. Transient SMTP 451 failure schedules backoff; cron honors backoff until window opens, then recovers once.
      smtp.failOnceFor(emailFlaky);
      await client.query(
        `insert into contact_messages (id, name, email, subject, message, status, created_at)
         values ($1, 'Flaky Contact', $2, $3, 'Test transient 451 recovery.', 'new', now())`,
        [msgFlaky, emailFlaky, `Retry ${suffix}`],
      );
      const flakyOutboxId = crypto.randomUUID();
      await client.query(
        `insert into outbox_event (id, event_type, aggregate_type, aggregate_id, payload, idempotency_key, status, available_at, created_at, updated_at)
         values ($1, 'CONTACT_EMAIL_SEND', 'contactMessage', $2, $3::jsonb, $4, 'PENDING', now(), now(), now())`,
        [
          flakyOutboxId,
          msgFlaky,
          JSON.stringify({ kind: "acknowledgment", messageId: msgFlaky, locale: "fr" }),
          `contact-email:${msgFlaky}:acknowledgment`,
        ],
      );

      const firstTryRes = await GET(
        new Request("https://anei.example/api/cron/contact-email", {
          headers: { authorization: `Bearer ${secret}` },
        }),
      );
      assert.equal(firstTryRes.status, 200);
      assert.deepEqual(await firstTryRes.json(), { claimed: 1, succeeded: 0 });

      const { rows: [deferred] } = await client.query<{ status: string; attempts: number; last_error_code: string | null }>(
        `select status, attempts, last_error_code from outbox_event where id = $1`,
        [flakyOutboxId],
      );
      assert.equal(deferred?.status, "PENDING");
      assert.equal(deferred?.attempts, 1);
      assert.ok(deferred?.last_error_code);

      // Before backoff expires, cron must NOT re-attempt.
      const duringBackoffRes = await GET(
        new Request("https://anei.example/api/cron/contact-email", {
          headers: { authorization: `Bearer ${secret}` },
        }),
      );
      assert.equal(duringBackoffRes.status, 200);
      assert.deepEqual(await duringBackoffRes.json(), { claimed: 0, succeeded: 0 });

      // Once backoff window opens, next cron sweep delivers cleanly.
      await client.query(`update outbox_event set available_at = now() - interval '1 second' where id = $1`, [flakyOutboxId]);
      const retrySuccessRes = await GET(
        new Request("https://anei.example/api/cron/contact-email", {
          headers: { authorization: `Bearer ${secret}` },
        }),
      );
      assert.equal(retrySuccessRes.status, 200);
      assert.deepEqual(await retrySuccessRes.json(), { claimed: 1, succeeded: 1 });

      const flakyDeliveries = smtp.deliveries.filter((d) => d.recipient === emailFlaky);
      assert.equal(flakyDeliveries.length, 1);
    } finally {
      await client.query(`delete from outbox_event where aggregate_id = any($1)`, [createdContactIds]).catch(() => {});
      await client.query(`delete from contact_messages where id = any($1)`, [createdContactIds]).catch(() => {});
      await client.end().catch(() => {});
      await smtp.close();

      for (const [key, val] of Object.entries(prevEnv)) {
        if (val === undefined) delete process.env[key];
        else process.env[key] = val;
      }
    }
  },
);
