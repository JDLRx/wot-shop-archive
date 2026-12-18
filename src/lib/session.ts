import crypto from "crypto";

export const ALERT_SESSION_COOKIE_NAME = "wot_alert_session";
export const ALERT_SESSION_MAX_AGE = 60 * 60 * 24 * 365; // 1 year
export const MANAGE_TOKEN_MAX_AGE_SEC = 60 * 60 * 24; // 24 hours

function getSigningKey(purpose: string): Buffer | null {
  const baseSecret =
    process.env.SESSION_SECRET?.trim() ||
    process.env.ADMIN_SECRET?.trim() ||
    process.env.DATABASE_URL?.trim();
  if (!baseSecret) return null;

  return crypto
    .createHash("sha256")
    .update(`wotalerts:${purpose}:v1:${baseSecret}`, "utf8")
    .digest();
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlDecode(input: string): string | null {
  try {
    const padded = input.replace(/-/g, "+").replace(/_/g, "/");
    const padLen = (4 - (padded.length % 4)) % 4;
    return Buffer.from(padded + "=".repeat(padLen), "base64").toString("utf8");
  } catch {
    return null;
  }
}

function signPayload(payloadObj: Record<string, unknown>, purpose: string): string | null {
  const key = getSigningKey(purpose);
  if (!key) return null;

  const encodedPayload = base64UrlEncode(JSON.stringify(payloadObj));
  const sig = crypto
    .createHmac("sha256", key)
    .update(encodedPayload, "utf8")
    .digest();

  return `${encodedPayload}.${base64UrlEncode(sig)}`;
}

function verifyPayload<T extends Record<string, unknown>>(
  token: string | undefined | null,
  purpose: string
): T | null {
  if (!token) return null;
  const key = getSigningKey(purpose);
  if (!key) return null;

  const parts = token.trim().split(".");
  if (parts.length !== 2) return null;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = base64UrlEncode(
    crypto.createHmac("sha256", key).update(encodedPayload, "utf8").digest()
  );

  const expectedBuf = Buffer.from(expectedSig, "utf8");
  const providedBuf = Buffer.from(providedSig, "utf8");
  if (expectedBuf.length !== providedBuf.length) return null;
  if (!crypto.timingSafeEqual(expectedBuf, providedBuf)) return null;

  const decoded = base64UrlDecode(encodedPayload);
  if (!decoded) return null;

  try {
    const parsed = JSON.parse(decoded) as T;
    if (!parsed || typeof parsed !== "object") return null;
    const exp = typeof parsed.exp === "number" ? parsed.exp : null;
    if (exp !== null && Math.floor(Date.now() / 1000) > exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Create a tamper-proof signed session cookie proving this browser has
 * confirmed ownership of `email` via double opt-in.
 */
export function createAlertSessionToken(email: string): string | null {
  const normalized = email.trim().toLowerCase();
  if (!normalized || !normalized.includes("@")) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  return signPayload(
    {
      email: normalized,
      iat: nowSec,
      exp: nowSec + ALERT_SESSION_MAX_AGE,
    },
    "alert-session"
  );
}

export function verifyAlertSessionToken(
  token: string | undefined | null
): string | null {
  const data = verifyPayload<{ email?: unknown; exp?: unknown }>(
    token,
    "alert-session"
  );
  if (!data || typeof data.email !== "string" || !data.email.includes("@")) {
    return null;
  }
  return data.email.trim().toLowerCase();
}

export function getAlertSessionCookieOptions() {
  return {
    name: ALERT_SESSION_COOKIE_NAME,
    path: "/",
    maxAge: ALERT_SESSION_MAX_AGE,
    sameSite: "lax" as const,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
  };
}

export type ManageLinkAction = "manage" | "unsubscribe_all";

/**
 * Create a 24-hour signed magic-link token for self-service alert management
 * or 1-click unsubscribe-all from a user's inbox.
 */
export function createManageToken(
  email: string,
  action: ManageLinkAction
): string | null {
  const normalized = email.trim().toLowerCase();
  if (!normalized || !normalized.includes("@")) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  return signPayload(
    {
      email: normalized,
      action,
      iat: nowSec,
      exp: nowSec + MANAGE_TOKEN_MAX_AGE_SEC,
    },
    `manage-link:${action}`
  );
}

export function verifyManageToken(
  token: string | undefined | null,
  expectedAction: ManageLinkAction
): string | null {
  const data = verifyPayload<{
    email?: unknown;
    action?: unknown;
    exp?: unknown;
  }>(token, `manage-link:${expectedAction}`);
  if (
    !data ||
    typeof data.email !== "string" ||
    !data.email.includes("@") ||
    data.action !== expectedAction
  ) {
    return null;
  }
  return data.email.trim().toLowerCase();
}
