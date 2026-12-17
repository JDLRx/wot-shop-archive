import { and, asc, count, desc, eq, max, or } from "drizzle-orm";
import {
  getDb,
  isDatabaseConfigured,
  processedArticles,
  sales,
  subscriptions,
  syncStatus,
  tanks,
  type Sale,
  type Tank,
} from "@/db";
import { buildTankSlugMap, slugifyTankName } from "@/lib/normalize";

export interface TankWithSaleSummary {
  tankId: number;
  slug: string;
  name: string;
  shortName: string;
  tier: number;
  nation: string;
  type: string;
  isPremium: boolean;
  isGift: boolean;
  priceGold: number | null;
  bigIcon: string | null;
  contourIcon: string | null;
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
    sourceTitle: string | null;
    sourceType: string;
  } | null;
  isOnSaleNow: boolean;
  saleCount: number;
}

export interface TankDetailData {
  tank: Tank;
  sales: Sale[];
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
  tank: Tank;
  slug: string;
  sales: Sale[];
  isOnSaleNow: boolean;
  relatedTanks: RelatedTankItem[];
}

export interface DataFreshness {
  lastCheckedAt: string | null;
  lastTankSyncAt: string | null;
}

export async function getTanksWithSales(options?: {
  includeTechTree?: boolean;
}): Promise<{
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

  const tankRows = options?.includeTechTree
    ? await db.select().from(tanks).orderBy(desc(tanks.tier), tanks.name)
    : await db
        .select()
        .from(tanks)
        .where(or(eq(tanks.isPremium, true), eq(tanks.isGift, true)))
        .orderBy(desc(tanks.tier), tanks.name);

  const saleRows = await db
    .select()
    .from(sales)
    .orderBy(desc(sales.startsAt), desc(sales.id));

  const salesByTank = new Map<number, Sale[]>();
  for (const s of saleRows) {
    const list = salesByTank.get(s.tankId);
    if (list) list.push(s);
    else salesByTank.set(s.tankId, [s]);
  }

  const now = Date.now();
  const slugMap = buildTankSlugMap(tankRows);

  const combined: TankWithSaleSummary[] = tankRows.map((t) => {
    const tankSales = salesByTank.get(t.tankId) ?? [];
    const latest = tankSales[0] ?? null;

    const isOnSaleNow = tankSales.some((s) => {
      const start = s.startsAt.getTime();
      const end = s.endsAt
        ? s.endsAt.getTime()
        : start + 7 * 24 * 60 * 60 * 1000;
      return start <= now && now <= end;
    });

    return {
      tankId: t.tankId,
      slug: slugMap.get(t.tankId) ?? slugifyTankName(t.name),
      name: t.name,
      shortName: t.shortName,
      tier: t.tier,
      nation: t.nation,
      type: t.type,
      isPremium: t.isPremium,
      isGift: t.isGift,
      priceGold: t.priceGold,
      bigIcon: t.bigIcon,
      contourIcon: t.contourIcon,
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
            sourceTitle: latest.sourceTitle,
            sourceType: latest.sourceType,
          }
        : null,
      isOnSaleNow,
      saleCount: tankSales.length,
    };
  });

  // Sort: currently on sale first, then most recently sold, then highest tier
  combined.sort((a, b) => {
    if (a.isOnSaleNow !== b.isOnSaleNow) return a.isOnSaleNow ? -1 : 1;
    const aTime = a.lastSale ? new Date(a.lastSale.startsAt).getTime() : 0;
    const bTime = b.lastSale ? new Date(b.lastSale.startsAt).getTime() : 0;
    if (aTime !== bTime) return bTime - aTime;
    if (a.tier !== b.tier) return b.tier - a.tier;
    return a.name.localeCompare(b.name);
  });

  const [statusRows, lastArticleRow, lastTankRow] = await Promise.all([
    db.select().from(syncStatus).catch(() => []),
    db
      .select({ latest: max(processedArticles.processedAt) })
      .from(processedArticles),
    db.select({ latest: max(tanks.updatedAt) }).from(tanks),
  ]);

  const statusByKey = new Map(statusRows.map((r) => [r.key, r.lastRunAt]));
  const lastCheckedDate =
    statusByKey.get("offers_check") ?? lastArticleRow[0]?.latest ?? null;
  const lastTankSyncDate =
    statusByKey.get("tank_sync") ?? lastTankRow[0]?.latest ?? null;

  return {
    configured: true,
    tanks: combined,
    freshness: {
      lastCheckedAt: lastCheckedDate ? lastCheckedDate.toISOString() : null,
      lastTankSyncAt: lastTankSyncDate ? lastTankSyncDate.toISOString() : null,
    },
  };
}

export async function getTankDetail(
  tankId: number
): Promise<TankDetailData | null> {
  if (!isDatabaseConfigured()) return null;
  const db = getDb();

  const [tank] = await db
    .select()
    .from(tanks)
    .where(eq(tanks.tankId, tankId))
    .limit(1);

  if (!tank) return null;

  const tankSales = await db
    .select()
    .from(sales)
    .where(eq(sales.tankId, tankId))
    .orderBy(desc(sales.startsAt), desc(sales.id));

  const now = Date.now();
  const isOnSaleNow = tankSales.some((s) => {
    const start = s.startsAt.getTime();
    const end = s.endsAt
      ? s.endsAt.getTime()
      : start + 7 * 24 * 60 * 60 * 1000;
    return start <= now && now <= end;
  });

  return { tank, sales: tankSales, isOnSaleNow };
}

export async function getTankBySlug(
  rawSlug: string
): Promise<TankPageData | null> {
  if (!isDatabaseConfigured()) return null;
  const normalizedSlug = rawSlug.trim().toLowerCase();
  if (!normalizedSlug) return null;

  const db = getDb();
  const premiumTanks = await db
    .select()
    .from(tanks)
    .where(or(eq(tanks.isPremium, true), eq(tanks.isGift, true)))
    .orderBy(asc(tanks.tankId));

  const slugMap = buildTankSlugMap(premiumTanks);

  let matched: Tank | undefined = premiumTanks.find(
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

  // Secondary fallback: check non-premium tanks if someone linked directly
  if (!matched) {
    const allTanks = await db
      .select()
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
    .select()
    .from(sales)
    .where(eq(sales.tankId, matched.tankId))
    .orderBy(desc(sales.startsAt), desc(sales.id));

  const now = Date.now();
  const isOnSaleNow = tankSales.some((s) => {
    const start = s.startsAt.getTime();
    const end = s.endsAt
      ? s.endsAt.getTime()
      : start + 7 * 24 * 60 * 60 * 1000;
    return start <= now && now <= end;
  });

  // Up to 6 related premium/gift tanks (same tier and same class or nation)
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
    sales: tankSales,
    isOnSaleNow,
    relatedTanks,
  };
}

export async function getSitemapTanks(): Promise<
  { slug: string; lastModified: Date }[]
> {
  if (!isDatabaseConfigured()) return [];

  const db = getDb();
  const premiumTanks = await db
    .select({
      tankId: tanks.tankId,
      name: tanks.name,
      nation: tanks.nation,
      updatedAt: tanks.updatedAt,
    })
    .from(tanks)
    .where(or(eq(tanks.isPremium, true), eq(tanks.isGift, true)))
    .orderBy(asc(tanks.tankId));

  const saleRows = await db
    .select({
      tankId: sales.tankId,
      startsAt: sales.startsAt,
    })
    .from(sales)
    .orderBy(desc(sales.startsAt));

  const latestSaleByTank = new Map<number, Date>();
  for (const s of saleRows) {
    if (!latestSaleByTank.has(s.tankId)) {
      latestSaleByTank.set(s.tankId, s.startsAt);
    }
  }

  const slugMap = buildTankSlugMap(premiumTanks);

  return premiumTanks.map((t) => {
    const latestSale = latestSaleByTank.get(t.tankId);
    const lastModified =
      latestSale && latestSale.getTime() > t.updatedAt.getTime()
        ? latestSale
        : t.updatedAt;
    return {
      slug: slugMap.get(t.tankId) ?? slugifyTankName(t.name),
      lastModified,
    };
  });
}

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
