import { cache } from "react";
import { unstable_cache } from "next/cache";
import { and, asc, count, desc, eq, max, or, sql } from "drizzle-orm";
import {
  getDb,
  isDatabaseConfigured,
  processedArticles,
  sales,
  subscriptions,
  syncStatus,
  tanks,
} from "@/db";
import { buildTankSlugMap, slugifyTankName } from "@/lib/normalize";

export const CATALOG_CACHE_TAG = "catalog";

export interface TankWithSaleSummary {
  tankId: number;
  slug: string;
  name: string;
  shortName: string;
  tier: number;
  nation: string;
  type: string;
  priceGold: number | null;
  bigIcon: string | null;
  watchersCount: number;
  lastSale: {
    id: number;
    channel: string;
    priceLabel: string | null;
    priceAmount: string | null;
    currency: string | null;
    startsAt: string;
    endsAt: string | null;
    sourceUrl: string | null;
  } | null;
  isOnSaleNow: boolean;
  saleCount: number;
}

export interface SerializedSale {
  id: number;
  tankId: number;
  channel: string;
  priceAmount: string | null;
  currency: string | null;
  priceLabel: string | null;
  startsAt: string;
  endsAt: string | null;
  sourceType: string;
  sourceTitle: string | null;
  sourceUrl: string | null;
  notes: string | null;
}

export interface SerializedTank {
  tankId: number;
  name: string;
  shortName: string;
  tier: number;
  nation: string;
  type: string;
  isPremium: boolean;
  isGift: boolean;
  priceGold: number | null;
  bigIcon: string | null;
  watchersCount: number;
}

export interface TankDetailData {
  tank: SerializedTank;
  sales: SerializedSale[];
  isOnSaleNow: boolean;
}

export interface RelatedTankItem {
  tankId: number;
  slug: string;
  name: string;
  tier: number;
  nation: string;
  type: string;
  priceGold: number | null;
  bigIcon: string | null;
}

export interface TankPageData {
  tank: SerializedTank;
  slug: string;
  sales: SerializedSale[];
  isOnSaleNow: boolean;
  relatedTanks: RelatedTankItem[];
}

export interface DataFreshness {
  lastCheckedAt: string | null;
  lastTankSyncAt: string | null;
}

export interface SitemapTankEntry {
  slug: string;
  lastModified: string;
}

function isSaleActiveNow(
  startsAt: Date,
  endsAt: Date | null,
  nowMs: number
): boolean {
  const start = startsAt.getTime();
  const end = endsAt ? endsAt.getTime() : start + 7 * 24 * 60 * 60 * 1000;
  return start <= nowMs && nowMs <= end;
}

function serializeSale(s: {
  id: number;
  tankId: number;
  channel: string;
  priceAmount: string | null;
  currency: string | null;
  priceLabel: string | null;
  startsAt: Date;
  endsAt: Date | null;
  sourceType: string;
  sourceTitle: string | null;
  sourceUrl: string | null;
  notes: string | null;
}): SerializedSale {
  return {
    id: s.id,
    tankId: s.tankId,
    channel: s.channel,
    priceAmount: s.priceAmount,
    currency: s.currency,
    priceLabel: s.priceLabel,
    startsAt: s.startsAt.toISOString(),
    endsAt: s.endsAt ? s.endsAt.toISOString() : null,
    sourceType: s.sourceType,
    sourceTitle: s.sourceTitle,
    sourceUrl: s.sourceUrl,
    notes: s.notes,
  };
}

async function fetchTanksWithSalesUncached(includeTechTree: boolean): Promise<{
  configured: boolean;
  tanks: TankWithSaleSummary[];
  freshness: DataFreshness;
}> {
  if (!isDatabaseConfigured()) {
    return {
      configured: false,
      tanks: [],
      freshness: { lastCheckedAt: null, lastTankSyncAt: null },
    };
  }

  const db = getDb();

  // Parallelize all independent queries in one round-trip (eliminates 3-step waterfall)
  const tanksQuery = includeTechTree
    ? db
        .select({
          tankId: tanks.tankId,
          name: tanks.name,
          shortName: tanks.shortName,
          tier: tanks.tier,
          nation: tanks.nation,
          type: tanks.type,
          priceGold: tanks.priceGold,
          bigIcon: tanks.bigIcon,
          watchersCount: tanks.watchersCount,
        })
        .from(tanks)
        .orderBy(desc(tanks.tier), tanks.name)
    : db
        .select({
          tankId: tanks.tankId,
          name: tanks.name,
          shortName: tanks.shortName,
          tier: tanks.tier,
          nation: tanks.nation,
          type: tanks.type,
          priceGold: tanks.priceGold,
          bigIcon: tanks.bigIcon,
          watchersCount: tanks.watchersCount,
        })
        .from(tanks)
        .where(or(eq(tanks.isPremium, true), eq(tanks.isGift, true)))
        .orderBy(desc(tanks.tier), tanks.name);

  // Select only compact fields needed for the catalog summary (drops notes, sourceTitle, etc.)
  const salesQuery = db
    .select({
      id: sales.id,
      tankId: sales.tankId,
      channel: sales.channel,
      priceLabel: sales.priceLabel,
      priceAmount: sales.priceAmount,
      currency: sales.currency,
      startsAt: sales.startsAt,
      endsAt: sales.endsAt,
      sourceUrl: sales.sourceUrl,
    })
    .from(sales)
    .orderBy(desc(sales.startsAt), desc(sales.id));

  const statusQuery = db.select().from(syncStatus).catch(() => []);

  const [tankRows, saleRows, statusRows] = await Promise.all([
    tanksQuery,
    salesQuery,
    statusQuery,
  ]);

  // Single pass over sales to compute latest sale, active flag, and count per tank
  const now = Date.now();
  const saleStatsByTank = new Map<
    number,
    {
      latest: (typeof saleRows)[number];
      isOnSaleNow: boolean;
      count: number;
    }
  >();

  for (const s of saleRows) {
    const active = isSaleActiveNow(s.startsAt, s.endsAt, now);
    const existing = saleStatsByTank.get(s.tankId);
    if (!existing) {
      saleStatsByTank.set(s.tankId, {
        latest: s,
        isOnSaleNow: active,
        count: 1,
      });
    } else {
      existing.count++;
      if (active) existing.isOnSaleNow = true;
    }
  }

  const slugMap = buildTankSlugMap(tankRows);

  const combined: TankWithSaleSummary[] = tankRows.map((t) => {
    const stat = saleStatsByTank.get(t.tankId);
    const latest = stat?.latest ?? null;

    return {
      tankId: t.tankId,
      slug: slugMap.get(t.tankId) ?? slugifyTankName(t.name),
      name: t.name,
      shortName: t.shortName,
      tier: t.tier,
      nation: t.nation,
      type: t.type,
      priceGold: t.priceGold,
      bigIcon: t.bigIcon,
      watchersCount: t.watchersCount,
      lastSale: latest
        ? {
            id: latest.id,
            channel: latest.channel,
            priceLabel: latest.priceLabel,
            priceAmount: latest.priceAmount,
            currency: latest.currency,
            startsAt: latest.startsAt.toISOString(),
            endsAt: latest.endsAt ? latest.endsAt.toISOString() : null,
            sourceUrl: latest.sourceUrl,
          }
        : null,
      isOnSaleNow: stat?.isOnSaleNow ?? false,
      saleCount: stat?.count ?? 0,
    };
  });

  // Pre-sort default view: active sales first, then most recently sold, then highest tier
  combined.sort((a, b) => {
    if (a.isOnSaleNow !== b.isOnSaleNow) return a.isOnSaleNow ? -1 : 1;
    const aTime = a.lastSale ? Date.parse(a.lastSale.startsAt) : 0;
    const bTime = b.lastSale ? Date.parse(b.lastSale.startsAt) : 0;
    if (aTime !== bTime) return bTime - aTime;
    if (a.tier !== b.tier) return b.tier - a.tier;
    return a.name.localeCompare(b.name);
  });

  // Use sync_status directly; only run fallback MAX queries if sync_status is missing a key
  const statusByKey = new Map(statusRows.map((r) => [r.key, r.lastRunAt]));
  let lastCheckedDate = statusByKey.get("offers_check") ?? null;
  let lastTankSyncDate = statusByKey.get("tank_sync") ?? null;

  if (!lastCheckedDate || !lastTankSyncDate) {
    const [lastArticleRow, lastTankRow] = await Promise.all([
      lastCheckedDate
        ? Promise.resolve(null)
        : db
            .select({ latest: max(processedArticles.processedAt) })
            .from(processedArticles),
      lastTankSyncDate
        ? Promise.resolve(null)
        : db.select({ latest: max(tanks.updatedAt) }).from(tanks),
    ]);
    if (!lastCheckedDate && lastArticleRow?.[0]?.latest) {
      lastCheckedDate = lastArticleRow[0].latest;
    }
    if (!lastTankSyncDate && lastTankRow?.[0]?.latest) {
      lastTankSyncDate = lastTankRow[0].latest;
    }
  }

  return {
    configured: true,
    tanks: combined,
    freshness: {
      lastCheckedAt: lastCheckedDate ? lastCheckedDate.toISOString() : null,
      lastTankSyncAt: lastTankSyncDate ? lastTankSyncDate.toISOString() : null,
    },
  };
}

const getCachedTanksWithSales = unstable_cache(
  fetchTanksWithSalesUncached,
  ["tanks-with-sales"],
  {
    revalidate: 300,
    tags: [CATALOG_CACHE_TAG],
  }
);

export const getTanksWithSales = cache(
  async (options?: { includeTechTree?: boolean }) => {
    return getCachedTanksWithSales(Boolean(options?.includeTechTree));
  }
);

async function fetchTankDetailUncached(
  tankId: number
): Promise<TankDetailData | null> {
  if (!isDatabaseConfigured()) return null;
  const db = getDb();

  // Fetch tank and its sales in parallel (eliminates sequential round-trip)
  const [tankRows, tankSales] = await Promise.all([
    db
      .select({
        tankId: tanks.tankId,
        name: tanks.name,
        shortName: tanks.shortName,
        tier: tanks.tier,
        nation: tanks.nation,
        type: tanks.type,
        isPremium: tanks.isPremium,
        isGift: tanks.isGift,
        priceGold: tanks.priceGold,
        bigIcon: tanks.bigIcon,
        watchersCount: tanks.watchersCount,
      })
      .from(tanks)
      .where(eq(tanks.tankId, tankId))
      .limit(1),
    db
      .select({
        id: sales.id,
        tankId: sales.tankId,
        channel: sales.channel,
        priceAmount: sales.priceAmount,
        currency: sales.currency,
        priceLabel: sales.priceLabel,
        startsAt: sales.startsAt,
        endsAt: sales.endsAt,
        sourceType: sales.sourceType,
        sourceTitle: sales.sourceTitle,
        sourceUrl: sales.sourceUrl,
        notes: sales.notes,
      })
      .from(sales)
      .where(eq(sales.tankId, tankId))
      .orderBy(desc(sales.startsAt), desc(sales.id)),
  ]);

  const tank = tankRows[0];
  if (!tank) return null;

  const now = Date.now();
  const isOnSaleNow = tankSales.some((s) =>
    isSaleActiveNow(s.startsAt, s.endsAt, now)
  );

  return {
    tank,
    sales: tankSales.map(serializeSale),
    isOnSaleNow,
  };
}

const getCachedTankDetail = unstable_cache(
  fetchTankDetailUncached,
  ["tank-detail"],
  {
    revalidate: 300,
    tags: [CATALOG_CACHE_TAG],
  }
);

export const getTankDetail = cache(async (tankId: number) => {
  return getCachedTankDetail(tankId);
});

async function fetchTankBySlugUncached(
  rawSlug: string
): Promise<TankPageData | null> {
  if (!isDatabaseConfigured()) return null;
  const normalizedSlug = rawSlug.trim().toLowerCase();
  if (!normalizedSlug) return null;

  const db = getDb();
  const premiumTanks = await db
    .select({
      tankId: tanks.tankId,
      name: tanks.name,
      shortName: tanks.shortName,
      tier: tanks.tier,
      nation: tanks.nation,
      type: tanks.type,
      isPremium: tanks.isPremium,
      isGift: tanks.isGift,
      priceGold: tanks.priceGold,
      bigIcon: tanks.bigIcon,
      watchersCount: tanks.watchersCount,
    })
    .from(tanks)
    .where(or(eq(tanks.isPremium, true), eq(tanks.isGift, true)))
    .orderBy(asc(tanks.tankId));

  const slugMap = buildTankSlugMap(premiumTanks);

  let matched: SerializedTank | undefined = premiumTanks.find(
    (t) => slugMap.get(t.tankId) === normalizedSlug
  );

  // Fallback: bare base slug match (e.g. /tank/t-34-85-rudy -> first matching tank)
  if (!matched) {
    matched = premiumTanks.find(
      (t) => slugifyTankName(t.name) === normalizedSlug
    );
  }

  let resolvedSlug = matched
    ? (slugMap.get(matched.tankId) ?? slugifyTankName(matched.name))
    : normalizedSlug;

  // Secondary fallback: check non-premium tanks if linked directly
  if (!matched) {
    const allTanks = await db
      .select({
        tankId: tanks.tankId,
        name: tanks.name,
        shortName: tanks.shortName,
        tier: tanks.tier,
        nation: tanks.nation,
        type: tanks.type,
        isPremium: tanks.isPremium,
        isGift: tanks.isGift,
        priceGold: tanks.priceGold,
        bigIcon: tanks.bigIcon,
        watchersCount: tanks.watchersCount,
      })
      .from(tanks)
      .orderBy(asc(tanks.tankId));
    const allSlugMap = buildTankSlugMap(allTanks);
    matched =
      allTanks.find((t) => allSlugMap.get(t.tankId) === normalizedSlug) ??
      allTanks.find((t) => slugifyTankName(t.name) === normalizedSlug);
    if (matched) {
      resolvedSlug =
        allSlugMap.get(matched.tankId) ?? slugifyTankName(matched.name);
    }
  }

  if (!matched) return null;

  const tankSales = await db
    .select({
      id: sales.id,
      tankId: sales.tankId,
      channel: sales.channel,
      priceAmount: sales.priceAmount,
      currency: sales.currency,
      priceLabel: sales.priceLabel,
      startsAt: sales.startsAt,
      endsAt: sales.endsAt,
      sourceType: sales.sourceType,
      sourceTitle: sales.sourceTitle,
      sourceUrl: sales.sourceUrl,
      notes: sales.notes,
    })
    .from(sales)
    .where(eq(sales.tankId, matched.tankId))
    .orderBy(desc(sales.startsAt), desc(sales.id));

  const now = Date.now();
  const isOnSaleNow = tankSales.some((s) =>
    isSaleActiveNow(s.startsAt, s.endsAt, now)
  );

  const relatedTanks: RelatedTankItem[] = premiumTanks
    .filter(
      (t) =>
        t.tankId !== matched!.tankId &&
        t.tier === matched!.tier &&
        (t.type === matched!.type || t.nation === matched!.nation)
    )
    .sort((a, b) => {
      const aScore =
        (a.type === matched!.type ? 2 : 0) +
        (a.nation === matched!.nation ? 1 : 0);
      const bScore =
        (b.type === matched!.type ? 2 : 0) +
        (b.nation === matched!.nation ? 1 : 0);
      if (aScore !== bScore) return bScore - aScore;
      return b.watchersCount - a.watchersCount || a.name.localeCompare(b.name);
    })
    .slice(0, 6)
    .map((t) => ({
      tankId: t.tankId,
      slug: slugMap.get(t.tankId) ?? slugifyTankName(t.name),
      name: t.name,
      tier: t.tier,
      nation: t.nation,
      type: t.type,
      priceGold: t.priceGold,
      bigIcon: t.bigIcon,
    }));

  return {
    tank: matched,
    slug: resolvedSlug,
    sales: tankSales.map(serializeSale),
    isOnSaleNow,
    relatedTanks,
  };
}

const getCachedTankBySlug = unstable_cache(
  fetchTankBySlugUncached,
  ["tank-by-slug"],
  {
    revalidate: 300,
    tags: [CATALOG_CACHE_TAG],
  }
);

// React.cache() deduplicates generateMetadata() + TankDetailPage() within the same request
export const getTankBySlug = cache(async (rawSlug: string) => {
  return getCachedTankBySlug(rawSlug.trim().toLowerCase());
});

async function fetchSitemapTanksUncached(): Promise<SitemapTankEntry[]> {
  if (!isDatabaseConfigured()) return [];

  const db = getDb();

  // Parallel queries + SQL GROUP BY MAX(starts_at) instead of fetching all 1,000+ raw sales rows
  const [premiumTanks, latestSales] = await Promise.all([
    db
      .select({
        tankId: tanks.tankId,
        name: tanks.name,
        nation: tanks.nation,
        updatedAt: tanks.updatedAt,
      })
      .from(tanks)
      .where(or(eq(tanks.isPremium, true), eq(tanks.isGift, true)))
      .orderBy(asc(tanks.tankId)),
    db
      .select({
        tankId: sales.tankId,
        latestStart: sql<string>`MAX(${sales.startsAt})::text`,
      })
      .from(sales)
      .groupBy(sales.tankId),
  ]);

  const latestSaleByTank = new Map<number, number>();
  for (const s of latestSales) {
    if (s.latestStart) {
      const ms = Date.parse(s.latestStart);
      if (!Number.isNaN(ms)) latestSaleByTank.set(s.tankId, ms);
    }
  }

  const slugMap = buildTankSlugMap(premiumTanks);

  return premiumTanks.map((t) => {
    const latestMs = latestSaleByTank.get(t.tankId) ?? 0;
    const updatedMs = t.updatedAt.getTime();
    const lastModified = new Date(Math.max(latestMs, updatedMs)).toISOString();
    return {
      slug: slugMap.get(t.tankId) ?? slugifyTankName(t.name),
      lastModified,
    };
  });
}

const getCachedSitemapTanks = unstable_cache(
  fetchSitemapTanksUncached,
  ["sitemap-tanks"],
  {
    revalidate: 3600,
    tags: [CATALOG_CACHE_TAG],
  }
);

export const getSitemapTanks = cache(async () => {
  return getCachedSitemapTanks();
});

/**
 * Recompute and persist the exact verified subscriber count for a tank.
 * Strictly idempotent: re-clicking confirm never double-counts.
 */
export async function syncTankWatchersCount(tankId: number): Promise<number> {
  const db = getDb();
  const [row] = await db
    .select({ total: count() })
    .from(subscriptions)
    .where(
      and(eq(subscriptions.tankId, tankId), eq(subscriptions.verified, true))
    );

  const total = Number(row?.total ?? 0);
  await db
    .update(tanks)
    .set({ watchersCount: total })
    .where(eq(tanks.tankId, tankId));

  return total;
}
