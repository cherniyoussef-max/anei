const CONTROL_OR_WHITESPACE_REGEX = /[\u0000-\u001F\u007F\s]/;
const VALID_HOSTNAME_REGEX = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const SAFE_RELATIVE_MEDIA_PREFIXES = ["/api/storage/files/", "/demo/", "/media/"] as const;
const LOCAL_UPLOAD_ENDPOINTS = new Set([
  "/api/storage/chunked-upload",
  "/api/admin/media/local-upload",
  "/api/admin/media/mock-stream-upload",
]);

/**
 * Matches a normalized lowercase hostname strictly by exact domain or label-boundary subdomain.
 * Rejects suffix/substring lookalikes like `allowed.example.attacker.test` or `attacker-allowed.example`.
 */
export function matchesAllowedDomain(hostname: string, baseDomain: string): boolean {
  const host = hostname.toLowerCase();
  const base = baseDomain.toLowerCase();
  return host === base || host.endsWith(`.${base}`);
}

export function parseStrictHttpsUrl(
  rawUrl: string | null | undefined,
  options?: { allowedPorts?: readonly string[] },
): URL | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || CONTROL_OR_WHITESPACE_REGEX.test(trimmed) || trimmed.includes("\\")) {
    return null;
  }

  const schemeEnd = trimmed.indexOf("://");
  if (schemeEnd <= 0) return null;
  const rawAuthority = trimmed.slice(schemeEnd + 3).split(/[/?#]/, 1)[0] ?? "";
  if (!rawAuthority || rawAuthority.includes("%") || rawAuthority.includes("@")) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;

  const allowedPorts = options?.allowedPorts ?? ["", "443"];
  if (!allowedPorts.includes(parsed.port)) return null;

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname.endsWith(".") || hostname.includes("%")) return null;
  if (!VALID_HOSTNAME_REGEX.test(hostname)) return null;

  return parsed;
}

export function sanitizeRelativeMediaPath(rawPath: string | null | undefined): string | null {
  if (!rawPath || typeof rawPath !== "string") return null;
  const trimmed = rawPath.trim();
  if (!trimmed || CONTROL_OR_WHITESPACE_REGEX.test(trimmed) || trimmed.includes("\\")) {
    return null;
  }
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, "https://anei.invalid");
  } catch {
    return null;
  }

  // Reject scheme confusion if the base host was overridden
  if (parsed.origin !== "https://anei.invalid") return null;

  const decodedPathname = (() => {
    try {
      return decodeURIComponent(parsed.pathname);
    } catch {
      return "";
    }
  })();

  if (!decodedPathname || decodedPathname.includes("\\")) return null;
  const segments = decodedPathname.split("/");
  if (segments.some((segment) => segment === "." || segment === "..")) {
    return null;
  }

  if (!SAFE_RELATIVE_MEDIA_PREFIXES.some((prefix) => parsed.pathname.startsWith(prefix))) {
    return null;
  }

  return `${parsed.pathname}${parsed.search}`;
}

export function isAllowedCloudflareStreamHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "iframe.videodelivery.net" || host === "videodelivery.net") return true;
  return /^customer-[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflarestream\.com$/.test(host);
}

export function isAllowedCloudflareMediaHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    matchesAllowedDomain(host, "videodelivery.net") ||
    matchesAllowedDomain(host, "cloudflarestream.com")
  );
}

export function sanitizeStreamIframeUrl(rawUrl: string | null | undefined): string | null {
  const parsed = parseStrictHttpsUrl(rawUrl);
  if (!parsed) return null;
  if (!isAllowedCloudflareStreamHost(parsed.hostname)) return null;
  return parsed.toString();
}

export function buildStreamIframeUrl(
  rawUrl: string | null | undefined,
  startSeconds?: number,
): string | null {
  const safe = sanitizeStreamIframeUrl(rawUrl);
  if (!safe) return null;
  const parsed = new URL(safe);
  if (typeof startSeconds === "number" && Number.isFinite(startSeconds) && startSeconds > 0) {
    parsed.searchParams.set("startTime", `${Math.floor(startSeconds)}s`);
  }
  return parsed.toString();
}

export function sanitizeStreamHlsUrl(rawUrl: string | null | undefined): string | null {
  const localPath = sanitizeRelativeMediaPath(rawUrl);
  if (localPath) return localPath;
  const parsed = parseStrictHttpsUrl(rawUrl);
  if (!parsed) return null;
  if (!isAllowedCloudflareMediaHost(parsed.hostname)) return null;
  return parsed.toString();
}

export function sanitizeDirectVideoUrl(rawUrl: string | null | undefined): string | null {
  const localPath = sanitizeRelativeMediaPath(rawUrl);
  if (localPath) return localPath;
  const parsed = parseStrictHttpsUrl(rawUrl);
  if (!parsed) return null;
  return parsed.toString();
}

export function isLocalObjectBlobUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!/^blob:https?:\/\/[^/\s?#\\]+\/[0-9a-f-]{36}$/i.test(trimmed)) return false;
  if (typeof window !== "undefined" && window.location?.origin) {
    return trimmed.startsWith(`blob:${window.location.origin}/`);
  }
  return true;
}

export function sanitizeMediaPreviewUrl(
  rawUrl: string | null | undefined,
  options?: { allowBlob?: boolean; requireCloudflareHost?: boolean },
): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  if (options?.allowBlob && isLocalObjectBlobUrl(rawUrl)) {
    return rawUrl.trim();
  }
  const localPath = sanitizeRelativeMediaPath(rawUrl);
  if (localPath) return localPath;

  const parsed = parseStrictHttpsUrl(rawUrl);
  if (!parsed) return null;
  if (
    options?.requireCloudflareHost &&
    !isAllowedCloudflareMediaHost(parsed.hostname) &&
    !matchesAllowedDomain(parsed.hostname, "imagedelivery.net")
  ) {
    return null;
  }
  return parsed.toString();
}

export function classifyVideoUploadEndpoint(
  rawUrl: string | null | undefined,
  expectedOrigin?: string,
  options?: { allowLoopbackPut?: boolean },
): { kind: "local"; url: string } | { kind: "remote"; url: string } | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || CONTROL_OR_WHITESPACE_REGEX.test(trimmed) || trimmed.includes("\\")) {
    return null;
  }

  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    try {
      const parsed = new URL(trimmed, "https://anei.invalid");
      if (parsed.origin === "https://anei.invalid" && LOCAL_UPLOAD_ENDPOINTS.has(parsed.pathname)) {
        return { kind: "local", url: `${parsed.pathname}${parsed.search}` };
      }
    } catch {
      return null;
    }
    return null;
  }

  const parsedHttps = parseStrictHttpsUrl(trimmed);
  if (!parsedHttps) {
    // Allow explicit same-origin HTTP local dev endpoint or isolated loopback MinIO presigned PUT
    try {
      const parsedActual = new URL(trimmed);
      const isLoopbackHttp =
        parsedActual.protocol === "http:" &&
        !parsedActual.username &&
        !parsedActual.password &&
        (parsedActual.hostname === "localhost" || parsedActual.hostname === "127.0.0.1");
      if (!isLoopbackHttp) return null;

      if (expectedOrigin) {
        const parsedExpected = new URL(expectedOrigin);
        if (
          parsedActual.origin === parsedExpected.origin &&
          LOCAL_UPLOAD_ENDPOINTS.has(parsedActual.pathname)
        ) {
          return { kind: "local", url: `${parsedActual.pathname}${parsedActual.search}` };
        }
      }

      if (options?.allowLoopbackPut && !LOCAL_UPLOAD_ENDPOINTS.has(parsedActual.pathname)) {
        return { kind: "remote", url: parsedActual.toString() };
      }
    } catch {
      return null;
    }
    return null;
  }

  if (expectedOrigin) {
    try {
      const parsedExpected = new URL(expectedOrigin);
      if (parsedHttps.origin === parsedExpected.origin && LOCAL_UPLOAD_ENDPOINTS.has(parsedHttps.pathname)) {
        return { kind: "local", url: `${parsedHttps.pathname}${parsedHttps.search}` };
      }
    } catch {
      // ignore invalid expectedOrigin
    }
  }

  if (
    parsedHttps.hostname === "upload.videodelivery.net" ||
    matchesAllowedDomain(parsedHttps.hostname, "videodelivery.net") ||
    matchesAllowedDomain(parsedHttps.hostname, "cloudflarestream.com") ||
    matchesAllowedDomain(parsedHttps.hostname, "r2.cloudflarestorage.com")
  ) {
    return { kind: "remote", url: parsedHttps.toString() };
  }

  return null;
}

export function clampVideoDurationSeconds(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const rounded = Math.trunc(value);
  if (rounded < 0 || rounded > 86_400) return null;
  return rounded;
}
