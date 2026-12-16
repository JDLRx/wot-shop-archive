export const SUBSCRIBED_COOKIE_NAME = "wot_subscribed_tanks";
export const SUBSCRIBED_COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year

export function parseSubscribedCookie(raw: string | undefined | null): number[] {
  if (!raw) return [];
  const ids = new Set<number>();
  for (const part of raw.split(",")) {
    const n = Number(part.trim());
    if (Number.isInteger(n) && n > 0) {
      ids.add(n);
    }
  }
  return Array.from(ids);
}

export function serializeSubscribedCookie(ids: Iterable<number>): string {
  const clean = new Set<number>();
  for (const id of ids) {
    if (Number.isInteger(id) && id > 0) {
      clean.add(id);
    }
  }
  return Array.from(clean).join(",");
}

export function getSubscribedCookieOptions() {
  return {
    name: SUBSCRIBED_COOKIE_NAME,
    path: "/",
    maxAge: SUBSCRIBED_COOKIE_MAX_AGE,
    sameSite: "lax" as const,
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
  };
}
