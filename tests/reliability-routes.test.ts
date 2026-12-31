import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pg-proxy";
import { POST as createSale } from "@/app/api/admin/sales/route";
import { POST as subscribe } from "@/app/api/subscribe/route";
import { GET as confirm } from "@/app/api/confirm/route";
import { POST as manage } from "@/app/api/alerts/manage-link/route";
import { POST as cron } from "@/app/api/cron/check-offers/route";
import { runCheckOffers } from "@/lib/check-offers-runner";
import { POST as invalidateCatalog } from "@/app/api/cron/invalidate-catalog/route";
import { revalidateTag } from "next/cache";

const mocks = vi.hoisted(() => ({
  db: vi.fn(),
  configured: vi.fn(),
  send: vi.fn(),
  dispatch: vi.fn(),
  pending: vi.fn(),
  rss: vi.fn(),
  article: vi.fn(),
  generate: vi.fn(),
  leaseBusy: false,
}));

vi.mock("@/db", async () => ({
  ...(await import("@/db/schema")),
  isDatabaseConfigured: () => true,
  getDb: mocks.db,
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }));
vi.mock("@/lib/queries", () => ({ CATALOG_CACHE_TAG: "catalog", syncTankWatchersCount: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: true }) }));
vi.mock("@/lib/email", () => ({
  isEmailConfigured: mocks.configured,
  sendVerificationEmail: mocks.send,
  sendManageAlertsEmail: mocks.send,
}));
vi.mock("@/lib/notifications", () => ({
  dispatchSaleNotifications: mocks.dispatch,
  dispatchPendingSaleNotifications: mocks.pending,
}));
vi.mock("@/lib/rss-parser", async (original) => ({
  ...(await original<typeof import("@/lib/rss-parser")>()),
  fetchWotEuRss: mocks.rss,
  fetchArticleHtmlWithMeta: mocks.article,
}));
vi.mock("@google/genai", async (original) => ({
  ...(await original<typeof import("@google/genai")>()),
  GoogleGenAI: class { models = { generateContent: mocks.generate }; },
}));

const email = "player@example.org";
const now = new Date("2026-12-21T12:00:00Z");
const old = "2026-12-10T12:00:00.000Z";
const cutoff = "2026-12-14T12:00:00.000Z";
const url = "https://worldoftanks.eu/en/news/specials/lowe/";
const item = { link: url, title: "Lowe offer", pubDate: now, description: "", categories: [] };
const tank = [1, "Lowe", "Lowe", "lowe", 8, "germany", "heavyTank", true, false, 5000, null, null, 0, old];
const sub = [9, email, 1, false, "original", "unsubscribe", old, null, now.toISOString()];
const queries: { sql: string; args: unknown[] }[] = [];
const rows: unknown[][][] = [];

// Run real Drizzle query construction and mapping without connecting to Neon.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  vi.stubEnv("ADMIN_SECRET", "test-secret");
  vi.stubEnv("CRON_SECRET", "test-secret");
  vi.stubEnv("SESSION_SECRET", "test-session");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("OFFER_CHECK_EXECUTION", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  queries.length = rows.length = 0;
  mocks.leaseBusy = false;
  mocks.db.mockReturnValue(drizzle(async (sql, args) => {
    queries.push({ sql, args });
    if (args.includes("offer_check_lease")) {
      return { rows: sql.startsWith("insert") && !mocks.leaseBusy ? [["offer_check_lease"]] : [] };
    }
    return { rows: rows.shift() ?? [] };
  }));
  mocks.configured.mockReturnValue(true);
  mocks.pending.mockResolvedValue([]);
  mocks.rss.mockResolvedValue([]);
  mocks.article.mockResolvedValue({
    status: 200, finalUrl: url, html: "<article><h1>Lowe offer</h1></article>",
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function request(body: object) {
  return new Request("https://example.org/api", {
    method: "POST",
    headers: { authorization: "Bearer test-secret" },
    body: JSON.stringify(body),
  });
}

it.each([false, true])("persists manual notification intent for notifySubscribers=%s", async (notifySubscribers) => {
  rows.push([tank], [[7]]);
  const response = await createSale(request({
    tankId: 1, channel: "premium_shop", startsAt: old, notifySubscribers,
  }));
  expect(response.status).toBe(200);
  const insert = queries[1];
  expect(insert.sql).toContain('"notified_at"');
  expect(insert.sql).toContain('"ending_notified_at"');
  const expected = notifySubscribers ? null : now.toISOString();
  expect(insert.args.slice(-2)).toEqual([expected, expected]);
  expect(mocks.dispatch).toHaveBeenCalledTimes(notifySubscribers ? 1 : 0);
});

it("rejects a reversed manual sale before any database operation", async () => {
  const response = await createSale(request({
    tankId: 1, channel: "premium_shop", startsAt: now, endsAt: old,
  }));
  expect(response.status).toBe(400);
  expect(queries).toHaveLength(0);
});

it("retains the pending status without disclosing any other tank", async () => {
  rows.push([tank], [], [[now.toISOString()]]);
  const response = await subscribe(request({ email, tankId: 1 }));
  expect(await response.json()).toEqual({
    status: "confirmation_pending", tankId: 1, message: expect.any(String),
  });
  expect(mocks.send).not.toHaveBeenCalled();
});

it("returns 503 before writing a token or cooldown without SMTP", async () => {
  mocks.configured.mockReturnValue(false);
  expect((await subscribe(request({ email, tankId: 1 }))).status).toBe(503);
  expect(queries.some((q) => /^(update|insert)/.test(q.sql))).toBe(false);
});

it.each([false, true])("limits rollback to this pending send, resend=%s", async (resend) => {
  rows.push([tank], resend ? [sub] : [], [], [[9]]);
  mocks.send.mockRejectedValueOnce(new Error("Mailbox rejected " + email));
  expect((await subscribe(request({ email, tankId: 1 }))).status).toBe(500);
  const rollback = queries.at(-1)!;
  expect(rollback.sql.startsWith(resend ? "update" : "delete")).toBe(true);
  expect(rollback.sql.split(" where ")[1]).toMatch(/"id" = .*"verified" = .*"verify_token" = /);
  expect(rollback.args.slice(-3)).toEqual([9, false, mocks.send.mock.calls[0][0].verifyToken]);
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(email);
});

it("skips sending if a concurrent confirmation wins the resend race", async () => {
  rows.push([tank], [sub], [], []);
  const response = await subscribe(request({ email, tankId: 1 }));
  expect(response.status).toBe(200);
  expect(mocks.send).not.toHaveBeenCalled();
  expect(queries.at(-1)?.args.slice(-3)).toEqual([9, false, "original"]);
});

it("redacts management email failures", async () => {
  rows.push([[1]]);
  mocks.send.mockRejectedValueOnce(new Error("Mailbox rejected " + email));
  expect((await manage(request({ email }))).status).toBe(500);
  expect(console.error).toHaveBeenCalledWith(expect.any(String), "Mailbox rejected [redacted-email]");
});

function openConfirmation() {
  return confirm(new Request("https://example.org/api/confirm?token=original", {
    headers: { "user-agent": "Mozilla/5.0" },
  }));
}

it("rejects a legacy verified token without minting a session", async () => {
  const verified = [...sub];
  verified[3] = true;
  rows.push([[...verified, "Lowe", 8]]);
  const response = await openConfirmation();
  expect(response.headers.get("location")).toContain("invalid_token");
  expect(response.headers.has("set-cookie")).toBe(false);
  expect(queries).toHaveLength(1);
});

it("rejects a stale clicked token when no resend exists", async () => {
  const expired = [...sub];
  expired[8] = null;
  rows.push([[...expired, "Lowe", 8]]);
  const response = await openConfirmation();
  expect(response.headers.get("location")).toContain("invalid_token");
  expect(response.headers.has("set-cookie")).toBe(false);
  expect(queries[1].sql).toContain('delete from "subscriptions"');
});

it("uses the last issue date for fresh resends and bulk confirmation", async () => {
  rows.push([[...sub, "Lowe", 8]], [[1]], [[2]], [[1], [2]]);
  const response = await openConfirmation();
  expect(response.headers.get("location")).toContain("count=2");
  const bulk = queries[2];
  expect(bulk.sql).toMatch(/coalesce\(.*"last_verification_sent_at", .*"created_at"\) >= /);
  expect(bulk.args.slice(-3)).toEqual([email, false, cutoff]);
});

it.each([false, true])("returns 503 and still runs recovery on RSS failure, due=%s", async (due) => {
  mocks.rss.mockRejectedValueOnce(new Error("feed unavailable"));
  rows.push(due ? [[url, "retry_1", old, item.title, old]] : []);
  if (due) rows.push([tank]);
  const response = await cron(request({}));
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({
    ok: false, rssError: "feed unavailable", dueRetryCount: Number(due),
  });
  expect(mocks.article).toHaveBeenCalledTimes(Number(due));
  expect(mocks.pending).toHaveBeenCalledWith(now);
  expect(queries.some((q) => q.args.includes("offers_check"))).toBe(false);
});

it("updates successful cron health and prunes only stale unverified issues", async () => {
  const response = await cron(request({}));
  expect(await response.json()).toMatchObject({ ok: true, rssError: null });
  expect(queries.some((q) => q.args.includes("offers_check"))).toBe(true);
  const prune = queries.find((q) => q.sql.startsWith('delete from "subscriptions"'))!;
  expect(prune.sql).toMatch(/"verified" = .*coalesce\(.*"last_verification_sent_at", .*"created_at"\) < /);
  expect(prune.args).toEqual([false, cutoff]);
  expect(vi.mocked(revalidateTag).mock.calls).toEqual([["freshness"]]);
});

it.each([false, true])("invalidates a committed sale even if notification recovery fails: %s", async (fails) => {
  vi.stubEnv("GEMINI_API_KEY", "fixture");
  mocks.rss.mockResolvedValueOnce([item]);
  mocks.article.mockResolvedValueOnce({
    status: 200, finalUrl: url, html: "<article><h1>Lowe offer</h1><p>Buy Lowe in the premium shop.</p></article>",
  });
  mocks.generate.mockResolvedValueOnce({ text: JSON.stringify({
    isTankSale: true, summary: "Lowe sale", offers: [{ tankId: 1, channel: "premium_shop", priceAmount: 12, currency: "EUR", priceLabel: null }],
  }) });
  rows.push([], [], [tank], [[7]]);
  if (fails) mocks.pending.mockRejectedValueOnce(new Error("Fixture delivery failure"));
  const response = await cron(request({}));
  expect(response.status).toBe(fails ? 500 : 200);
  if (!fails) expect(await response.json()).toMatchObject({ totalNewSales: 1, changedTankIds: [1] });
  expect(vi.mocked(revalidateTag).mock.calls).toEqual(
    fails ? [["tank-sales:1"], ["catalog"]] : [["tank-sales:1"], ["catalog"], ["freshness"]]
  );
});

it("prevents simultaneous offer checks and disables the old hosted scanner in offload mode", async () => {
  mocks.leaseBusy = true;
  expect((await cron(request({}))).status).toBe(409);
  expect(mocks.rss).not.toHaveBeenCalled();
  vi.stubEnv("OFFER_CHECK_EXECUTION", "github");
  const count = queries.length;
  expect((await cron(request({}))).status).toBe(409);
  expect(queries).toHaveLength(count);
  expect(mocks.rss).not.toHaveBeenCalled();
});

it("authenticates and validates invalidation callbacks and targets only changed tank IDs", async () => {
  expect((await invalidateCatalog(new Request("https://example.org/api", { method: "POST" }))).status).toBe(401);
  const callback = (body: object) => new Request("https://example.org/api?kind=tanks", {
    method: "POST", headers: { authorization: "Bearer test-secret" }, body: JSON.stringify(body),
  });
  expect((await invalidateCatalog(callback({ tankIds: [0] }))).status).toBe(400);
  expect(revalidateTag).not.toHaveBeenCalled();
  expect((await invalidateCatalog(callback({ tankIds: [1, 1, 2] }))).status).toBe(200);
  expect(vi.mocked(revalidateTag).mock.calls).toEqual([["tank-sales:1"], ["tank-sales:2"], ["catalog"]]);
});

it("recovers committed offloaded sales using a durable watermark and advances only after invalidation", async () => {
  rows.push([[old]], [[1], [2]]);
  const callback = request({});
  expect((await invalidateCatalog(callback)).status).toBe(200);
  expect(vi.mocked(revalidateTag).mock.calls).toEqual([["tank-sales:1"], ["tank-sales:2"], ["catalog"], ["freshness"]]);
  expect(queries[1].sql).toContain('"sales"."created_at"');
  expect(queries[2].args).toContain("offer_cache_invalidation");
  vi.mocked(revalidateTag).mockClear();
  rows.push([[old]], []);
  expect((await invalidateCatalog(request({}))).status).toBe(200);
  expect(vi.mocked(revalidateTag).mock.calls).toEqual([["freshness"]]);
  vi.mocked(revalidateTag).mockClear();
  expect((await invalidateCatalog(new Request("https://example.org/api?kind=freshness", {
    method: "POST", headers: { authorization: "Bearer test-secret" },
  }))).status).toBe(200);
  expect(vi.mocked(revalidateTag).mock.calls).toEqual([["freshness"]]);
  vi.mocked(revalidateTag).mockClear();
  expect((await invalidateCatalog(new Request("https://example.org/api?kind=metadata", {
    method: "POST", headers: { authorization: "Bearer test-secret" },
  }))).status).toBe(200);
  expect(vi.mocked(revalidateTag).mock.calls).toEqual([["tank-metadata"], ["catalog"], ["freshness"]]);
  vi.mocked(revalidateTag).mockImplementationOnce(() => { throw new Error("temporary cache failure"); });
  const count = queries.length;
  rows.push([[old]], [[1]]);
  expect((await invalidateCatalog(request({}))).status).toBe(503);
  expect(queries).toHaveLength(count + 2);
});

it.each([0, 1, 2, 3])("retries degraded Gemini verification after %i failures", async (attempt) => {
  vi.stubEnv("GEMINI_API_KEY", "fake-test-key");
  mocks.generate.mockRejectedValueOnce(new Error("429 rate limited"));
  // The fallback would conclude no sale for this article.
  mocks.article.mockResolvedValueOnce({
    status: 200, finalUrl: url, html: "<article><h1>Lowe rental only</h1></article>",
  });
  if (attempt === 0) {
    mocks.rss.mockResolvedValueOnce([item]);
    rows.push([], []);
  } else {
    rows.push([[url, "retry_" + attempt, old, item.title, old]]);
  }
  rows.push([tank]);
  const report = await runCheckOffers({ now });
  expect(mocks.generate).toHaveBeenCalledOnce();
  expect(report.scanned[0].action).toBe(attempt === 3 ? "retry_exhausted" : "retry_scheduled");
  const write = queries.find((q) => q.sql.startsWith('insert into "processed_articles"'))!;
  expect(write.args).toContain(attempt === 3 ? "error_exhausted" : "retry_" + (attempt + 1));
  expect(write.args).not.toContain("no_tank_sale");
});
