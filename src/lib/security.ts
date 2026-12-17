import crypto from "crypto";
export { sanitizeHttpUrl } from "@/lib/normalize";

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
