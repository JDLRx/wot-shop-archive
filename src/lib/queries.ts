import { and, count, desc, eq, or } from "drizzle-orm";
import { getDb, isDatabaseConfigured, sales, subscriptions, tanks, type Sale, type Tank } from "@/db";

export interface TankWithSaleSummary {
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

export async function getTanksWithSales(options?: {
  includeTechTree?: boolean;
}): Promise<{
  configured: boolean;
  tanks: TankWithSaleSummary[];
  stats: {
    totalTracked: number;
    activeSalesNow: number;
    totalSalesRecorded: number;
  };
}> {
  if (!isDatabaseConfigured()) {
    return {
      configured: false,
      tanks: [],
      stats: { totalTracked: 0, activeSalesNow: 0, totalSalesRecorded: 0 },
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
  let activeSalesNow = 0;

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

    if (isOnSaleNow) activeSalesNow++;

    return {
      tankId: t.tankId,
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

  return {
    configured: true,
    tanks: combined,
    stats: {
      totalTracked: combined.length,
      activeSalesNow,
      totalSalesRecorded: saleRows.length,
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
