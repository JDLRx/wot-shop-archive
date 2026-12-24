import { revalidateTag } from "next/cache";

export const CATALOG_CACHE_TAG = "catalog";
export const FRESHNESS_CACHE_TAG = "freshness";
export const TANK_METADATA_CACHE_TAG = "tank-metadata";

export function tankSalesCacheTag(tankId: number) {
  return `tank-sales:${tankId}`;
}

/** Sync timestamps change on every successful check/sync even when catalog data is unchanged. */
export function invalidateFreshness() {
  revalidateTag(FRESHNESS_CACHE_TAG);
}

/** Sales changes affect the aggregate catalog and the corresponding tank only. */
export function invalidateTankSales(tankIds: Iterable<number>) {
  const ids = new Set(tankIds);
  if (!ids.size) return;
  for (const tankId of ids) revalidateTag(tankSalesCacheTag(tankId));
  revalidateTag(CATALOG_CACHE_TAG);
}
