import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchTanks: vi.fn(), syncImages: vi.fn(), storageConfigured: vi.fn(),
  getDb: vi.fn(), write: vi.fn(),
}));

vi.mock("@/lib/wargaming", () => ({ fetchAllWargamingTanks: mocks.fetchTanks }));
vi.mock("@/lib/tank-images", () => ({
  isTankImageStorageConfigured: mocks.storageConfigured,
  syncTankImages: mocks.syncImages,
}));
vi.mock("@/db", async () => ({ ...(await import("@/db/schema")), getDb: mocks.getDb, closeDb: async () => {} }));

const premium = { tankId: 1, name: "Premium", isPremium: true, isGift: false, bigIcon: null };
const gift = { tankId: 2, name: "Gift", isPremium: false, isGift: true, bigIcon: null };
const techTree = { tankId: 3, name: "Tech tree", isPremium: false, isGift: false, bigIcon: null };
const catalog = [premium, gift, techTree];
const originalArgs = [...process.argv];

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv("WG_APPLICATION_ID", "catalog-fixture");
  vi.spyOn(console, "log").mockImplementation(() => {});
  mocks.fetchTanks.mockResolvedValue(catalog);
  mocks.storageConfigured.mockReturnValue(true);
  mocks.syncImages.mockResolvedValue({ updated: 2, unchanged: 0, failed: 0, skipped: 0, deferred: 0 });
  mocks.write.mockReturnValue({ returning: async () => [] });
  mocks.getDb.mockReturnValue({ insert: () => ({ values: () => ({ onConflictDoUpdate: mocks.write }) }) });
});

afterEach(() => {
  process.argv = [...originalArgs];
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("weekly CLI audits all catalog images after the existing catalog synchronization", async () => {
  process.argv = ["node", "scripts/sync-tanks.ts"];
  await import("../scripts/sync-tanks");
  await vi.waitFor(() => expect(mocks.syncImages).toHaveBeenCalledWith(catalog, { verifyStored: true, maxNewFiles: 100 }));
  expect(mocks.fetchTanks).toHaveBeenCalledWith("catalog-fixture");
  expect(mocks.getDb).toHaveBeenCalledOnce();
  expect(mocks.write).toHaveBeenCalledTimes(2);
  expect(mocks.write.mock.invocationCallOrder[1]).toBeLessThan(mocks.syncImages.mock.invocationCallOrder[0]);
});

it("image-only CLI never accesses the database", async () => {
  process.argv = ["node", "scripts/sync-tanks.ts", "--images-only"];
  await import("../scripts/sync-tanks");
  await vi.waitFor(() => expect(mocks.syncImages).toHaveBeenCalledWith(catalog, { verifyStored: true }));
  expect(mocks.getDb).not.toHaveBeenCalled();
  expect(mocks.write).not.toHaveBeenCalled();
});

it("dry-run mode makes no database or image storage writes", async () => {
  process.argv = ["node", "scripts/sync-tanks.ts", "--images-only", "--dry-run"];
  await import("../scripts/sync-tanks");
  await vi.waitFor(() => expect(console.log).toHaveBeenCalledWith("--dry-run enabled; skipping database and image storage writes."));
  expect(mocks.getDb).not.toHaveBeenCalled();
  expect(mocks.syncImages).not.toHaveBeenCalled();
});
