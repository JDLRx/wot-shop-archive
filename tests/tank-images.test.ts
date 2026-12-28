import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/tank-images/[filename]/route";
import { POST as syncOffers } from "@/app/api/cron/sync-tank-images/route";
import { sendSaleAlertEmail, sendVerificationEmail } from "@/lib/email";
import { getHostedTankImageUrl, syncTankImages, withWebsiteTankImages } from "@/lib/tank-images";
import { getTankBySlug, getTankDetail, getTanksWithSales } from "@/lib/queries";
import { GET as getManagedAlerts } from "@/app/api/alerts/me/route";
import TankOpenGraphImage from "@/app/tank/[slug]/opengraph-image";
import HomePage from "@/app/page";
import TankDetailPage from "@/app/tank/[slug]/page";
import { TankImage } from "@/components/TankImage";

const mocks = vi.hoisted(() => ({
  sendMail: vi.fn(),
  db: vi.fn(),
  cached: vi.fn(),
  session: vi.fn(),
  og: vi.fn(),
}));
vi.mock("nodemailer", () => ({
  default: { createTransport: () => ({ sendMail: mocks.sendMail }) },
}));
vi.mock("@/db", async () => ({
  ...(await import("@/db/schema")),
  getDb: mocks.db,
  isDatabaseConfigured: () => true,
}));
vi.mock("next/cache", () => ({
  unstable_cache: (_fn: unknown, key: string[]) => async (...args: unknown[]) =>
    key[0] === "tank-index-version" ? fixtureVersion : mocks.cached(key[0], ...args),
  revalidateTag: vi.fn(),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "fixture-session" }) }),
}));
vi.mock("@/lib/session", async (original) => ({
  ...(await original<typeof import("@/lib/session")>()),
  verifyAlertSessionToken: mocks.session,
}));
vi.mock("next/og", () => ({
  ImageResponse: class {
    constructor(element: React.ReactElement) {
      mocks.og(element);
    }
  },
}));

const baseUrl = "https://wotalerts.com";
const tankId = 123;
const source =
  "https://api.worldoftanks.eu/static/2.77.0/wot/encyclopedia/vehicle/italy-It13_Progetto_M35_mod_46.png";
const hosted = `${baseUrl}/api/tank-images/${tankId}.png`;
const tank = { tankId, bigIcon: source };
const png = readFileSync(process.env.TANK_IMAGE_TEST_FIXTURE || "public/favicon-96x96.png");
const sha = createHash("sha256").update(png).digest("hex");
const publicOrigin = "https://images.wotalerts.com";
let tempDir = "";
let fixtureVersion = "";
let testNumber = 0;

function fixtureIndex(
  ...items: Array<
    typeof tank & {
      name: string;
      slug: string;
      tier?: number;
      nation?: string;
      type?: string;
      priceGold?: number;
    }
  >
) {
  return {
    tanks: items,
    slugByTankId: Object.fromEntries(items.map((item) => [item.tankId, item.slug])),
    indexBySlug: Object.fromEntries(items.map((item, index) => [item.slug, index])),
    indexByBaseSlug: {},
  };
}

function immutableFilename(hash = sha) {
  return `${hash}.png`;
}

function pngResponse(bytes = png) {
  return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "image/png" } });
}

function requestImage(filename = `${tankId}.png`) {
  return GET(new Request(hosted), { params: Promise.resolve({ filename }) });
}

function registry() {
  return JSON.parse(readFileSync(path.join(tempDir, "registry.json"), "utf8"));
}

function storedPngs() {
  try {
    return readdirSync(path.join(tempDir, "files"))
      .filter((name) => name.endsWith(".png"))
      .sort();
  } catch {
    return [];
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  tempDir = mkdtempSync(path.join(tmpdir(), "wotalerts-tank-images-"));
  fixtureVersion = `fixture-only-${++testNumber}`;
  vi.stubEnv("NEXT_PUBLIC_APP_URL", baseUrl);
  vi.stubEnv("TANK_IMAGES_DIR", tempDir);
  vi.stubEnv("TANK_IMAGE_PUBLIC_ORIGIN", "");
  vi.stubEnv("EMAIL_DELIVERY_MODE", "live");
  vi.stubEnv("SMTP_USER", "fixture");
  vi.stubEnv("SMTP_PASS", "fixture");
  vi.stubEnv("CRON_SECRET", "fixture-cron");
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => pngResponse()));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = "";
  }
});

it("stores immutable PNG bytes on disk and records their tank, source, checksum and size", async () => {
  expect(await syncTankImages([tank])).toEqual({
    updated: 1,
    unchanged: 0,
    failed: 0,
    skipped: 0,
    deferred: 0,
  });
  expect(storedPngs()).toEqual([`${sha}.png`]);
  expect(registry()[tankId]).toMatchObject({
    source,
    sha256: sha,
    size: png.length,
    checkedAt: expect.any(String),
  });
  const response = await requestImage();
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("image/png");
  expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
  expect(fetch).toHaveBeenCalledTimes(1); // Delivery reads only local disk.
});

it("maps website catalog images and serves immutable URLs directly by sha256", async () => {
  await syncTankImages([tank, { ...tank, tankId: 456 }]);
  vi.mocked(fetch).mockClear();
  const [first, second, missing] = await withWebsiteTankImages([
    tank,
    { ...tank, tankId: 456 },
    { tankId: 789, bigIcon: null },
  ]);
  const expected = `${baseUrl}/api/tank-images/${immutableFilename()}`;
  expect(first.bigIcon).toBe(expected);
  expect(second.bigIcon).toBe(expected);
  expect(missing.bigIcon).toBeNull();
  expect(tank.bigIcon).toBe(source);

  const response = await requestImage(immutableFilename());
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe(
    "public, max-age=31536000, s-maxage=31536000, immutable"
  );
  expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
  expect(fetch).not.toHaveBeenCalled();

  expect((await requestImage(`${"a".repeat(64)}.png`)).status).toBe(404);
  expect((await requestImage("invalid-name.png")).status).toBe(404);

  const filename = immutableFilename();
  const redirect = await GET(
    new Request(`${baseUrl}/api/tank-images/${filename}?tracking=1`),
    { params: Promise.resolve({ filename }) }
  );
  expect(redirect.status).toBe(308);
  expect(redirect.headers.get("location")).toBe(`/api/tank-images/${filename}`);
});

it("uses TANK_IMAGE_PUBLIC_ORIGIN when configured and falls back to /api/tank-images when unset", async () => {
  vi.stubEnv("TANK_IMAGE_PUBLIC_ORIGIN", publicOrigin);
  await syncTankImages([tank]);
  expect((await withWebsiteTankImages([tank]))[0].bigIcon).toBe(
    `${publicOrigin}/tank-images/files/${sha}.png`
  );
  expect((await requestImage(immutableFilename())).status).toBe(200);

  vi.stubEnv("TANK_IMAGE_PUBLIC_ORIGIN", "");
  expect((await withWebsiteTankImages([tank]))[0].bigIcon).toBe(
    `${baseUrl}/api/tank-images/${immutableFilename()}`
  );
});

it("falls back to the app-served URL on external static image errors without looping", () => {
  vi.stubGlobal("React", React);
  const url = `${publicOrigin}/tank-images/files/${sha}.png`;
  const element = TankImage({ tankId, src: url, alt: "Fixture" });
  const image = { src: url, getAttribute: () => image.src };
  element.props.onError({ currentTarget: image });
  expect(image.src).toBe(`/api/tank-images/${tankId}.png`);
  element.props.onError({ currentTarget: image });
  expect(image.src).toBe(`/api/tank-images/${tankId}.png`);
  expect(TankImage({ tankId, src: hosted }).props.onError).toBeUndefined();
});

it("uses the website image mapping for the catalog, tank details, related tanks and managed alerts", async () => {
  const metadata = {
    ...tank,
    name: "Fixture Tank",
    slug: "fixture-tank",
    tier: 8,
    type: "mediumTank",
    nation: "italy",
    watchersCount: 0,
  };
  const related = { ...metadata, tankId: 456, name: "Related", slug: "related" };
  await syncTankImages([tank, related]);
  mocks.cached.mockImplementation((key: string) => {
    if (key === "tanks-with-sales") return { configured: true, tanks: [tank, related] };
    if (key === "data-freshness") return { lastCheckedAt: null, lastTankSyncAt: null };
    if (key === "tank-metadata-by-id") return metadata;
    if (key === "tank-sales") return [];
    if (key === "premium-tank-index-v2") return fixtureIndex(metadata, related);
  });
  const expected = `${baseUrl}/api/tank-images/${immutableFilename()}`;
  expect((await getTanksWithSales()).tanks.map((t) => t.bigIcon)).toEqual([
    expected,
    expected,
  ]);
  expect((await getTankDetail(tankId))?.tank.bigIcon).toBe(expected);
  const page = await getTankBySlug("fixture-tank");
  expect(page?.tank.bigIcon).toBe(expected);
  expect(page?.relatedTanks[0].bigIcon).toBe(expected);
  mocks.session.mockReturnValue("fixture@example.org");
  mocks.db.mockReturnValue({
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          where: () => ({
            orderBy: async () => [{ ...tank, name: "Fixture", createdAt: new Date(0) }],
          }),
        }),
      }),
    }),
  });
  const response = await getManagedAlerts();
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.subscriptions[0].bigIcon).toBe(expected);
  expect(tank.bigIcon).toBe(source);
});

it("embeds the stored local PNG in social previews without fetching the official image URL", async () => {
  await syncTankImages([tank]);
  vi.stubGlobal("React", React);
  vi.mocked(fetch).mockClear();
  mocks.cached.mockImplementation((key: string) =>
    key === "tank-sales"
      ? []
      : fixtureIndex({
          ...tank,
          slug: "fixture",
          name: "Fixture",
          tier: 8,
          nation: "italy",
          type: "mediumTank",
          priceGold: 100,
        })
  );
  await TankOpenGraphImage({ params: Promise.resolve({ slug: "fixture" }) });
  expect(JSON.stringify(mocks.og.mock.calls[0][0])).toContain(
    `data:image/png;base64,${png.toString("base64")}`
  );
  expect(fetch).not.toHaveBeenCalled();
});

it("renders desktop and mobile catalog images and the tank page with hosted URLs", async () => {
  await syncTankImages([tank, { ...tank, tankId: 456 }]);
  vi.stubGlobal("React", React);
  const displayTank = {
    ...tank,
    slug: "fixture",
    name: "Fixture",
    shortName: "Fixture",
    tier: 8,
    nation: "italy",
    type: "mediumTank",
    priceGold: 100,
    watchersCount: 0,
    isPremium: true,
    isGift: false,
    lastSale: null,
    isOnSaleNow: false,
    saleCount: 0,
  };
  const related = { ...displayTank, tankId: 456, slug: "related", name: "Related" };
  mocks.cached.mockImplementation((key: string) =>
    key === "tanks-with-sales"
      ? { configured: true, tanks: [displayTank] }
      : key === "data-freshness"
        ? { lastCheckedAt: null, lastTankSyncAt: null }
        : key === "tank-sales"
          ? []
          : fixtureIndex(displayTank, related)
  );
  const expected = `/api/tank-images/${immutableFilename()}`;
  const homepage = renderToStaticMarkup(await HomePage());
  const details = renderToStaticMarkup(
    await TankDetailPage({ params: Promise.resolve({ slug: "fixture" }) })
  );
  expect(homepage.match(new RegExp(`<img[^>]+src="${expected}"`, "g"))).toHaveLength(2);
  expect(details.match(new RegExp(`<img[^>]+src="${expected}"`, "g"))).toHaveLength(2);
  expect(homepage).not.toContain(source);
  expect(details).not.toContain(source);
});

it("avoids downloads when a source has not changed", async () => {
  await syncTankImages([tank]);
  vi.mocked(fetch).mockClear();
  expect(await syncTankImages([tank])).toMatchObject({ unchanged: 1, updated: 0 });
  expect(fetch).not.toHaveBeenCalled();
});

it("audits an unchanged weekly catalog and restores missing stored PNGs", async () => {
  await syncTankImages([tank]);
  vi.mocked(fetch).mockClear();
  expect(await syncTankImages([tank], { verifyStored: true })).toMatchObject({
    unchanged: 1,
  });
  expect(fetch).not.toHaveBeenCalled();

  unlinkSync(path.join(tempDir, "files", `${sha}.png`));
  expect(await syncTankImages([tank], { verifyStored: true })).toMatchObject({
    updated: 1,
    failed: 0,
  });
  expect(storedPngs()).toEqual([`${sha}.png`]);
  expect((await requestImage()).status).toBe(200);
});

it("updates the registry for an upstream version change without duplicating identical PNGs", async () => {
  await syncTankImages([tank]);
  const nextSource = source.replace("2.77.0", "2.78.0");
  await syncTankImages([{ ...tank, bigIcon: nextSource }]);
  expect(registry()[tankId]).toMatchObject({ source: nextSource, sha256: sha });
  expect(storedPngs()).toHaveLength(1);
});

it("stores changed content and leaves the stable URL working", async () => {
  await syncTankImages([tank]);
  const changed = readFileSync("public/favicon-48x48.png");
  vi.mocked(fetch).mockResolvedValueOnce(pngResponse(changed));
  await syncTankImages([{ ...tank, bigIcon: source.replace("2.77.0", "2.78.0") }]);
  expect(storedPngs()).toHaveLength(2);
  expect(Buffer.from(await (await requestImage()).arrayBuffer())).toEqual(changed);
});

it("caps new file writes while still registering known PNGs and retries deferred images next run", async () => {
  await syncTankImages([tank]);
  const changed = readFileSync("public/favicon-48x48.png");
  const candidates = [
    { ...tank, tankId: 456 },
    { ...tank, tankId: 789 },
  ];
  vi.mocked(fetch)
    .mockResolvedValueOnce(pngResponse(changed))
    .mockResolvedValueOnce(pngResponse());
  const report = await syncTankImages(candidates, { verifyStored: true, maxNewFiles: 0 });
  expect(report).toMatchObject({ updated: 1, deferred: 1, failed: 0 });
  expect(registry()[456]).toBeUndefined();
  expect(registry()[789].sha256).toBe(sha);
  vi.mocked(fetch).mockResolvedValueOnce(pngResponse(changed));
  expect(
    await syncTankImages(candidates, { verifyStored: true, maxNewFiles: 1 })
  ).toMatchObject({ updated: 1, unchanged: 1, deferred: 0 });
});

it("stores one copy for multiple tanks and resumes a bounded offer sync", async () => {
  const candidates = [tank, { ...tank, tankId: 456 }, { ...tank, tankId: 789 }];
  expect(
    await syncTankImages(candidates, { missingOnly: true, maxDownloads: 2 })
  ).toMatchObject({ updated: 2, deferred: 1 });
  expect(
    await syncTankImages(candidates, { missingOnly: true, maxDownloads: 2 })
  ).toMatchObject({ updated: 1, unchanged: 2, deferred: 0 });
  expect(storedPngs()).toHaveLength(1);
  expect(Object.keys(registry())).toHaveLength(3);
});

it("rotates a bounded queue so later tanks can be stored when earlier downloads fail", async () => {
  const candidates = [tank, { ...tank, tankId: 456 }, { ...tank, tankId: 789 }];
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }));
  expect(
    await syncTankImages(candidates, { missingOnly: true, maxDownloads: 1, rotation: 0 })
  ).toMatchObject({ failed: 1, deferred: 2 });
  expect(
    await syncTankImages(candidates, { missingOnly: true, maxDownloads: 1, rotation: 1 })
  ).toMatchObject({ updated: 1, deferred: 2 });
  expect(registry()[456]).toBeDefined();
  expect(registry()[tankId]).toBeUndefined();
});

it("returns a retryable failure without storage writes if the offer job's deadline has passed", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(
    await syncTankImages([tank], { missingOnly: true, signal: AbortSignal.abort() })
  ).toMatchObject({ failed: 1 });
  expect(storedPngs()).toEqual([]);
});

it("recovers after an invalid PNG and omits untrusted sources", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(
    new Response("fake", { headers: { "Content-Type": "image/png" } })
  );
  vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(await syncTankImages([tank])).toMatchObject({ failed: 1 });
  expect(storedPngs()).toEqual([]);
  expect((await requestImage()).status).toBe(404);
  expect(
    await syncTankImages([{ ...tank, bigIcon: "https://example.com/image.png" }])
  ).toMatchObject({ skipped: 1 });
  expect(await syncTankImages([tank])).toMatchObject({ updated: 1 });
});

it("fills missing offer images in a separate authenticated read-only cron", async () => {
  await syncTankImages([tank]);
  const where = vi.fn().mockReturnValue({
    orderBy: vi.fn().mockResolvedValue([
      { ...tank, bigIcon: source.replace("2.77.0", "2.78.0") },
      { ...tank, tankId: 456 },
    ]),
  });
  mocks.db.mockReturnValue({
    selectDistinct: () => ({ from: () => ({ innerJoin: () => ({ where }) }) }),
  });
  const makeRequest = (secret: string) =>
    new Request(`${baseUrl}/api/cron/sync-tank-images`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}` },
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
    to: "fixture@example.invalid",
    tankId,
    tankName: "Progetto M35 mod. 46",
    tankTier: 8,
    tankBigIcon: source,
    unsubscribeToken: "fixture-token",
  };
  await sendVerificationEmail({ ...params, verifyToken: "fixture-token" });
  await sendSaleAlertEmail({
    ...params,
    channel: "premium_shop",
    priceLabel: null,
    startsAt: new Date(0),
    endsAt: null,
    sourceUrl: null,
  });
  expect(mocks.sendMail).toHaveBeenCalledTimes(2);
  for (const [message] of mocks.sendMail.mock.calls) {
    const images = [...message.html.matchAll(/<img src="([^"]+)"/g)].map(
      (match) => match[1]
    );
    expect(images).toEqual([`${baseUrl}/favicon-96x96.png`, hosted]);
    expect(message.html).not.toContain(source);
  }
});

it("disables hosted images when TANK_IMAGES_DIR is unconfigured and rejects invalid paths", async () => {
  vi.stubEnv("TANK_IMAGES_DIR", "");
  expect(getHostedTankImageUrl(baseUrl, tankId, source)).toBeNull();
  expect(await syncTankImages([tank])).toMatchObject({ skipped: 1 });
  expect((await requestImage()).status).toBe(404);
  expect((await requestImage("../registry.json")).status).toBe(404);
});
