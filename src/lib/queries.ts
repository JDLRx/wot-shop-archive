import { cache } from "react";
import { randomUUID } from "node:crypto";
import { withWebsiteTankImages } from "@/lib/tank-images";
import { unstable_cache } from "next/cache";
import {
  CATALOG_CACHE_TAG,
  FRESHNESS_CACHE_TAG,
  TANK_METADATA_CACHE_TAG,
  tankSalesCacheTag,
} from "@/lib/catalog-cache";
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
import {
  buildTankSlugMap,
  getSaleWindowState,
  isUnachievableTank,
  resolveSaleChannel,
  slugifyTankName,
} from "@/lib/normalize";

export { CATALOG_CACHE_TAG } from "@/lib/catalog-cache";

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

export interface TankDirectoryEntry {
  tankId: number;
  slug: string;
  name: string;
  tier: number;
  nation: string;
  type: string;
}

function toIsoString(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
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
    channel: resolveSaleChannel(s.channel, s.sourceUrl, s.sourceTitle),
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
}> {
  if (!isDatabaseConfigured()) {
    return {
      configured: false,
      tanks: [],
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

  // Aggregate sales directly in Postgres so Neon returns at most 1 summary row per tank
  // instead of transferring the entire historical sales table over the network.
  const saleSummariesQuery = db.execute(sql`
    WITH stats AS (
      SELECT
        tank_id,
        COUNT(*)::int AS sale_count,
        BOOL_OR(
          starts_at <= NOW()
          AND NOW() <= COALESCE(ends_at, starts_at + interval '7 days')
        ) AS is_on_sale_now
      FROM sales
      GROUP BY tank_id
    ),
    latest AS (
      SELECT DISTINCT ON (tank_id)
        id,
        tank_id,
        channel,
        price_label,
        price_amount,
        currency,
        starts_at,
        ends_at,
        source_url,
        source_title
      FROM sales
      ORDER BY
        tank_id,
        CASE
          WHEN starts_at <= NOW() AND NOW() <= COALESCE(ends_at, starts_at + interval '7 days') THEN 0
          WHEN starts_at <= NOW() THEN 1
          ELSE 2
        END ASC,
        starts_at DESC,
        id DESC
    )
    SELECT
      l.id,
      l.tank_id,
      l.channel,
      l.price_label,
      l.price_amount,
      l.currency,
      l.starts_at,
      l.ends_at,
      l.source_url,
      l.source_title,
      s.sale_count,
      s.is_on_sale_now
    FROM latest l
    JOIN stats s ON s.tank_id = l.tank_id
  `);

  const [rawTankRows, saleSummariesResult] = await Promise.all([
    tanksQuery,
    saleSummariesQuery,
  ]);

  const tankRows = includeTechTree
    ? rawTankRows
    : rawTankRows.filter((t) => !isUnachievableTank(t.tankId, t.name));

  interface SaleSummaryRow {
    id: number | string;
    tank_id: number | string;
    channel: string;
    price_label: string | null;
    price_amount: string | null;
    currency: string | null;
    starts_at: string | Date;
    ends_at: string | Date | null;
    source_url: string | null;
    source_title: string | null;
    sale_count: number | string;
    is_on_sale_now: boolean;
  }

  const saleStatsByTank = new Map<number, SaleSummaryRow>();
  for (const rawRow of saleSummariesResult.rows) {
    const row = rawRow as unknown as SaleSummaryRow;
    saleStatsByTank.set(Number(row.tank_id), row);
  }

  const slugMap = buildTankSlugMap(tankRows);

  const combined: TankWithSaleSummary[] = tankRows.map((t) => {
    const stat = saleStatsByTank.get(t.tankId);
    const startsAtIso = stat ? toIsoString(stat.starts_at) : null;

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
      lastSale:
        stat && startsAtIso
          ? {
              id: Number(stat.id),
              channel: resolveSaleChannel(
                stat.channel,
                stat.source_url,
                stat.source_title
              ),
              priceLabel: stat.price_label,
              priceAmount: stat.price_amount,
              currency: stat.currency,
              startsAt: startsAtIso,
              endsAt: toIsoString(stat.ends_at),
              sourceUrl: stat.source_url,
            }
          : null,
      isOnSaleNow: Boolean(stat?.is_on_sale_now),
      saleCount: stat ? Number(stat.sale_count) : 0,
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

  return {
    configured: true,
    tanks: combined,
  };
}

async function fetchDataFreshnessUncached(): Promise<DataFreshness> {
  if (!isDatabaseConfigured()) {
    return { lastCheckedAt: null, lastTankSyncAt: null };
  }

  const db = getDb();
  const statusRows = await db.select().from(syncStatus).catch(() => []);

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
    lastCheckedAt: lastCheckedDate ? lastCheckedDate.toISOString() : null,
    lastTankSyncAt: lastTankSyncDate ? lastTankSyncDate.toISOString() : null,
  };
}

const getCachedTanksWithSales = unstable_cache(
  fetchTanksWithSalesUncached,
  ["tanks-with-sales"],
  {
    revalidate: 7200,
    tags: [CATALOG_CACHE_TAG],
  }
);

const getCachedDataFreshness = unstable_cache(
  fetchDataFreshnessUncached,
  ["data-freshness"],
  {
    revalidate: 7200,
    tags: [FRESHNESS_CACHE_TAG],
  }
);

export const getDataFreshness = cache(async () => getCachedDataFreshness());

export const getTanksWithSales = cache(
  async (options?: { includeTechTree?: boolean }) => {
    const [data, freshness] = await Promise.all([
      getCachedTanksWithSales(Boolean(options?.includeTechTree)),
      getCachedDataFreshness(),
    ]);
    return {
      configured: data.configured,
      tanks: await withWebsiteTankImages(data.tanks),
      freshness,
    };
  }
);

async function fetchTankMetadata(tankId: number): Promise<SerializedTank | null> {
  if (!isDatabaseConfigured()) return null;
  const db = getDb();

  const tankRows = await db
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
    .limit(1);
  return tankRows[0] ?? null;
}

async function fetchTankSales(tankId: number): Promise<SerializedSale[]> {
  if (!isDatabaseConfigured()) return [];
  const tankSales = await getDb()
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
    .orderBy(desc(sales.startsAt), desc(sales.id));
  return tankSales.map(serializeSale);
}

// Cache the history, not the clock-dependent sale state. Alias pages and the
// history API share the same entry and tag.
const getCachedTankSales = cache((tankId: number) => unstable_cache(
  () => fetchTankSales(tankId),
  ["tank-sales", String(tankId)],
  { revalidate: 7200, tags: [tankSalesCacheTag(tankId)] }
)());

const getCachedTankMetadata = unstable_cache(
  fetchTankMetadata,
  ["tank-metadata-by-id"],
  {
    revalidate: 7200,
    tags: [TANK_METADATA_CACHE_TAG],
  }
);

function saleState(tankSales: SerializedSale[], now = new Date()) {
  return {
    sales: tankSales,
    isOnSaleNow: tankSales.some((sale) => getSaleWindowState(sale, now) === "active"),
  };
}

export const getTankDetail = cache(async (tankId: number) => {
  const [metadata, tankSales] = await Promise.all([
    getCachedTankMetadata(tankId),
    getCachedTankSales(tankId),
  ]);
  if (!metadata) return null;
  const [tank] = await withWebsiteTankImages([metadata]);
  return { tank, ...saleState(tankSales) };
});

interface CachedPremiumTankIndex {
  tanks: SerializedTank[];
  /** Plain JSON maps so unstable_cache serializes cleanly without losing Map entries */
  slugByTankId: Record<string, string>;
  indexBySlug: Record<string, number>;
  indexByBaseSlug: Record<string, number>;
}

async function fetchPremiumTankIndexUncached(): Promise<CachedPremiumTankIndex> {
  if (!isDatabaseConfigured()) {
    return {
      tanks: [],
      slugByTankId: {},
      indexBySlug: {},
      indexByBaseSlug: {},
    };
  }

  const db = getDb();
  const rawPremiumTanks = await db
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

  const premiumTanks = rawPremiumTanks.filter(
    (t) => !isUnachievableTank(t.tankId, t.name)
  );

  const slugMap = buildTankSlugMap(premiumTanks);
  const slugByTankId: Record<string, string> = {};
  const indexBySlug: Record<string, number> = Object.create(null);
  const indexByBaseSlug: Record<string, number> = Object.create(null);

  for (let i = 0; i < premiumTanks.length; i++) {
    const tank = premiumTanks[i];
    const canonicalSlug = slugMap.get(tank.tankId) ?? slugifyTankName(tank.name);
    slugByTankId[String(tank.tankId)] = canonicalSlug;
    indexBySlug[canonicalSlug] = i;

    const baseSlug = slugifyTankName(tank.name);
    if (indexByBaseSlug[baseSlug] === undefined) {
      indexByBaseSlug[baseSlug] = i;
    }
  }

  return {
    tanks: premiumTanks,
    slugByTankId,
    indexBySlug,
    indexByBaseSlug,
  };
}

// Cached once across all ~527 /tank/[slug] pages so each page only queries its own sales
const getCachedPremiumTankIndex = unstable_cache(
  (_version: string) => fetchPremiumTankIndexUncached(),
  ["premium-tank-index-v2"],
  {
    revalidate: 7200,
    tags: [TANK_METADATA_CACHE_TAG],
  }
);

// A small version entry carries the same metadata tag as the index. Warm
// functions can reuse the parsed index without deserializing all tanks for
// every page. Invalidating metadata changes this version across instances.
const getTankIndexVersion = unstable_cache(
  async () => randomUUID(),
  ["tank-index-version"],
  { revalidate: 7200, tags: [TANK_METADATA_CACHE_TAG] }
);
let warmPremiumIndex: { version: string; promise: Promise<CachedPremiumTankIndex> } | undefined;

async function getPremiumTankIndex() {
  const version = await getTankIndexVersion();
  if (!warmPremiumIndex || warmPremiumIndex.version !== version) {
    const promise = getCachedPremiumTankIndex(version);
    warmPremiumIndex = { version, promise };
    void promise.catch(() => {
      if (warmPremiumIndex?.promise === promise) warmPremiumIndex = undefined;
    });
  }
  return warmPremiumIndex.promise;
}

type TankPageMetadata = Omit<TankPageData, "sales" | "isOnSaleNow">;

const getCachedAllTankMetadata = unstable_cache(
  async () => getDb().select({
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
  }).from(tanks).orderBy(asc(tanks.tankId)),
  ["all-tank-metadata"],
  { revalidate: 7200, tags: [TANK_METADATA_CACHE_TAG] }
);

async function fetchTankBySlugUncached(
  rawSlug: string
): Promise<TankPageMetadata | null> {
  if (!isDatabaseConfigured()) return null;
  const normalizedSlug = rawSlug.trim().toLowerCase();
  if (!normalizedSlug) return null;

  const premiumIndex = await getPremiumTankIndex();
  const {
    tanks: premiumTanks,
    slugByTankId,
    indexBySlug,
    indexByBaseSlug,
  } = premiumIndex;

  // O(1) lookup by canonical slug, then fallback to bare base slug (e.g. /tank/t-34-85-rudy)
  const matchedIdx = Object.hasOwn(indexBySlug, normalizedSlug)
    ? indexBySlug[normalizedSlug]
    : Object.hasOwn(indexByBaseSlug, normalizedSlug)
      ? indexByBaseSlug[normalizedSlug]
      : undefined;
  let matched: SerializedTank | undefined =
    matchedIdx !== undefined ? premiumTanks[matchedIdx] : undefined;

  let resolvedSlug = matched
    ? (slugByTankId[String(matched.tankId)] ?? slugifyTankName(matched.name))
    : normalizedSlug;

  // Secondary fallback: check non-premium tanks if linked directly
  if (!matched) {
    const allTanks = await getCachedAllTankMetadata();
    const allSlugMap = buildTankSlugMap(allTanks);
    matched =
      allTanks.find((t) => allSlugMap.get(t.tankId) === normalizedSlug) ??
      allTanks.find((t) => slugifyTankName(t.name) === normalizedSlug);
    if (matched) {
      resolvedSlug =
        allSlugMap.get(matched.tankId) ?? slugifyTankName(matched.name);
    }
  }

  if (!matched || isUnachievableTank(matched.tankId, matched.name)) return null;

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
      slug: slugByTankId[String(t.tankId)] ?? slugifyTankName(t.name),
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
    relatedTanks,
  };
}

/**
 * Return the most recently sold (or currently active) premium tank slugs for
 * build-time static pre-rendering via `generateStaticParams()`.
 */
export async function getTopTankSlugs(limit = 50): Promise<string[]> {
  if (!isDatabaseConfigured()) return [];

  try {
    const [premiumIndex, topSalesResult] = await Promise.all([
      fetchPremiumTankIndexUncached(),
      getDb().execute(sql`
        SELECT tank_id
        FROM sales
        GROUP BY tank_id
        ORDER BY
          BOOL_OR(
            starts_at <= NOW()
            AND NOW() <= COALESCE(ends_at, starts_at + interval '7 days')
          ) DESC,
          MAX(starts_at) DESC
        LIMIT ${limit}
      `),
    ]);

    const slugs: string[] = [];
    const seen = new Set<string>();

    for (const row of topSalesResult.rows) {
      const tankId = Number((row as { tank_id: number | string }).tank_id);
      const slug = premiumIndex.slugByTankId[String(tankId)];
      if (slug && !seen.has(slug)) {
        seen.add(slug);
        slugs.push(slug);
      }
    }

    // Include canonical tanks without sales as well, within the build budget.
    for (const slug of Object.values(premiumIndex.slugByTankId)) {
      if (slugs.length >= limit) break;
      if (!seen.has(slug)) {
        seen.add(slug);
        slugs.push(slug);
      }
    }
    return slugs.slice(0, limit);
  } catch (err) {
    console.warn(
      "Skipping generateStaticParams pre-render (DB unavailable):",
      err instanceof Error ? err.message : err
    );
    return [];
  }
}

// React.cache() deduplicates generateMetadata() + TankDetailPage() within the same request
export const getTankBySlug = cache(async (rawSlug: string) => {
  // Keep the index and sale history as sibling cache reads. Next bypasses
  // nested unstable_cache reads inside a cache miss, which used to query the
  // complete premium index for every newly rendered slug.
  const data = await fetchTankBySlugUncached(rawSlug);
  if (!data) return null;
  const [tankSales, images] = await Promise.all([
    getCachedTankSales(data.tank.tankId),
    withWebsiteTankImages([data.tank, ...data.relatedTanks]),
  ]);
  const [tank, ...relatedTanks] = images;
  return {
    ...data,
    ...saleState(tankSales),
    tank: { ...data.tank, bigIcon: tank.bigIcon },
    relatedTanks: data.relatedTanks.map((related, index) => ({ ...related, bigIcon: relatedTanks[index].bigIcon })),
  };
});

// Directory links change with tank metadata, independently of sale history.
export const getTankDirectory = unstable_cache(
  async (): Promise<TankDirectoryEntry[]> => {
    if (!isDatabaseConfigured()) return [];

    const rawTanks = await getDb()
      .select({
        tankId: tanks.tankId,
        name: tanks.name,
        tier: tanks.tier,
        nation: tanks.nation,
        type: tanks.type,
      })
      .from(tanks)
      .where(or(eq(tanks.isPremium, true), eq(tanks.isGift, true)))
      .orderBy(asc(tanks.tankId));

    const premiumTanks = rawTanks.filter(
      (tank) => !isUnachievableTank(tank.tankId, tank.name)
    );
    const slugMap = buildTankSlugMap(premiumTanks);

    return premiumTanks.map((tank) => ({
      ...tank,
      slug: slugMap.get(tank.tankId) ?? slugifyTankName(tank.name),
    }));
  },
  ["tank-directory"],
  { revalidate: 86400, tags: [TANK_METADATA_CACHE_TAG] }
);

async function fetchSitemapTanksUncached(): Promise<SitemapTankEntry[]> {
  if (!isDatabaseConfigured()) return [];

  const db = getDb();

  // Parallel queries + SQL GROUP BY MAX(starts_at) instead of fetching all 1,000+ raw sales rows
  const [rawPremiumTanks, latestSales] = await Promise.all([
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

  const premiumTanks = rawPremiumTanks.filter(
    (t) => !isUnachievableTank(t.tankId, t.name)
  );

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
    revalidate: 7200,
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
