import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BlobNotFoundError } from "@vercel/blob";
import { GET } from "@/app/api/tank-images/[filename]/route";
import { POST as syncOffers } from "@/app/api/cron/sync-tank-images/route";
import { sendSaleAlertEmail, sendVerificationEmail } from "@/lib/email";
import { getHostedTankImageUrl, syncTankImages } from "@/lib/tank-images";

const mocks = vi.hoisted(() => ({ sendMail: vi.fn(), get: vi.fn(), head: vi.fn(), list: vi.fn(), put: vi.fn(), db: vi.fn() }));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: mocks.sendMail }) } }));
vi.mock("@vercel/blob", async (original) => ({
  ...(await original<typeof import("@vercel/blob")>()), get: mocks.get, head: mocks.head, list: mocks.list, put: mocks.put,
}));
vi.mock("@/db", async () => ({ ...(await import("@/db/schema")), getDb: mocks.db, isDatabaseConfigured: () => true }));

const baseUrl = "https://wotalerts.com";
const tankId = 123;
const source = "https://api.worldoftanks.eu/static/2.77.0/wot/encyclopedia/vehicle/italy-It13_Progetto_M35_mod_46.png";
const hosted = `${baseUrl}/api/tank-images/${tankId}.png`;
const tank = { tankId, bigIcon: source };
const png = readFileSync(process.env.TANK_IMAGE_TEST_FIXTURE || "public/favicon-96x96.png");
const sha = createHash("sha256").update(png).digest("hex");
const registryPath = "tank-images/registry.json";
const files = new Map<string, { bytes: Buffer; type: string; etag: string }>();

function pngResponse(bytes = png) {
  return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "image/png" } });
}

function requestImage(filename = `${tankId}.png`) {
  return GET(new Request(hosted), { params: Promise.resolve({ filename }) });
}

function registry() {
  return JSON.parse(files.get(registryPath)!.bytes.toString());
}

function storedPngs() {
  return [...files.keys()].filter((path) => path.endsWith(".png"));
}

beforeEach(() => {
  vi.clearAllMocks();
  files.clear();
  vi.stubEnv("NEXT_PUBLIC_APP_URL", baseUrl);
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "fixture-only");
  vi.stubEnv("SMTP_USER", "fixture");
  vi.stubEnv("SMTP_PASS", "fixture");
  vi.stubEnv("CRON_SECRET", "fixture-cron");
  mocks.get.mockImplementation(async (path: string) => {
    const file = files.get(path);
    return file ? { statusCode: 200, stream: new Response(new Uint8Array(file.bytes)).body,
      blob: { etag: file.etag, contentType: file.type, size: file.bytes.length } } : null;
  });
  mocks.head.mockImplementation(async (path: string) => {
    const file = files.get(path);
    if (!file) throw new BlobNotFoundError();
    return { size: file.bytes.length };
  });
  mocks.list.mockImplementation(async ({ prefix }: { prefix: string }) => ({
    blobs: [...files].filter(([path]) => path.startsWith(prefix)).map(([pathname, file]) => ({ pathname, size: file.bytes.length })),
    hasMore: false,
  }));
  mocks.put.mockImplementation(async (path: string, value: string | Buffer, options: { contentType: string; ifMatch?: string; allowOverwrite?: boolean; access: string }) => {
    expect(options.access).toBe("private");
    const previous = files.get(path);
    if (previous && (!options.allowOverwrite || previous.etag !== options.ifMatch)) throw new Error("Concurrent write");
    const bytes = Buffer.from(value);
    files.set(path, { bytes, type: options.contentType, etag: createHash("sha256").update(bytes).digest("hex") });
    return {};
  });
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => pngResponse()));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("stores immutable PNG bytes and records their tank, source, checksum and size", async () => {
  expect(await syncTankImages([tank])).toEqual({ updated: 1, unchanged: 0, failed: 0, skipped: 0, deferred: 0 });
  expect(mocks.get).toHaveBeenCalledWith(registryPath, expect.objectContaining({
    useCache: false, headers: { "Accept-Encoding": "identity" },
  }));
  expect(storedPngs()).toEqual([`tank-images/files/${sha}.png`]);
  expect(registry()[tankId]).toMatchObject({ source, sha256: sha, size: png.length, checkedAt: expect.any(String) });
  const response = await requestImage();
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("image/png");
  expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
  expect(fetch).toHaveBeenCalledTimes(1); // Delivery reads only Blob.
});

it("avoids downloads and writes when a source has not changed", async () => {
  await syncTankImages([tank]);
  mocks.put.mockClear();
  vi.mocked(fetch).mockClear();
  expect(await syncTankImages([tank])).toMatchObject({ unchanged: 1, updated: 0 });
  expect(fetch).not.toHaveBeenCalled();
  expect(mocks.put).not.toHaveBeenCalled();
});

it("audits an unchanged weekly catalog and restores missing stored PNGs", async () => {
  await syncTankImages([tank]);
  mocks.put.mockClear();
  vi.mocked(fetch).mockClear();
  expect(await syncTankImages([tank], { verifyStored: true })).toMatchObject({ unchanged: 1 });
  expect(mocks.list).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
  expect(mocks.put).not.toHaveBeenCalled();

  files.delete(`tank-images/files/${sha}.png`);
  expect(await syncTankImages([tank], { verifyStored: true })).toMatchObject({ updated: 1, failed: 0 });
  expect(storedPngs()).toEqual([`tank-images/files/${sha}.png`]);
  expect((await requestImage()).status).toBe(200);
});

it("updates the registry for an upstream version change without uploading identical PNGs", async () => {
  await syncTankImages([tank]);
  mocks.put.mockClear();
  const nextSource = source.replace("2.77.0", "2.78.0");
  await syncTankImages([{ ...tank, bigIcon: nextSource }]);
  expect(registry()[tankId]).toMatchObject({ source: nextSource, sha256: sha });
  expect(mocks.put).toHaveBeenCalledTimes(1);
  expect(storedPngs()).toHaveLength(1);
});

it("uploads changed content and leaves the stable URL working", async () => {
  await syncTankImages([tank]);
  const changed = readFileSync("public/favicon-48x48.png");
  vi.mocked(fetch).mockResolvedValueOnce(pngResponse(changed));
  await syncTankImages([{ ...tank, bigIcon: source.replace("2.77.0", "2.78.0") }]);
  expect(storedPngs()).toHaveLength(2);
  expect(Buffer.from(await (await requestImage()).arrayBuffer())).toEqual(changed);
});

it("stores one copy for multiple tanks and resumes a bounded offer sync", async () => {
  const candidates = [tank, { ...tank, tankId: 456 }, { ...tank, tankId: 789 }];
  expect(await syncTankImages(candidates, { missingOnly: true, maxDownloads: 2 })).toMatchObject({ updated: 2, deferred: 1 });
  expect(mocks.put).toHaveBeenCalledTimes(2); // One PNG and one registry write.
  expect(await syncTankImages(candidates, { missingOnly: true, maxDownloads: 2 })).toMatchObject({ updated: 1, unchanged: 2, deferred: 0 });
  expect(storedPngs()).toHaveLength(1);
  expect(Object.keys(registry())).toHaveLength(3);
});

it("rotates a bounded queue so later tanks can be stored when earlier downloads fail", async () => {
  const candidates = [tank, { ...tank, tankId: 456 }, { ...tank, tankId: 789 }];
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }));
  expect(await syncTankImages(candidates, { missingOnly: true, maxDownloads: 1, rotation: 0 })).toMatchObject({ failed: 1, deferred: 2 });
  expect(await syncTankImages(candidates, { missingOnly: true, maxDownloads: 1, rotation: 1 })).toMatchObject({ updated: 1, deferred: 2 });
  expect(registry()[456]).toBeDefined();
  expect(registry()[tankId]).toBeUndefined();
});

it("returns a retryable failure without storage writes if the offer job's deadline has passed", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(await syncTankImages([tank], { missingOnly: true, signal: AbortSignal.abort() })).toMatchObject({ failed: 1 });
  expect(mocks.get).not.toHaveBeenCalled();
  expect(mocks.put).not.toHaveBeenCalled();
});

it("merges concurrent registry writes instead of losing previously stored tank entries", async () => {
  await syncTankImages([tank]);
  const originalPut = mocks.put.getMockImplementation()!;
  const concurrentId = 456;
  mocks.put.mockImplementationOnce(async (path, value, options) => {
    expect(path).toBe(registryPath);
    const entries = registry();
    entries[concurrentId] = entries[tankId];
    await originalPut(path, JSON.stringify(entries), options);
    throw new Error("Concurrent write");
  });
  expect(await syncTankImages([{ ...tank, tankId: 789 }])).toMatchObject({ updated: 1 });
  expect(Object.keys(registry())).toEqual(["123", "456", "789"]);
});

it("recovers after a failed upload or invalid PNG and omits untrusted sources", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response("fake", { headers: { "Content-Type": "image/png" } }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(await syncTankImages([tank])).toMatchObject({ failed: 1 });
  expect(files.size).toBe(0);
  expect((await requestImage()).status).toBe(404);
  expect(await syncTankImages([{ ...tank, bigIcon: "https://example.com/image.png" }])).toMatchObject({ skipped: 1 });
  expect(await syncTankImages([tank])).toMatchObject({ updated: 1 });
});

it("fills missing offer images in a separate authenticated read-only cron", async () => {
  await syncTankImages([tank]);
  const where = vi.fn().mockReturnValue({ orderBy: vi.fn().mockResolvedValue([{ ...tank, bigIcon: source.replace("2.77.0", "2.78.0") }, { ...tank, tankId: 456 }]) });
  mocks.db.mockReturnValue({ selectDistinct: () => ({ from: () => ({ innerJoin: () => ({ where }) }) }) });
  const makeRequest = (secret: string) => new Request(`${baseUrl}/api/cron/sync-tank-images`, {
    method: "POST", headers: { Authorization: `Bearer ${secret}` },
  });
  expect((await syncOffers(makeRequest("wrong"))).status).toBe(401);
  expect(mocks.db).not.toHaveBeenCalled();
  const result = await syncOffers(makeRequest("fixture-cron"));
  expect(await result.json()).toMatchObject({ ok: true, unchanged: 1, updated: 1 });
  expect(storedPngs()).toHaveLength(1);
  expect(registry()[tankId].source).toBe(source);
  expect((await requestImage("456.png")).status).toBe(200);
});

it("links verification and sale email images to the stable WoTAlerts URL", async () => {
  const params = {
    to: "fixture@example.invalid", tankId, tankName: "Progetto M35 mod. 46", tankTier: 8,
    tankBigIcon: source, unsubscribeToken: "fixture-token",
  };
  await sendVerificationEmail({ ...params, verifyToken: "fixture-token" });
  await sendSaleAlertEmail({ ...params, channel: "premium_shop", priceLabel: null, startsAt: new Date(0), endsAt: null, sourceUrl: null });
  expect(mocks.sendMail).toHaveBeenCalledTimes(2);
  for (const [message] of mocks.sendMail.mock.calls) {
    const images = [...message.html.matchAll(/<img src="([^"]+)"/g)].map((match) => match[1]);
    expect(images).toEqual([`${baseUrl}/favicon-96x96.png`, hosted]);
    expect(message.html).not.toContain(source);
  }
});

it("disables Blob calls and hosted images when storage is unconfigured and rejects invalid paths", async () => {
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
  expect(getHostedTankImageUrl(baseUrl, tankId, source)).toBeNull();
  expect(await syncTankImages([tank])).toMatchObject({ skipped: 1 });
  expect((await requestImage()).status).toBe(404);
  expect((await requestImage("../registry.json")).status).toBe(404);
  expect(mocks.get).not.toHaveBeenCalled();
  expect(mocks.put).not.toHaveBeenCalled();
});
