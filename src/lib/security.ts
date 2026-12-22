import crypto from "crypto";
export { sanitizeHttpUrl } from "@/lib/normalize";

export function verifyCronSecret(request: Request): boolean {
  const expected = process.env.CRON_SECRET?.trim() || process.env.ADMIN_SECRET?.trim();
  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!expected || !token) return false;
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Constant-time admin secret verification using SHA-256 digests.
 * Safe against UTF-8 multi-byte length mismatches and timing/length leakage.
 */
export function verifyAdminSecret(request: Request): boolean {
  const configured = process.env.ADMIN_SECRET?.trim();
  if (!configured) return false;

  const authHeader = request.headers.get("authorization") ?? "";
  const provided =
    request.headers.get("x-admin-secret")?.trim() ||
    (authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "");

  if (!provided) return false;

  const expectedDigest = crypto
    .createHash("sha256")
    .update(configured, "utf8")
    .digest();
  const providedDigest = crypto
    .createHash("sha256")
    .update(provided, "utf8")
    .digest();

  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

/**
 * Prefer Vercel's non-spoofable edge IP header (`x-vercel-forwarded-for`)
 * before falling back to generic proxy headers.
 */
export function getClientIp(request: Request): string {
  const vercelForwarded = request.headers.get("x-vercel-forwarded-for");
  if (vercelForwarded) {
    const first = vercelForwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return "unknown";
}

/**
 * Canonicalize an email address for rate-limiting keys so Gmail `+alias`
 * and dot tricks (e.g. `u.s.e.r+1@gmail.com`) share one bucket.
 * Always deliver emails to the user's exact entered address; use this only for rate limits.
 */
export function canonicalizeEmailForRateLimit(email: string): string {
  const normalized = email.trim().toLowerCase();
  const atIndex = normalized.lastIndexOf("@");
  if (atIndex <= 0) return normalized;

  let local = normalized.slice(0, atIndex);
  let domain = normalized.slice(atIndex + 1);

  if (domain === "googlemail.com") {
    domain = "gmail.com";
  }

  if (domain === "gmail.com") {
    const plusIndex = local.indexOf("+");
    if (plusIndex !== -1) {
      local = local.slice(0, plusIndex);
    }
    local = local.replace(/\./g, "");
  }

  return `${local}@${domain}`;
}

export function hashIdentifier(prefix: string, value: string): string {
  const digest = crypto
    .createHash("sha256")
    .update(value.trim().toLowerCase(), "utf8")
    .digest("hex")
    .slice(0, 32);
  return `${prefix}:${digest}`;
}

const AUTOMATED_SCANNER_UA_RE =
  /\b(mail-tester|proofpoint|barracuda|mimecast|fireeye|fortiguard|messagelabs|sophos|spamassassin|safelinks|urldefense|linkchecker|headlesschrome|phantomjs|slimerjs|curl|wget|python-requests|python-urllib|go-http-client|libwww-perl|okhttp|axios|node-fetch|slackbot|discordbot|telegrambot|twitterbot|facebookexternalhit|googlebot|bingbot|yandexbot|baiduspider|duckduckbot)\b/i;

/**
 * Detect automated email link-scanners (Outlook Safe Links, Proofpoint,
 * mail-tester, link previewers, and prefetchers) so GET confirmation or
 * unsubscribe links aren't accidentally triggered before a human clicks them.
 */
export function isAutomatedEmailLinkScanner(request: Request): boolean {
  const purpose = (
    request.headers.get("sec-purpose") ||
    request.headers.get("purpose") ||
    request.headers.get("x-purpose") ||
    request.headers.get("x-moz") ||
    ""
  ).toLowerCase();
  if (purpose.includes("prefetch") || purpose.includes("preview")) {
    return true;
  }

  const ua = request.headers.get("user-agent")?.trim() ?? "";
  if (!ua) return true;

  return AUTOMATED_SCANNER_UA_RE.test(ua);
}
