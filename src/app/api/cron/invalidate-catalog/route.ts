import { and, eq, gte, lt, sql } from "drizzle-orm";
import { revalidateTag } from "next/cache";
import { getDb, isDatabaseConfigured, sales, syncStatus } from "@/db";
import { CATALOG_CACHE_TAG, invalidateFreshness, invalidateTankSales, TANK_METADATA_CACHE_TAG } from "@/lib/catalog-cache";
import { verifyCronSecret } from "@/lib/security";
import { z } from "zod";

export const dynamic = "force-dynamic";
export const preferredRegion = ["fra1"];

const WATERMARK_KEY = "offer_cache_invalidation";
const INITIAL_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const OVERLAP_MS = 60 * 1000;
const ChangedTanks = z.object({ tankIds: z.array(z.number().int().positive().max(2147483647)).min(1).max(600) });

export async function POST(request: Request) {
  if (!verifyCronSecret(request)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const kind = new URL(request.url).searchParams.get("kind") ?? "sales";
  if (kind !== "sales" && kind !== "metadata" && kind !== "tanks" && kind !== "freshness") {
    return Response.json({ error: "Invalid invalidation kind" }, { status: 400 });
  }
  if (!isDatabaseConfigured()) return Response.json({ error: "Database not configured" }, { status: 503 });

  try {
    if (kind === "tanks") {
      // Maintenance tools that edit/delete historical sales can send the
      // affected IDs explicitly. Never accept arbitrary cache tags or paths.
      const body = await request.json().catch(() => null);
      const parsed = ChangedTanks.safeParse(body);
      if (!parsed.success) return Response.json({ error: "Invalid tank IDs" }, { status: 400 });
      invalidateTankSales(parsed.data.tankIds);
      return Response.json({ ok: true });
    }
    if (kind === "freshness") {
      invalidateFreshness();
      return Response.json({ ok: true });
    }
    if (kind === "metadata") {
      // Canonical slugs and related tank lists share this metadata.
      revalidateTag(TANK_METADATA_CACHE_TAG);
      revalidateTag(CATALOG_CACHE_TAG);
      invalidateFreshness();
      return Response.json({ ok: true });
    }

    const db = getDb();
    const until = new Date();
    const [previous] = await db.select({ lastRunAt: syncStatus.lastRunAt })
      .from(syncStatus).where(eq(syncStatus.key, WATERMARK_KEY));
    const since = new Date((previous?.lastRunAt.getTime() ?? until.getTime() - INITIAL_LOOKBACK_MS) - OVERLAP_MS);
    const changed = await db.selectDistinct({ tankId: sales.tankId }).from(sales)
      .where(and(gte(sales.createdAt, since), lt(sales.createdAt, until)));
    invalidateTankSales(changed.map(({ tankId }) => tankId));
    invalidateFreshness();

    // Advance only after invalidating. The overlap covers a sale committed
    // during the scan and retries after a worker or callback failure.
    await db.insert(syncStatus).values({ key: WATERMARK_KEY, lastRunAt: until })
      .onConflictDoUpdate({
        target: syncStatus.key,
        set: { lastRunAt: until },
        setWhere: sql`${syncStatus.lastRunAt} < ${until.toISOString()}`,
      });
    return Response.json({ ok: true, changedTanks: changed.length });
  } catch {
    return Response.json({ error: "Catalog invalidation failed" }, { status: 503 });
  }
}
