import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { getDb, syncStatus } from "@/db";

const LEASE_KEY = "offer_check_lease";

export class OfferCheckBusyError extends Error {
  constructor() {
    super("An offer check is already running.");
  }
}

/**
 * Both execution modes use the same atomic lease. The GitHub job is bounded
 * to 20 minutes and the Vercel function to 60 seconds. A crashed worker's
 * lease expires before the next two-hour scheduled run.
 */
export async function withOfferCheckLease<T>(run: () => Promise<T>): Promise<T> {
  const db = getDb();
  const owner = randomUUID();
  const expires = sql<Date>`now() + interval '30 minutes'`;
  const acquired = await db.insert(syncStatus)
    .values({ key: LEASE_KEY, lastRunAt: expires, summary: owner })
    .onConflictDoUpdate({
      target: syncStatus.key,
      set: { lastRunAt: expires, summary: owner },
      setWhere: sql`${syncStatus.lastRunAt} <= now()`,
    })
    .returning({ key: syncStatus.key });
  if (!acquired.length) throw new OfferCheckBusyError();
  try {
    return await run();
  } finally {
    try {
      await db.delete(syncStatus).where(and(eq(syncStatus.key, LEASE_KEY), eq(syncStatus.summary, owner)));
    } catch {
      console.warn("Could not release offer check lease; it will expire automatically.");
    }
  }
}
