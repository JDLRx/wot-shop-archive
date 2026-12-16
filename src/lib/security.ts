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

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  return realIp || "unknown";
}

export function hashIdentifier(prefix: string, value: string): string {
  const digest = crypto
    .createHash("sha256")
    .update(value.trim().toLowerCase(), "utf8")
    .digest("hex")
    .slice(0, 32);
  return `${prefix}:${digest}`;
}
