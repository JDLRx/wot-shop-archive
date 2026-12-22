import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pg-proxy";
import { getTankBySlug, getTankDetail } from "@/lib/queries";
import { invalidateTankSales, tankSalesCacheTag, TANK_METADATA_CACHE_TAG } from "@/lib/catalog-cache";
import { revalidateTag } from "next/cache";

const mocks = vi.hoisted(() => ({
  database: vi.fn(),
  entries: new Map<string, { value: unknown; tags: string[] }>(),
  invalidate: vi.fn(),
}));
vi.mock("@/db", async () => ({
  ...(await import("@/db/schema")),
  getDb: mocks.database,
  isDatabaseConfigured: () => true,
}));
vi.mock("@/lib/tank-images", () => ({ withWebsiteTankImages: async (items: unknown[]) => items }));
vi.mock("next/cache", () => ({
  unstable_cache: (load: (...args: unknown[]) => Promise<unknown>, keys: string[], options: { tags: string[] }) =>
    async (...args: unknown[]) => {
      const key = JSON.stringify([keys, args]);
      if (!mocks.entries.has(key)) mocks.entries.set(key, { value: await load(...args), tags: options.tags });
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
const reads: string[] = [];

beforeEach(() => {
  mocks.entries.clear();
  mocks.invalidate.mockClear();
  reads.length = 0;
  price = "10";
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T12:59:00Z"));
  mocks.database.mockReturnValue(drizzle(async (query, params) => {
    if (query.includes('from "sales"')) {
      const id = Number(params[0]);
      reads.push(`sales:${id}`);
      return { rows: [sale(id, id === 1 ? price : "20")] };
    }
    if (query.includes('from "tanks"')) {
      if (query.includes('where "tanks"."tank_id"')) {
        reads.push(`metadata:${params[0]}`);
        return { rows: [first, second].filter((row) => row[0] === params[0]) };
      }
      reads.push("index");
      return { rows: [first, second] };
    }
    throw new Error("Unexpected fixture query " + query);
  }));
});

afterEach(() => {
  vi.useRealTimers();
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
