import fs from "node:fs";
import path from "node:path";
import { expect, type Page } from "@playwright/test";

export const MAILPIT_URL = process.env.ANEI_MAILPIT_URL?.trim() || "http://127.0.0.1:8025";
export const REPORT_SCREENSHOT_DIR = "/home/youssef/Desktop/anei-agents/briefs/reports/21-qa-journeys";

export async function saveJourneyShot(page: Page, filename: string, fullPage = false) {
  const dirs = new Set<string>([REPORT_SCREENSHOT_DIR]);
  if (process.env.ANEI_JOURNEY_SCREENSHOTS?.trim()) {
    dirs.add(process.env.ANEI_JOURNEY_SCREENSHOTS.trim());
  }
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, filename), fullPage });
  }
}

export async function assertNoHorizontalOverflow(page: Page, contextLabel: string) {
  await expect
    .poll(
      async () => {
        const res = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        return res.scrollWidth <= res.innerWidth + 1;
      },
      { timeout: 6_000, message: `Horizontal overflow detected: ${contextLabel}` },
    )
    .toBe(true);
}

export type MailpitMessageDetail = {
  ID: string;
  Subject?: string;
  Text?: string;
  HTML?: string;
};

export async function waitForMailpitMessage(
  recipientEmail: string,
  predicate?: (detail: MailpitMessageDetail) => boolean,
  timeoutMs = 25_000,
): Promise<MailpitMessageDetail> {
  let matched: MailpitMessageDetail | null = null;
  await expect
    .poll(
      async () => {
        const res = await fetch(`${MAILPIT_URL}/api/v1/messages?limit=50`);
        if (!res.ok) return false;
        const data = (await res.json()) as {
          messages?: Array<{
            ID: string;
            To?: Array<{ Address: string }>;
            Created?: string;
          }>;
        };
        const candidates = (data.messages ?? []).filter((m) =>
          m.To?.some((t) => t.Address.toLowerCase() === recipientEmail.toLowerCase()),
        );
        for (const msg of candidates) {
          const detailRes = await fetch(`${MAILPIT_URL}/api/v1/message/${msg.ID}`);
          if (!detailRes.ok) continue;
          const detail = (await detailRes.json()) as MailpitMessageDetail;
          if (!predicate || predicate(detail)) {
            matched = detail;
            return true;
          }
        }
        return false;
      },
      {
        timeout: timeoutMs,
        intervals: [400, 800, 1200],
        message: `Expected Mailpit message for ${recipientEmail}`,
      },
    )
    .toBe(true);

  if (!matched) {
    throw new Error(`Mailpit message not found for ${recipientEmail}`);
  }
  return matched;
}

export async function extractOtpFromMailpit(recipientEmail: string): Promise<string> {
  let otpCode = "";
  await waitForMailpitMessage(recipientEmail, (detail) => {
    const combined = `${detail.Text ?? ""}\n${detail.HTML ?? ""}`;
    if (combined.includes("/api/auth/verify-email")) return false;
    const match = combined.match(/\b(\d{6})\b/);
    if (match?.[1]) {
      otpCode = match[1];
      return true;
    }
    return false;
  });
  return otpCode;
}

export async function extractEmailVerificationUrlFromMailpit(recipientEmail: string): Promise<string> {
  let verifyUrl = "";
  await waitForMailpitMessage(recipientEmail, (detail) => {
    const combined = `${detail.Text ?? ""}\n${detail.HTML ?? ""}`;
    const match = combined.match(/https?:\/\/[^\s"'<>]+\/api\/auth\/verify-email\?[^\s"'<>]+/);
    if (match?.[0]) {
      verifyUrl = match[0].replaceAll("&amp;", "&");
      return true;
    }
    return false;
  });
  return verifyUrl;
}

export async function extractPracticalHoursUrlFromMailpit(recipientEmail: string): Promise<string> {
  let confirmUrl = "";
  await waitForMailpitMessage(recipientEmail, (detail) => {
    const combined = `${detail.Text ?? ""}\n${detail.HTML ?? ""}`;
    const match = combined.match(
      /https?:\/\/[^\s"'<>]+\/heures-pratiques\/confirmer\?token=[A-Za-z0-9_-]+/,
    );
    if (match?.[0]) {
      confirmUrl = match[0].replaceAll("&amp;", "&");
      return true;
    }
    return false;
  });
  return confirmUrl;
}

export function attachRuntimeErrorTracker(page: Page) {
  const errors: string[] = [];
  const onPageError = (err: Error) => errors.push(`pageerror: ${err.message}`);
  const onConsole = (msg: { type: () => string; text: () => string }) => {
    if (msg.type() === "error") {
      errors.push(`console.error: ${msg.text()}`);
    }
  };
  page.on("pageerror", onPageError);
  page.on("console", onConsole);
  return {
    getErrors: () =>
      errors.filter(
        (m) =>
          !m.includes("Applying inline style violates the following Content Security Policy") &&
          !m.includes("A tree hydrated but some attributes of the server rendered HTML didn't match"),
      ),
    clear: () => {
      errors.length = 0;
    },
  };
}
