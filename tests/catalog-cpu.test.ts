import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pg-proxy";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getTankBySlug, getTankDetail, getTankDirectory, getTanksWithSales } from "@/lib/queries";
import {
  FRESHNESS_CACHE_TAG,
  invalidateFreshness,
  invalidateTankSales,
  tankSalesCacheTag,
  TANK_METADATA_CACHE_TAG,
} from "@/lib/catalog-cache";
import { revalidateTag } from "next/cache";
import TankDirectoryPage, { metadata, revalidate } from "@/app/tanks/page";

const mocks = vi.hoisted(() => ({
  database: vi.fn(),
  entries: new Map<string, { value: unknown; tags: string[]; revalidate?: number }>(),
  invalidate: vi.fn(),
  images: vi.fn(async (items: unknown[]) => items),
}));
vi.mock("@/db", async () => ({
  ...(await import("@/db/schema")),
  getDb: mocks.database,
  isDatabaseConfigured: () => true,
}));
vi.mock("@/lib/tank-images", () => ({ withWebsiteTankImages: mocks.images }));
vi.mock("next/cache", () => ({
  unstable_cache: (load: (...args: unknown[]) => Promise<unknown>, keys: string[], options: { tags: string[]; revalidate?: number }) =>
    async (...args: unknown[]) => {
      const key = JSON.stringify([keys, args]);
      if (!mocks.entries.has(key)) mocks.entries.set(key, { value: await load(...args), ...options });
      return mocks.entries.get(key)?.value;
    },
  revalidateTag: (tag: string) => {
    mocks.invalidate(tag);
    for (const [key, entry] of mocks.entries) {
      if (entry.tags.includes(tag)) mocks.entries.delete(key);
    }
  },
}));

const first = [1, "First Tank", "First", 8, "germany", "heavyTank", true, false, 5000, null, 2];
const second = [2, "Second Tank", "Second", 8, "germany", "heavyTank", true, false, 4000, null, 1];
const start = "2026-12-22T13:00:00.000Z";
const end = "2026-12-22T14:00:00.000Z";
const sale = (tankId: number, price: string) => [tankId * 10, tankId, "premium_shop", price, "EUR", price, start, end, "rss_auto", "Offer", null, null];
let price = "10";
let lastChecked = "2026-12-22T10:00:00.000Z";
let lastTankSync = "2026-12-21T04:23:00.000Z";
const reads: string[] = [];
let directoryRows: Array<[number, string, number, string, string]>;

beforeEach(() => {
  mocks.entries.clear();
  mocks.invalidate.mockClear();
  mocks.images.mockClear();
  reads.length = 0;
  price = "10";
  lastChecked = "2026-12-22T10:00:00.000Z";
  lastTankSync = "2026-12-21T04:23:00.000Z";
  directoryRows = [
    [43521, "IS-6 FL", 8, "ussr", "heavyTank"],
    [54657, "Bofors Tornvagn", 8, "sweden", "heavyTank"],
    [58369, "T-34-85 Rudy", 6, "ussr", "mediumTank"],
    [58370, "T-34-85 Rudy", 6, "poland", "mediumTank"],
  ];
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T12:59:00Z"));
  const db = drizzle(async (query, params) => {
    if (query.includes('from "sync_status"')) {
      reads.push("sync_status");
      return {
        rows: [
          ["offers_check", lastChecked, "Checked RSS feed; no new articles."],
          ["tank_sync", lastTankSync, "Synced catalog."],
        ],
      };
    }
    if (query.includes("WITH stats AS")) {
      reads.push("catalog_sales");
      return { rows: [] };
    }
    if (query.includes('from "sales"')) {
      const id = Number(params[0]);
      reads.push(`sales:${id}`);
      return { rows: [sale(id, id === 1 ? price : "20")] };
    }
    if (query.includes('from "tanks"')) {
      if (query.includes('select "tank_id", "name", "tier", "nation", "type" from "tanks"')) {
        reads.push("directory");
        expect(query).toContain('("tanks"."is_premium" = $1 or "tanks"."is_gift" = $2)');
        expect(query).toContain('order by "tanks"."tank_id" asc');
        return { rows: directoryRows };
      }
      if (query.includes('order by "tanks"."tier" desc')) {
        reads.push("catalog_tanks");
        return {
          rows: [first, second].map(([tankId, name, shortName, tier, nation, type, , , priceGold, bigIcon, watchersCount]) => [
            tankId, name, shortName, tier, nation, type, priceGold, bigIcon, watchersCount,
          ]),
        };
      }
      if (query.includes('where "tanks"."tank_id"')) {
        reads.push(`metadata:${params[0]}`);
        return { rows: [first, second].filter((row) => row[0] === params[0]) };
      }
      reads.push("index");
      return { rows: [first, second] };
    }
    throw new Error("Unexpected fixture query " + query);
  });
  const origExecute = db.execute.bind(db);
  db.execute = (async (...args: Parameters<typeof origExecute>) => ({
    rows: await origExecute(...args),
  })) as unknown as typeof db.execute;
  mocks.database.mockReturnValue(db);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shares index and raw sales across pages and API, invalidating only changed sale history", async () => {
  expect((await getTankBySlug("first-tank"))?.sales[0].priceAmount).toBe("10");
  expect((await getTankBySlug("second-tank"))?.sales[0].priceAmount).toBe("20");
  expect((await getTankDetail(1))?.sales[0].priceAmount).toBe("10");
  expect(reads).toEqual(["index", "sales:1", "sales:2", "metadata:1"]);
  price = "14";
  invalidateTankSales([1, 1]);
  expect(mocks.invalidate.mock.calls).toEqual([[tankSalesCacheTag(1)], ["catalog"]]);
  expect(mocks.invalidate).not.toHaveBeenCalledWith(TANK_METADATA_CACHE_TAG);
  expect((await getTankBySlug("second-tank"))?.sales[0].priceAmount).toBe("20");
  expect((await getTankBySlug("first-tank"))?.sales[0].priceAmount).toBe("14");
  expect((await getTankDetail(1))?.sales[0].priceAmount).toBe("14");
  expect(reads).toEqual(["index", "sales:1", "sales:2", "metadata:1", "sales:1"]);
  invalidateTankSales([]);
  expect(mocks.invalidate).toHaveBeenCalledTimes(2);
});

it("recomputes active state on cached histories across start and end boundaries", async () => {
  expect((await getTankBySlug("first-tank"))?.isOnSaleNow).toBe(false);
  vi.setSystemTime(new Date(start));
  expect((await getTankBySlug("first-tank"))?.isOnSaleNow).toBe(true);
  expect((await getTankDetail(1))?.isOnSaleNow).toBe(true);
  vi.setSystemTime(new Date("2026-12-22T14:00:00.001Z"));
  expect((await getTankBySlug("first-tank"))?.isOnSaleNow).toBe(false);
  expect((await getTankDetail(1))?.isOnSaleNow).toBe(false);
  expect(reads.filter((query) => query === "sales:1")).toHaveLength(1);
});

it("normalizes valid slugs and does not query sales for invalid slugs", async () => {
  expect((await getTankBySlug(" FIRST-TANK "))?.slug).toBe("first-tank");
  expect(await getTankBySlug("constructor")).toBeNull();
  expect(await getTankBySlug("missing-tank")).toBeNull();
  expect(reads.filter((query) => query === "index")).toHaveLength(2); // premium and fallback
  expect(reads.filter((query) => query.startsWith("sales:"))).toEqual(["sales:1"]);
});

it("refreshes the warm shared index when its metadata version is invalidated", async () => {
  await getTankBySlug("first-tank");
  await getTankBySlug("second-tank");
  expect(reads.filter((query) => query === "index")).toHaveLength(1);
  revalidateTag(TANK_METADATA_CACHE_TAG);
  await getTankBySlug("second-tank");
  expect(reads.filter((query) => query === "index")).toHaveLength(2);
  expect(reads.filter((query) => query === "sales:2")).toHaveLength(1);
});

it("keeps directory links cached across sale changes and refreshes on metadata changes", async () => {
  const entries = await getTankDirectory();
  expect(entries.map((tank) => tank.slug)).toEqual([
    "bofors-tornvagn", "t-34-85-rudy-ussr", "t-34-85-rudy-poland",
  ]);
  expect([...mocks.entries.values()]).toEqual([
    { value: entries, tags: [TANK_METADATA_CACHE_TAG], revalidate: 86400 },
  ]);

  directoryRows[1][1] = "Renamed Tank";
  invalidateTankSales([54657]);
  expect(await getTankDirectory()).toEqual(entries);
  expect(reads).toEqual(["directory"]);

  revalidateTag(TANK_METADATA_CACHE_TAG);
  expect((await getTankDirectory())[0].slug).toBe("renamed-tank");
  expect(reads).toEqual(["directory", "directory"]);
  expect(mocks.images).not.toHaveBeenCalled();
});

it("server-renders every canonical directory link with its own page canonical", async () => {
  vi.stubGlobal("React", React);
  const markup = renderToStaticMarkup(await TankDirectoryPage());

  expect(markup.match(/href="\/tank\/[^\"]+"/g)).toEqual([
    'href="/tank/bofors-tornvagn"',
    'href="/tank/t-34-85-rudy-ussr"',
    'href="/tank/t-34-85-rudy-poland"',
  ]);
  expect(markup).toContain('id="tier-8"');
  expect(markup).toContain('id="tier-6"');
  expect(markup).not.toContain("<img");
  expect(metadata.alternates?.canonical).toBe("/tanks");
  expect(revalidate).toBe(86400);
  expect(reads).toEqual(["directory"]);
  expect(mocks.images).not.toHaveBeenCalled();
});

it("refreshes sync freshness without re-querying the cached tank catalog", async () => {
  const initial = await getTanksWithSales();
  expect(initial.freshness).toEqual({
    lastCheckedAt: "2026-12-22T10:00:00.000Z",
    lastTankSyncAt: "2026-12-21T04:23:00.000Z",
  });
  expect([...reads].sort()).toEqual(["catalog_sales", "catalog_tanks", "sync_status"]);
  reads.length = 0;

  lastChecked = "2026-12-22T12:17:00.000Z";
  invalidateFreshness();
  expect(mocks.invalidate.mock.calls).toEqual([[FRESHNESS_CACHE_TAG]]);

  const updated = await getTanksWithSales();
  expect(updated.freshness).toEqual({
    lastCheckedAt: "2026-12-22T12:17:00.000Z",
    lastTankSyncAt: "2026-12-21T04:23:00.000Z",
  });
  expect(updated.tanks).toHaveLength(2);
  expect(reads).toEqual(["sync_status"]);
});
