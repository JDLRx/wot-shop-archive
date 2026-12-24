import { and, eq, gte, isNull, lt, or } from "drizzle-orm";
import { getDb, isDatabaseConfigured, sales, tanks } from "@/db";
import { UNKNOWN_SALE_END_MS } from "@/lib/normalize";
import { verifyCronSecret } from "@/lib/security";
import { isTankImageStorageConfigured, syncTankImages } from "@/lib/tank-images";
import { invalidateTankSales } from "@/lib/catalog-cache";

export const dynamic = "force-dynamic";
export const preferredRegion = ["fra1"];
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  if (!verifyCronSecret(request)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!isTankImageStorageConfigured()) return Response.json({ ok: true, skipped: "Tank image storage not configured" });
  if (!isDatabaseConfigured()) return Response.json({ error: "Database is not configured" }, { status: 503 });

  try {
    const now = new Date();
    // Reserve time for returning the response before the function's 60s limit.
    const signal = AbortSignal.timeout(45000);
    const maxDownloads = 2;
    // Match the sale window rules, including the fallback for an invalid end date.
    const offeredTanks = await getDb().selectDistinct({ tankId: tanks.tankId, bigIcon: tanks.bigIcon })
      .from(tanks).innerJoin(sales, eq(sales.tankId, tanks.tankId))
      .where(or(
        gte(sales.startsAt, now),
        gte(sales.endsAt, now),
        and(or(isNull(sales.endsAt), lt(sales.endsAt, sales.startsAt)),
          gte(sales.startsAt, new Date(now.getTime() - UNKNOWN_SALE_END_MS))),
      ))
      .orderBy(tanks.tankId);
    const changed = new Set<number>();
    const report = await syncTankImages(offeredTanks, {
      missingOnly: true, maxDownloads, maxNewFiles: maxDownloads, signal,
      rotation: Math.floor(now.getTime() / (2 * 60 * 60 * 1000)) * maxDownloads,
      onUpdated: (ids) => ids.forEach((id) => changed.add(id)),
    });
    invalidateTankSales(changed);
    return Response.json({ ok: report.failed === 0, ...report }, { status: report.failed ? 503 : 200 });
  } catch {
    return Response.json({ ok: false, error: "Image synchronization failed" }, { status: 503 });
  }
}
