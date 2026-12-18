export type SentryScrubbableHeaders =
  | Record<string, string | string[] | undefined>
  | Array<[string, string]>;

export type SentryScrubbableBreadcrumb = {
  type?: string;
  category?: string;
  message?: string;
  data?: Record<string, unknown>;
  [key: string]: unknown;
};

export type SentryScrubbableEvent = {
  message?: string;
  transaction?: string;
  user?: Record<string, unknown>;
  request?: {
    url?: string;
    method?: string;
    headers?: SentryScrubbableHeaders;
    query_string?: unknown;
    cookies?: unknown;
    data?: unknown;
    env?: unknown;
    [key: string]: unknown;
  };
  logentry?: {
    message?: string;
    formatted?: string;
    params?: unknown[];
    [key: string]: unknown;
  };
  exception?: {
    values?: Array<{
      type?: string;
      value?: string;
      stacktrace?: {
        frames?: Array<{
          filename?: string;
          abs_path?: string;
          vars?: Record<string, unknown>;
          [key: string]: unknown;
        }>;
        [key: string]: unknown;
      };
      [key: string]: unknown;
    }>;
  };
  breadcrumbs?: SentryScrubbableBreadcrumb[] | { values?: SentryScrubbableBreadcrumb[] };
  contexts?: Record<string, unknown>;
  extra?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  [key: string]: unknown;
};

const SENSITIVE_KEY_RE =
  /password|secret|token|authorization|proxy[-_]?authorization|cookie|set[-_]?cookie|api[-_]?key|refresh|access|otp|bearer|credential|passcode|meeting[-_]?url|session[-_]?id|query[-_]?string|raw[-_]?body|request[-_]?body|form[-_]?data|^body$|^payload$/i;

const SENSITIVE_HEADER_RE =
  /cookie|set-cookie|authorization|proxy-authorization|x-api-key|x-auth-token|x-cron-secret|x-service-token|x-anei-service-token|x-csrf-token|x-forwarded-for|x-real-ip|forwarded|token|secret|session/i;

const EMAIL_KEY_RE = /^(?:.*[-_])?(?:email|e[-_]?mail|recipient|recipients)(?:[-_].*)?$/i;
const EMAIL_META_SUFFIX_RE = /(?:count|enabled|verified|configured|required)$/i;

const PHONE_KEY_RE = /(?:phone|tel|telephone|mobile|whatsapp|gsm|fax|msisdn)/i;

const EMAIL_VALUE_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const TEL_URI_RE = /tel:\+?[0-9][0-9\s().-]{5,20}/gi;
const INTL_PLUS_PHONE_RE = /(?<![A-Za-z0-9_])\+\d[\d\s().-]{6,18}\d(?![A-Za-z0-9_])/g;
const INTL_00_PHONE_RE = /(?<![A-Za-z0-9_])00\d{1,3}[\s.-]\d[\d\s().-]{5,15}\d(?![A-Za-z0-9_])/g;
const FORMATTED_LOCAL_PHONE_RE =
  /(?<![A-Za-z0-9_.-])(?:\(\d{2,4}\)\s*|0[1-9][\s.-])\d{2,3}[\s.-]\d{2,3}(?:[\s.-]\d{2,4}){1,2}(?![A-Za-z0-9_.-])/g;
const TUNISIAN_SPACED_PHONE_RE =
  /(?<![\d.-])[24579]\d[\s.-]\d{3}[\s.-]\d{3}(?![\d.-])/g;
const LABELED_PHONE_RE =
  /((?:phone|tel|t[eé]l|mobile|whatsapp|gsm|fax|num[eé]ro)\s*[:=]\s*)\+?\d[\d\s().-]{6,18}\d/gi;

const URL_QUERY_RE = /((?:https?:\/\/|(?<![A-Za-z0-9_.:/])\/)[^\s"'<>?#]+)\?[^\s"'<>#]+/g;
const QUERY_SECRET_RE =
  /([?&]|\b)((?:token|code|verification|secret|key|access_token|refresh_token|auth|passcode)=)([^&\s]+)/gi;
const BEARER_RE = /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const BASIC_RE = /Basic\s+[A-Za-z0-9+/=]+/gi;
const COOKIE_HEADER_LINE_RE = /((?:set-)?cookie\s*[:=]\s*)[^\r\n;]+(?:;[^\r\n]*)?/gi;

export function resolveSentryDsn(raw: string | undefined | null): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    if (!parsed.hostname) return undefined;
    return trimmed;
  } catch {
    return undefined;
  }
}

export function getSentryOrigin(rawDsn: string | undefined | null): string | undefined {
  const dsn = resolveSentryDsn(rawDsn);
  if (!dsn) return undefined;
  try {
    return new URL(dsn).origin;
  } catch {
    return undefined;
  }
}

export function stripUrlQuery(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return trimmed;
  const hashIdx = trimmed.indexOf("#");
  const withoutHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  const qIdx = withoutHash.indexOf("?");
  return qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash;
}

export function scrubString(value: string): string {
  let out = value
    .replace(URL_QUERY_RE, "$1")
    .replace(QUERY_SECRET_RE, "$1$2[REDACTED]")
    .replace(BEARER_RE, "Bearer [REDACTED]")
    .replace(BASIC_RE, "Basic [REDACTED]")
    .replace(COOKIE_HEADER_LINE_RE, "$1[REDACTED]")
    .replace(EMAIL_VALUE_RE, "[REDACTED_EMAIL]")
    .replace(TEL_URI_RE, "tel:[REDACTED_PHONE]")
    .replace(LABELED_PHONE_RE, "$1[REDACTED_PHONE]")
    .replace(INTL_PLUS_PHONE_RE, "[REDACTED_PHONE]")
    .replace(INTL_00_PHONE_RE, "[REDACTED_PHONE]")
    .replace(FORMATTED_LOCAL_PHONE_RE, "[REDACTED_PHONE]")
    .replace(TUNISIAN_SPACED_PHONE_RE, "[REDACTED_PHONE]");

  if (out.length > 4_000) {
    out = `${out.slice(0, 4_000)}…`;
  }
  return out;
}

function isSensitiveEmailKey(key: string, entry: unknown): boolean {
  if (!EMAIL_KEY_RE.test(key) || EMAIL_META_SUFFIX_RE.test(key)) return false;
  return typeof entry === "string" || Array.isArray(entry) || (typeof entry === "object" && entry !== null);
}

function isSensitivePhoneKey(key: string, entry: unknown): boolean {
  if (!PHONE_KEY_RE.test(key)) return false;
  return typeof entry === "string" || typeof entry === "number" || Array.isArray(entry);
}

export function scrubUnknown(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return scrubString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: scrubString(value.message),
      stack: value.stack ? scrubString(value.stack) : undefined,
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => scrubUnknown(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        out[key] = "[REDACTED]";
      } else if (isSensitiveEmailKey(key, entry)) {
        out[key] = "[REDACTED_EMAIL]";
      } else if (isSensitivePhoneKey(key, entry)) {
        out[key] = "[REDACTED_PHONE]";
      } else {
        out[key] = scrubUnknown(entry, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

function scrubHeaders(headers: SentryScrubbableHeaders): SentryScrubbableHeaders {
  if (Array.isArray(headers)) {
    return headers
      .filter(([name]) => !SENSITIVE_HEADER_RE.test(name))
      .map(([name, val]): [string, string] => [name, scrubString(val)]);
  }
  const clean: Record<string, string | string[] | undefined> = {};
  for (const [name, val] of Object.entries(headers)) {
    if (SENSITIVE_HEADER_RE.test(name) || val === undefined) continue;
    clean[name] = Array.isArray(val) ? val.map(scrubString) : scrubString(val);
  }
  return clean;
}

export function scrubSentryBreadcrumb<T extends SentryScrubbableBreadcrumb>(breadcrumb: T): T {
  const next = { ...breadcrumb };
  if (typeof next.message === "string") {
    next.message = scrubString(next.message);
  }
  if (next.data && typeof next.data === "object") {
    const scrubbedData = scrubUnknown(next.data) as Record<string, unknown>;
    for (const urlKey of ["url", "from", "to", "href"]) {
      if (typeof scrubbedData[urlKey] === "string") {
        scrubbedData[urlKey] = scrubString(stripUrlQuery(scrubbedData[urlKey] as string));
      }
    }
    delete scrubbedData.requestBody;
    delete scrubbedData.responseBody;
    delete scrubbedData.query;
    next.data = scrubbedData;
  }
  return next;
}

export function scrubSentryEvent<T extends SentryScrubbableEvent>(event: T): T {
  const next: T = { ...event };

  // Never forward user PII (email, IP, username, phone) for children and families.
  delete next.user;

  if (typeof next.message === "string") {
    next.message = scrubString(next.message);
  }
  if (typeof next.transaction === "string") {
    next.transaction = scrubString(stripUrlQuery(next.transaction));
  }

  if (next.logentry) {
    next.logentry = {
      ...next.logentry,
      message: typeof next.logentry.message === "string" ? scrubString(next.logentry.message) : next.logentry.message,
      formatted:
        typeof next.logentry.formatted === "string" ? scrubString(next.logentry.formatted) : next.logentry.formatted,
      params: Array.isArray(next.logentry.params)
        ? (scrubUnknown(next.logentry.params) as unknown[])
        : next.logentry.params,
    };
  }

  if (next.request) {
    const req = { ...next.request };
    delete req.cookies;
    delete req.data;
    delete req.query_string;
    delete req.env;
    if (typeof req.url === "string") {
      req.url = scrubString(stripUrlQuery(req.url));
    }
    if (req.headers) {
      req.headers = scrubHeaders(req.headers);
    }
    next.request = req;
  }

  if (next.exception?.values) {
    next.exception = {
      ...next.exception,
      values: next.exception.values.map((ex) => {
        const cleanEx = { ...ex };
        if (typeof cleanEx.value === "string") {
          cleanEx.value = scrubString(cleanEx.value);
        }
        if (cleanEx.stacktrace?.frames) {
          cleanEx.stacktrace = {
            ...cleanEx.stacktrace,
            frames: cleanEx.stacktrace.frames.map((frame) => {
              const cleanFrame = { ...frame };
              delete cleanFrame.vars;
              if (typeof cleanFrame.abs_path === "string") {
                cleanFrame.abs_path = scrubString(stripUrlQuery(cleanFrame.abs_path));
              }
              if (typeof cleanFrame.filename === "string") {
                cleanFrame.filename = scrubString(stripUrlQuery(cleanFrame.filename));
              }
              return cleanFrame;
            }),
          };
        }
        return cleanEx;
      }),
    };
  }

  if (Array.isArray(next.breadcrumbs)) {
    next.breadcrumbs = next.breadcrumbs.map((b) => scrubSentryBreadcrumb(b));
  } else if (next.breadcrumbs && Array.isArray(next.breadcrumbs.values)) {
    next.breadcrumbs = {
      ...next.breadcrumbs,
      values: next.breadcrumbs.values.map((b) => scrubSentryBreadcrumb(b)),
    };
  }

  if (next.contexts) {
    const contexts = scrubUnknown(next.contexts) as Record<string, unknown>;
    if (contexts.nextjs && typeof contexts.nextjs === "object") {
      const nextjsCtx = { ...(contexts.nextjs as Record<string, unknown>) };
      if (typeof nextjsCtx.request_path === "string") {
        nextjsCtx.request_path = scrubString(stripUrlQuery(nextjsCtx.request_path));
      }
      contexts.nextjs = nextjsCtx;
    }
    if (contexts.trace && typeof contexts.trace === "object") {
      const traceCtx = { ...(contexts.trace as Record<string, unknown>) };
      if (traceCtx.data && typeof traceCtx.data === "object") {
        const traceData = { ...(traceCtx.data as Record<string, unknown>) };
        delete traceData["http.query"];
        delete traceData["url.query"];
        delete traceData["http.request.body"];
        for (const key of ["url.full", "http.url", "http.target"]) {
          if (typeof traceData[key] === "string") {
            traceData[key] = scrubString(stripUrlQuery(traceData[key] as string));
          }
        }
        traceCtx.data = traceData;
      }
      contexts.trace = traceCtx;
    }
    next.contexts = contexts;
  }

  if (next.extra) {
    next.extra = scrubUnknown(next.extra) as Record<string, unknown>;
  }

  if (next.tags) {
    next.tags = scrubUnknown(next.tags) as Record<string, unknown>;
  }

  return next;
}
