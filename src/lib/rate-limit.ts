import { sql } from "drizzle-orm";
import { getDb, rateLimits } from "@/db";

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Serverless-safe rate limiter backed by Neon PostgreSQL (zero extra services).
 * Atomically resets the window if expired, or increments the counter within the window.
 */
export async function checkRateLimit(params: {
  key: string;
  maxRequests: number;
  windowSeconds: number;
}): Promise<RateLimitResult> {
  const { key, maxRequests, windowSeconds } = params;
  const db = getDb();

  const rows = await db
    .insert(rateLimits)
    .values({
      key,
      count: 1,
      windowStart: new Date(),
    })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`CASE
          WHEN ${rateLimits.windowStart} + (${windowSeconds} * interval '1 second') <= NOW()
          THEN 1
          ELSE ${rateLimits.count} + 1
        END`,
        windowStart: sql`CASE
          WHEN ${rateLimits.windowStart} + (${windowSeconds} * interval '1 second') <= NOW()
          THEN NOW()
          ELSE ${rateLimits.windowStart}
        END`,
      },
    })
    .returning({
      count: rateLimits.count,
      windowStart: rateLimits.windowStart,
    });

  const current = rows[0];
  const currentCount = current?.count ?? 1;
  const windowStartMs = current?.windowStart
    ? current.windowStart.getTime()
    : Date.now();
  const expiresAtMs = windowStartMs + windowSeconds * 1000;
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((expiresAtMs - Date.now()) / 1000)
  );

  return {
    allowed: currentCount <= maxRequests,
    count: currentCount,
    remaining: Math.max(0, maxRequests - currentCount),
    retryAfterSeconds,
  };
}
