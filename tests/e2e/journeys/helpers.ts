import fs from "node:fs";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { reportScreenshotDir } from "../fixtures/report-dir";

export const MAILPIT_URL = process.env.ANEI_MAILPIT_URL?.trim() || "http://127.0.0.1:8025";
export const REPORT_SCREENSHOT_DIR = reportScreenshotDir("21-qa-journeys");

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

export function parseDisplayedDtAmount(text: string): number {
  const match = text.match(/([\d.,]+)\s*(?:د\.ت|DT|TND)/i);
  if (!match?.[1]) return 0;
  return Number.parseFloat(match[1].replace(",", "."));
}

export type Round5SpecialistHoldOptions = {
  locale: "fr" | "ar";
  modality: "IN_PERSON" | "ONLINE";
  childName: string;
  childNeeds: string;
  parentPhone: string;
  expectedTotalTnd: number;
  expectedFeeText?: string;
  linkedChildId?: string;
  pickTime?: "first" | "last";
  viewportWidth: number;
};

export async function createSpecialistBookingHoldViaUi(
  page: Page,
  options: Round5SpecialistHoldOptions,
): Promise<{ bookingId: string; pickedTime: string; buttonAmount: number }> {
  const {
    locale,
    modality,
    childName,
    childNeeds,
    parentPhone,
    expectedTotalTnd,
    expectedFeeText,
    linkedChildId,
    pickTime = "first",
    viewportWidth,
  } = options;
  const ar = locale === "ar";
  const formatRegex =
    modality === "ONLINE"
      ? ar
        ? /عن بعد/
        : /En ligne/i
      : ar
        ? /على عين المكان/
        : /Sur place/i;

  let buttonAmount = 0;
  let pickedTime = "";

  if (viewportWidth >= 1024) {
    const widget = page.locator(".specialist-booking-widget");
    const modeBtn = widget.getByRole("button", { name: formatRegex });
    await modeBtn.click();
    if (expectedFeeText) {
      await expect(modeBtn).toContainText(expectedFeeText);
    }

    const enabledDay = widget.locator(".anei-avs-date-options button:enabled").first();
    await enabledDay.click();
    const timeOptions = widget.locator(".anei-avs-time-options button");
    const timeBtn = pickTime === "last" ? timeOptions.last() : timeOptions.first();
    pickedTime = (await timeBtn.innerText()).trim();
    await timeBtn.click();

    const desktopCta = widget.getByTestId("booking-desktop-cta");
    await expect(desktopCta).toBeVisible();
    const ctaText = await desktopCta.innerText();
    buttonAmount = parseDisplayedDtAmount(ctaText);
    expect(buttonAmount).toBe(expectedTotalTnd);
    await desktopCta.click();
  } else {
    const stickyBar = page.getByTestId("booking-sticky-bar");
    await expect(stickyBar).toBeVisible();
    await stickyBar.getByRole("button").click();

    const sheet = page.getByRole("dialog");
    await expect(sheet.getByTestId("booking-step-format")).toBeVisible();
    const modeBtn = sheet.getByRole("button", { name: formatRegex });
    if (expectedFeeText) {
      await expect(modeBtn).toContainText(expectedFeeText);
    }
    await modeBtn.click();
    await sheet.getByTestId("booking-next-btn").click();

    await expect(sheet.getByTestId("booking-step-day")).toBeVisible();
    await sheet.getByTestId("booking-step-day").locator("button:enabled").first().click();
    await sheet.getByTestId("booking-next-btn").click();

    await expect(sheet.getByTestId("booking-step-time")).toBeVisible();
    const timeButtons = sheet.getByTestId("booking-step-time").getByRole("button");
    const chosenBtn = pickTime === "last" ? timeButtons.last() : timeButtons.first();
    pickedTime = (await chosenBtn.innerText()).trim();
    await chosenBtn.click();
    await sheet.getByTestId("booking-next-btn").click();
  }

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("booking-step-child")).toBeVisible({ timeout: 15_000 });
  if (linkedChildId) {
    await dialog.getByTestId(`child-preset-${linkedChildId}`).click();
  } else {
    await dialog.locator("#avs-booking-child-name").fill(childName);
  }
  await dialog.locator("#avs-booking-child-needs").fill(childNeeds);
  await dialog.getByTestId("booking-next-btn").click();

  await expect(dialog.getByTestId("booking-step-pay")).toBeVisible();
  await expect(dialog.getByTestId("booking-hold-countdown")).toBeVisible();
  const paySubmit = dialog.getByTestId("booking-pay-submit");
  const payBtnText = await paySubmit.innerText();
  const payBtnAmount = parseDisplayedDtAmount(payBtnText);
  expect(payBtnAmount).toBe(expectedTotalTnd);
  if (buttonAmount === 0) {
    buttonAmount = payBtnAmount;
  }

  await dialog.locator("#avs-booking-parent-phone").fill(parentPhone);

  const bookingRespPromise = page.waitForResponse(
    (res) => res.url().endsWith("/api/avs/bookings") && res.request().method() === "POST",
    { timeout: 15_000 },
  );
  await paySubmit.click();
  const bookingResp = await bookingRespPromise;
  expect(bookingResp.status()).toBe(201);
  const bookingJson = (await bookingResp.json()) as {
    booking: { id: string; status: string; holdExpiresAt: string | null };
  };
  expect(bookingJson.booking.status).toBe("AWAITING_PAYMENT");
  expect(bookingJson.booking.holdExpiresAt).not.toBeNull();

  await page.waitForURL(/\/payment\/merchants\/clictopay\/pay/, { timeout: 20_000 });
  const clictopayText = await page.locator("body").innerText();
  const clictopayAmount = parseDisplayedDtAmount(clictopayText);
  expect(clictopayAmount).toBe(expectedTotalTnd);

  return { bookingId: bookingJson.booking.id, pickedTime, buttonAmount };
}

export async function completeFakeClicToPayBookingCheckout(
  page: Page,
  locale: "fr" | "ar",
  action: "pay" | "decline" = "pay",
) {
  const ar = locale === "ar";
  if (action === "decline") {
    await page.getByTestId("fake-clictopay-decline").click();
    await page.waitForURL(new RegExp(`/${locale}/paiement/echec\\?order=`), { timeout: 20_000 });
    return;
  }
  await page.getByTestId("fake-clictopay-pay").click();
  await page.waitForURL(new RegExp(`/${locale}/paiement/succes\\?order=`), { timeout: 20_000 });
  await expect(
    page.getByRole("heading", { name: ar ? "تم تأكيد دفع الموعد" : "Paiement du rendez-vous confirmé" }),
  ).toBeVisible();
}

export async function assertSpecialistCannotConfirmBeforePayment(
  specPage: Page,
  origin: string,
  locale: "fr" | "ar",
  bookingId: string,
) {
  const ar = locale === "ar";
  await specPage.goto(`/${locale}/specialist/consultations`);
  await expect(
    specPage.getByRole("link", { name: ar ? /طلب موعد جديد/ : /Nouvelle demande de rendez-vous/ }),
  ).toHaveCount(0);
  await expect(specPage.getByText(ar ? "في انتظار تأكيدكم" : "En attente de confirmation")).toHaveCount(0);
  await expect(
    specPage.getByRole("button", { name: ar ? "تأكيد الموعد" : "Confirmer ce rendez-vous" }),
  ).toHaveCount(0);

  const rejectedConfirm = await specPage.request.patch(`/api/practitioner/bookings/${bookingId}`, {
    headers: { origin },
    data: { action: "CONFIRM" },
  });
  expect(rejectedConfirm.status()).toBe(409);
}

