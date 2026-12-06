import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { GET } from "@/app/api/cron/contact-email/route";

test("cron/contact-email: .env.example documents CRON_SECRET", async () => {
  const envExample = await readFile(".env.example", "utf8");
  assert.match(envExample, /^CRON_SECRET=/m);
});

test("cron/contact-email: fails closed with 401 when CRON_SECRET is unset or mismatched", async () => {
  const previousSecret = process.env.CRON_SECRET;

  try {
    delete process.env.CRON_SECRET;
    const unsetRes = await GET(
      new Request("https://anei.example/api/cron/contact-email", {
        headers: { authorization: "Bearer anything" },
      }),
    );
    assert.equal(unsetRes.status, 401);

    process.env.CRON_SECRET = "super-secret-cron-token-123456";

    const missingAuthRes = await GET(new Request("https://anei.example/api/cron/contact-email"));
    assert.equal(missingAuthRes.status, 401);

    const wrongAuthRes = await GET(
      new Request("https://anei.example/api/cron/contact-email", {
        headers: { authorization: "Bearer wrong-token" },
      }),
    );
    assert.equal(wrongAuthRes.status, 401);
  } finally {
    if (previousSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = previousSecret;
    }
  }
});
