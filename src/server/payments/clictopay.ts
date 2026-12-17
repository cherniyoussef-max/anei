import { clictopayConfigured, env } from "@/server/env";
import type {
  CheckoutRequest,
  CheckoutSession,
  PaymentGateway,
  RefundResult,
  VerificationResult,
} from "./types";
import { PaymentConfigurationError, PaymentProviderTimeoutError } from "./types";

const CLICTOPAY_TIMEOUT_MS = 10_000;
const TND_ISO_CURRENCY = "788";

// BPC/RBS gateway family orderStatus codes — confirm with SMT manual when the merchant contract arrives.
export const CLICTOPAY_ORDER_STATUS = {
  REGISTERED: 0,
  PRE_AUTHORIZED: 1,
  DEPOSITED_PAID: 2,
  REVERSED: 3,
  REFUNDED: 4,
  ACS_AUTH_INITIATED: 5,
  DECLINED: 6,
} as const;

type ClicToPayRegisterResponse = {
  orderId?: string;
  formUrl?: string;
  errorCode?: string | number;
  errorMessage?: string;
  [key: string]: unknown;
};

type ClicToPayStatusResponse = {
  errorCode?: string | number;
  errorMessage?: string;
  orderNumber?: string;
  orderStatus?: number | string;
  actionCode?: number | string;
  actionCodeDescription?: string;
  amount?: number | string;
  currency?: string | number;
  paymentState?: string;
  date?: number | string;
  depositedDate?: number | string;
  [key: string]: unknown;
};

type ClicToPayActionResponse = {
  errorCode?: string | number;
  errorMessage?: string;
  [key: string]: unknown;
};

const SAFE_RAW_KEYS = [
  "errorCode",
  "errorMessage",
  "orderStatus",
  "actionCode",
  "actionCodeDescription",
  "amount",
  "currency",
  "orderNumber",
  "paymentState",
  "date",
  "depositedDate",
] as const;

export function sanitizeClicToPayRaw(payload: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const key of SAFE_RAW_KEYS) {
    if (payload[key] !== undefined && payload[key] !== null) {
      safe[key] = payload[key];
    }
  }
  return safe;
}

function normalizeBaseUrl(baseUrl: string) {
  return baseUrl.replace(/\/+$/, "");
}

function resolveReturnBaseUrl() {
  return normalizeBaseUrl(env.CLICTOPAY_RETURN_BASE_URL ?? env.APP_URL);
}

function getCredentials() {
  if (!clictopayConfigured || !env.CLICTOPAY_USERNAME || !env.CLICTOPAY_PASSWORD) {
    throw new PaymentConfigurationError("ClicToPay credentials are not configured.");
  }
  return {
    userName: env.CLICTOPAY_USERNAME,
    password: env.CLICTOPAY_PASSWORD,
    baseUrl: normalizeBaseUrl(env.CLICTOPAY_BASE_URL),
  };
}

export const CLICTOPAY_MIN_SESSION_TIMEOUT_SECS = 60;
export const CLICTOPAY_MAX_SESSION_TIMEOUT_SECS = 1200;

export function computeBookingSessionTimeoutSecs(
  holdExpiresAt: Date | string | null | undefined,
  now: Date = new Date(),
): number | undefined {
  if (!holdExpiresAt) return undefined;
  const expiresMs =
    holdExpiresAt instanceof Date ? holdExpiresAt.getTime() : new Date(holdExpiresAt).getTime();
  if (!Number.isFinite(expiresMs)) return undefined;
  const remainingSecs = Math.ceil((expiresMs - now.getTime()) / 1000);
  return Math.min(
    CLICTOPAY_MAX_SESSION_TIMEOUT_SECS,
    Math.max(CLICTOPAY_MIN_SESSION_TIMEOUT_SECS, remainingSecs),
  );
}

export function buildClicToPayRegisterParams(
  request: CheckoutRequest,
  credentials: { userName: string; password: string },
  returnBaseUrl: string,
): URLSearchParams {
  if (!Number.isSafeInteger(request.amountMillimes) || request.amountMillimes <= 0) {
    throw new Error("INVALID_PAYMENT_AMOUNT");
  }
  const base = normalizeBaseUrl(returnBaseUrl);
  const returnUrl = new URL("/api/payments/clictopay/return", base);
  returnUrl.searchParams.set("order", request.orderId);
  returnUrl.searchParams.set("locale", request.locale);

  const description = (request.description ?? `ANEI Order ${request.orderId.slice(0, 8)}`).slice(0, 255);

  const params = new URLSearchParams({
    userName: credentials.userName,
    password: credentials.password,
    orderNumber: request.orderId,
    amount: String(request.amountMillimes),
    currency: TND_ISO_CURRENCY,
    returnUrl: returnUrl.toString(),
    failUrl: returnUrl.toString(),
    language: request.locale,
    description,
  });

  if (typeof request.sessionTimeoutSecs === "number") {
    if (!Number.isSafeInteger(request.sessionTimeoutSecs) || request.sessionTimeoutSecs <= 0) {
      throw new Error("INVALID_SESSION_TIMEOUT");
    }
    params.set("sessionTimeoutSecs", String(request.sessionTimeoutSecs));
  }

  return params;
}

function parseFiniteInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number.parseInt(value.trim(), 10);
  return undefined;
}

export function mapClicToPayVerification(
  externalPaymentId: string,
  payload: ClicToPayStatusResponse,
): VerificationResult {
  const orderStatus = parseFiniteInt(payload.orderStatus);
  const actionCode = parseFiniteInt(payload.actionCode);
  const amountMillimes = parseFiniteInt(payload.amount);
  const merchantReference = typeof payload.orderNumber === "string" && payload.orderNumber.trim()
    ? payload.orderNumber.trim()
    : undefined;
  const currency =
    typeof payload.currency === "number"
      ? String(payload.currency)
      : typeof payload.currency === "string" && payload.currency.trim()
        ? payload.currency.trim()
        : undefined;
  const currencyOk = currency === TND_ISO_CURRENCY;
  const amountPresent = amountMillimes !== undefined && amountMillimes > 0;

  let status: VerificationResult["status"] = "pending";
  let failureReason: string | undefined;
  if (orderStatus === CLICTOPAY_ORDER_STATUS.DEPOSITED_PAID) {
    const actionOk = actionCode === undefined || actionCode === 0;
    if (!amountPresent || !currencyOk) {
      status = "failed";
      failureReason = "AMOUNT_UNVERIFIED";
    } else if (!actionOk) {
      status = "failed";
      failureReason = "ACTION_CODE_DECLINED";
    } else {
      status = "paid";
    }
  } else if (
    orderStatus === CLICTOPAY_ORDER_STATUS.REVERSED ||
    orderStatus === CLICTOPAY_ORDER_STATUS.REFUNDED ||
    orderStatus === CLICTOPAY_ORDER_STATUS.DECLINED
  ) {
    status = "failed";
  } else if (
    orderStatus === CLICTOPAY_ORDER_STATUS.REGISTERED ||
    orderStatus === CLICTOPAY_ORDER_STATUS.PRE_AUTHORIZED ||
    orderStatus === CLICTOPAY_ORDER_STATUS.ACS_AUTH_INITIATED
  ) {
    status = "pending";
  }

  return {
    status,
    externalPaymentId,
    amountMillimes,
    currency,
    merchantReference,
    ...(failureReason ? { failureReason } : {}),
    raw: sanitizeClicToPayRaw(payload),
  };
}

function isClicToPayErrorCodeOk(errorCode: string | number | undefined): boolean {
  return errorCode === undefined || errorCode === 0 || errorCode === "0";
}

function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: string; code?: string; message?: string; cause?: unknown };
  if (
    err.name === "TimeoutError" ||
    err.name === "AbortError" ||
    err.code === "ETIMEDOUT" ||
    err.code === "UND_ERR_CONNECT_TIMEOUT" ||
    err.code === "UND_ERR_BODY_TIMEOUT" ||
    err.code === "UND_ERR_HEADERS_TIMEOUT"
  ) {
    return true;
  }
  if (typeof err.message === "string" && /\btime(?:d\s*)?out\b|aborted due to timeout/i.test(err.message)) {
    return true;
  }
  return err.cause ? isTimeoutError(err.cause) : false;
}

async function postForm<T extends Record<string, unknown>>(
  url: string,
  params: URLSearchParams,
): Promise<{ status: number; ok: boolean; payload: T }> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString(),
      cache: "no-store",
      signal: AbortSignal.timeout(CLICTOPAY_TIMEOUT_MS),
    });
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new PaymentProviderTimeoutError("ClicToPay request timed out.", { cause: error });
    }
    throw error;
  }
  if (response.status === 504) {
    throw new PaymentProviderTimeoutError("ClicToPay gateway timeout (504).");
  }
  const payload = (await response.json().catch(() => ({}))) as T;
  return { status: response.status, ok: response.ok, payload };
}

export async function reverseClicToPayOrder(externalPaymentId: string): Promise<{ reversed: boolean; raw: Record<string, unknown> }> {
  const { userName, password, baseUrl } = getCredentials();
  const { ok, status, payload } = await postForm<ClicToPayActionResponse>(
    `${baseUrl}/reverse.do`,
    new URLSearchParams({ userName, password, orderId: externalPaymentId }),
  );
  if (!ok || !isClicToPayErrorCodeOk(payload.errorCode)) {
    throw new Error(`ClicToPay reverse failed (${status}, code=${String(payload.errorCode ?? "unknown")}).`);
  }
  return { reversed: true, raw: sanitizeClicToPayRaw(payload) };
}

export const clictopayGateway: PaymentGateway = {
  name: "clictopay",
  isConfigured: () => clictopayConfigured,

  async createCheckout(request: CheckoutRequest): Promise<CheckoutSession> {
    const { userName, password, baseUrl } = getCredentials();

    if (request.existingExternalPaymentId && request.existingCheckoutUrl) {
      try {
        const existing = await this.verify(request.existingExternalPaymentId);
        if (existing.status === "pending") {
          return {
            provider: "clictopay",
            externalPaymentId: request.existingExternalPaymentId,
            checkoutUrl: request.existingCheckoutUrl,
            raw: { ...(existing.raw ?? {}), reusedExisting: true },
          };
        }
      } catch {
        // If checking the prior ClicToPay reference fails, proceed to register cleanly.
      }
    }

    const params = buildClicToPayRegisterParams(
      request,
      { userName, password },
      resolveReturnBaseUrl(),
    );

    const { ok, status, payload } = await postForm<ClicToPayRegisterResponse>(
      `${baseUrl}/register.do`,
      params,
    );

    if (
      !ok ||
      !isClicToPayErrorCodeOk(payload.errorCode) ||
      typeof payload.orderId !== "string" ||
      !payload.orderId ||
      typeof payload.formUrl !== "string" ||
      !payload.formUrl
    ) {
      throw new Error(
        `ClicToPay checkout creation failed (${status}, code=${String(payload.errorCode ?? "unknown")}).`,
      );
    }

    return {
      provider: "clictopay",
      externalPaymentId: payload.orderId,
      checkoutUrl: payload.formUrl,
      raw: sanitizeClicToPayRaw(payload),
    };
  },

  async verify(externalPaymentId: string): Promise<VerificationResult> {
    const { userName, password, baseUrl } = getCredentials();
    const { ok, status, payload } = await postForm<ClicToPayStatusResponse>(
      `${baseUrl}/getOrderStatusExtended.do`,
      new URLSearchParams({
        userName,
        password,
        orderId: externalPaymentId,
      }),
    );

    if (!ok || (!isClicToPayErrorCodeOk(payload.errorCode) && payload.orderStatus === undefined)) {
      throw new Error(
        `ClicToPay verification failed (${status}, code=${String(payload.errorCode ?? "unknown")}).`,
      );
    }

    return mapClicToPayVerification(externalPaymentId, payload);
  },

  async refund(externalPaymentId: string, amountMillimes: number): Promise<RefundResult> {
    if (!Number.isSafeInteger(amountMillimes) || amountMillimes <= 0) {
      throw new Error("INVALID_REFUND_AMOUNT");
    }
    const { userName, password, baseUrl } = getCredentials();
    const { ok, status, payload } = await postForm<ClicToPayActionResponse>(
      `${baseUrl}/refund.do`,
      new URLSearchParams({
        userName,
        password,
        orderId: externalPaymentId,
        amount: String(amountMillimes),
      }),
    );

    if (!ok || !isClicToPayErrorCodeOk(payload.errorCode)) {
      throw new Error(
        `ClicToPay refund failed (${status}, code=${String(payload.errorCode ?? "unknown")}).`,
      );
    }

    return {
      refunded: true,
      amountMillimes,
      raw: sanitizeClicToPayRaw(payload),
    };
  },
};
