import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { BlobNotFoundError, get, head, list, put } from "@vercel/blob";
import { z } from "zod";
import { getSiteBaseUrl } from "@/lib/normalize";
import { getPublicTankImageOrigin } from "@/lib/public-tank-image-origin";

const REGISTRY_PATH = "tank-images/registry.json";
const MAX_IMAGE_BYTES = 512 * 1024;
const REGISTRY_READ_TTL_MS = 5 * 60 * 1000;
const REGISTRY_RETRY_TTL_MS = 60 * 1000;
// Leave space in Hobby's 2,000 Advanced Operations for registry writes and lists.
const ROLLING_NEW_FILE_LIMIT = 1300;
const ROLLING_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const sourcePattern = /^https:\/\/api\.worldoftanks\.eu\/static\/\d+(?:\.\d+){1,3}\/wot\/encyclopedia\/vehicle\/[A-Za-z0-9_-]+\.png$/;
const registrySchema = z.record(z.object({
  source: z.string().regex(sourcePattern),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  size: z.number().int().positive(),
  checkedAt: z.string(),
  publicOrigin: z.string().optional(),
}));
type ImageRegistry = z.infer<typeof registrySchema>;
type ImageTank = { tankId: number; bigIcon?: string | null };
type SyncOptions = {
  missingOnly?: boolean;
  maxDownloads?: number;
  maxNewFiles?: number;
  verifyStored?: boolean;
  rotation?: number;
  signal?: AbortSignal;
  onUpdated?: (tankIds: number[]) => void;
};

let deliveryRegistry: { token: string; entries: ImageRegistry; expiresAt: number } | undefined;
let pendingRegistry: { token: string; promise: Promise<ImageRegistry> } | undefined;

export function isTankImageStorageConfigured(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
}

function officialSource(raw?: string | null): string | null {
  const source = raw?.replace(/^http:\/\//i, "https://") ?? "";
  return sourcePattern.test(source) ? source : null;
}

export function getHostedTankImageUrl(baseUrl: string, tankId: number, source?: string | null): string | null {
  if (!isTankImageStorageConfigured() || !Number.isSafeInteger(tankId) || tankId <= 0 || !officialSource(source)) return null;
  return `${baseUrl}/api/tank-images/${tankId}.png`;
}

function imageSignature(sha256: string, token: string): string {
  return createHmac("sha256", token).update(`wotalerts-tank-image:${sha256}`).digest("hex").slice(0, 32);
}

function websiteImageFilename(sha256: string, token: string): string {
  return `${sha256}-${imageSignature(sha256, token)}.png`;
}

/** Reject unissued image paths before attempting a chargeable Blob read. */
export function getVerifiedWebsiteImageHash(filename: string): string | null {
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  const match = /^([a-f0-9]{64})-([a-f0-9]{32})\.png$/.exec(filename);
  if (!token || !match) return null;
  const [, hash, signature] = match;
  return timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(imageSignature(hash, token), "hex")) ? hash : null;
}

/** Use immutable image URLs for website data, with one registry lookup per batch. */
export async function withWebsiteTankImages<T extends ImageTank>(tanks: readonly T[]): Promise<T[]> {
  if (!tanks.length) return [];
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  const entries = token ? await getDeliveryRegistry(token, tanks) : {};
  const baseUrl = getSiteBaseUrl();
  const publicOrigin = getPublicTankImageOrigin();
  return tanks.map((tank) => {
    const record = entries[String(tank.tankId)];
    const bigIcon = record && token
      ? publicOrigin && record.publicOrigin === publicOrigin
        ? `${publicOrigin}/${imagePath(record.sha256)}`
        : `${baseUrl}/api/tank-images/${websiteImageFilename(record.sha256, token)}`
      : getHostedTankImageUrl(baseUrl, tank.tankId, tank.bigIcon);
    return { ...tank, bigIcon };
  });
}

function imagePath(sha256: string): string {
  return `tank-images/files/${sha256}.png`;
}

function operationSignal(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(10000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function blobOptions(signal?: AbortSignal) {
  return { token: process.env.BLOB_READ_WRITE_TOKEN?.trim(), abortSignal: operationSignal(signal) };
}

async function loadRegistry(useCache = false, signal?: AbortSignal): Promise<{ entries: ImageRegistry; etag?: string }> {
  // Conditional writes require the origin's strong ETag. Compressed registry
  // responses carry a weak ETag, which Blob rejects in If-Match.
  const result = await get(REGISTRY_PATH, {
    access: "private", useCache, ...blobOptions(signal),
    ...(useCache ? {} : { headers: { "Accept-Encoding": "identity" } }),
  });
  if (!result) return { entries: {} };
  if (result.statusCode !== 200) throw new Error("Unable to read tank image registry");
  return { entries: registrySchema.parse(await new Response(result.stream).json()), etag: result.blob.etag };
}

/** Coalesce registry reads within a warm process without a separate Vercel cache. */
async function getDeliveryRegistry(token: string, tanks: readonly ImageTank[] = []): Promise<ImageRegistry> {
  if (deliveryRegistry?.token === token && deliveryRegistry.expiresAt > Date.now()) return deliveryRegistry.entries;
  if (pendingRegistry?.token === token) return pendingRegistry.promise;
  const promise = (async () => {
    try {
      let { entries } = await loadRegistry(true);
      // Blob can briefly return the previous registry after a sync. Refresh at
      // most once per process window when a supported catalog tank is missing.
      if (tanks.some(tank => officialSource(tank.bigIcon) && !entries[String(tank.tankId)])) {
        ({ entries } = await loadRegistry(false));
      }
      deliveryRegistry = { token, entries, expiresAt: Date.now() + REGISTRY_READ_TTL_MS };
      return entries;
    } catch {
      console.warn("[tank-images] Unable to refresh delivery registry");
      const entries = deliveryRegistry?.token === token ? deliveryRegistry.entries : {};
      deliveryRegistry = { token, entries, expiresAt: Date.now() + REGISTRY_RETRY_TTL_MS };
      return entries;
    }
  })();
  pendingRegistry = { token, promise };
  try {
    return await promise;
  } finally {
    if (pendingRegistry?.promise === promise) pendingRegistry = undefined;
  }
}

async function listStoredImages(signal?: AbortSignal): Promise<Map<string, { size: number; uploadedAt: Date }>> {
  const files = new Map<string, { size: number; uploadedAt: Date }>();
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: "tank-images/files/", limit: 1000, cursor, ...blobOptions(signal) });
    for (const file of page.blobs) files.set(file.pathname, { size: file.size, uploadedAt: file.uploadedAt });
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return files;
}

async function downloadImage(source: string, signal?: AbortSignal): Promise<Buffer> {
  const response = await fetch(source, {
    cache: "no-store", redirect: "error", signal: operationSignal(signal),
    headers: { Accept: "image/png" },
  });
  if (!response.ok || response.headers.get("content-type")?.split(";")[0].trim() !== "image/png" ||
      Number(response.headers.get("content-length")) > MAX_IMAGE_BYTES) {
    throw new Error("Invalid image response");
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_IMAGE_BYTES || !bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    throw new Error("Invalid PNG");
  }
  return bytes;
}

async function storeImage(sha256: string, bytes: Buffer, signal?: AbortSignal): Promise<void> {
  const path = imagePath(sha256);
  try {
    const existing = await head(path, blobOptions(signal));
    if (existing.size !== bytes.length) throw new Error("Stored image size mismatch");
    return;
  } catch (error) {
    if (!(error instanceof BlobNotFoundError)) throw error;
  }
  try {
    await put(path, bytes, {
      access: "private", contentType: "image/png", addRandomSuffix: false,
      ...blobOptions(signal),
    });
  } catch (error) {
    // Another sync may have published the same immutable bytes first.
    try {
      const existing = await head(path, blobOptions(signal));
      if (existing.size !== bytes.length) throw error;
    }
    catch { throw error; }
  }
}

/** Synchronize only new or changed official source URLs, keeping identical PNGs once. */
export async function syncTankImages(tanks: readonly ImageTank[], options?: SyncOptions) {
  const report = { updated: 0, unchanged: 0, failed: 0, skipped: 0, deferred: 0 };
  if (!isTankImageStorageConfigured() || !tanks.length) return { ...report, skipped: tanks.length };

  try {
    options?.signal?.throwIfAborted();
    let registry = await loadRegistry(false, options?.signal);
    const stored = options?.verifyStored ? await listStoredImages(options.signal) : null;
    const updates: ImageRegistry = {};
    const knownHashes = new Set(Object.values(registry.entries)
      .filter((entry) => !stored || stored.get(imagePath(entry.sha256))?.size === entry.size)
      .map((entry) => entry.sha256));
    const recentSince = Date.now() - ROLLING_WINDOW_MS;
    // The weekly inventory includes old versions. Offer runs use the registry
    // as a conservative estimate so unchanged runs never need to list blobs.
    const recentFiles = stored
      ? [...stored.values()].filter(file => file.uploadedAt.getTime() >= recentSince).length
      : new Set(Object.values(registry.entries).filter(entry => Date.parse(entry.checkedAt) >= recentSince).map(entry => entry.sha256)).size;
    const maxNewFiles = options?.maxNewFiles === undefined ? Infinity
      : Math.min(options.maxNewFiles, Math.max(0, ROLLING_NEW_FILE_LIMIT - recentFiles));
    const uploads = new Map<string, Promise<void>>();
    const unique = [...new Map(tanks.map((tank) => [tank.tankId, tank])).values()];
    const candidates: Array<{ tankId: number; source: string }> = [];
    for (const tank of unique) {
      const source = officialSource(tank.bigIcon);
      if (!source || !Number.isSafeInteger(tank.tankId) || tank.tankId <= 0) {
        report.skipped++;
        console.warn(`[tank-images] No supported image for tank ${tank.tankId}`);
        continue;
      }
      const previous = registry.entries[String(tank.tankId)];
      if (previous && knownHashes.has(previous.sha256) && (options?.missingOnly || previous.source === source)) {
        report.unchanged++;
        continue;
      }
      candidates.push({ tankId: tank.tankId, source });
    }

    // Rotate the bounded offer queue so persistent failures cannot starve the rest.
    if (options?.rotation !== undefined && candidates.length) {
      const offset = options.rotation % candidates.length;
      candidates.push(...candidates.splice(0, offset));
    }
    const selected = options?.maxDownloads === undefined ? candidates : candidates.slice(0, options.maxDownloads);
    report.deferred = candidates.length - selected.length;
    for (let offset = 0; offset < selected.length; offset += 4) {
      await Promise.all(selected.slice(offset, offset + 4).map(async ({ tankId, source }) => {
        try {
          const bytes = await downloadImage(source, options?.signal);
          const sha256 = createHash("sha256").update(bytes).digest("hex");
          if (!knownHashes.has(sha256)) {
            let upload = uploads.get(sha256);
            if (!upload) {
              if (uploads.size >= maxNewFiles) {
                report.deferred++;
                return;
              }
              upload = storeImage(sha256, bytes, options?.signal);
              uploads.set(sha256, upload);
            }
            await upload;
          }
          updates[String(tankId)] = { source, sha256, size: bytes.length, checkedAt: new Date().toISOString() };
        } catch {
          report.failed++;
          console.warn(`[tank-images] Unable to synchronize tank ${tankId}`);
        }
      }));
    }

    // Merge on conflict, so weekly and offer jobs cannot lose each other's entries.
    if (Object.keys(updates).length) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const pending = Object.fromEntries(Object.entries(updates).filter(([id]) => !options?.missingOnly || !registry.entries[id]));
        // Merge mirror publication from the latest registry on every CAS retry.
        for (const [id, record] of Object.entries(pending)) {
          const latest = registry.entries[id];
          if (latest?.sha256 === record.sha256 && latest.publicOrigin) {
            pending[id] = { ...record, publicOrigin: latest.publicOrigin };
          }
        }
        const alreadyAdded = Object.keys(updates).length - Object.keys(pending).length;
        if (!Object.keys(pending).length) {
          report.unchanged += alreadyAdded;
          break;
        }
        try {
          await put(REGISTRY_PATH, JSON.stringify({ ...registry.entries, ...pending }), {
            access: "private", contentType: "application/json", addRandomSuffix: false,
            ...(registry.etag ? { allowOverwrite: true, ifMatch: registry.etag } : {}),
            cacheControlMaxAge: 60, ...blobOptions(options?.signal),
          });
          report.updated = Object.keys(pending).length;
          report.unchanged += alreadyAdded;
          deliveryRegistry = undefined;
          options?.onUpdated?.(Object.keys(pending).map(Number));
          break;
        } catch (error) {
          if (attempt === 2) throw error;
          registry = await loadRegistry(false, options?.signal);
        }
      }
    }
  } catch {
    console.warn("[tank-images] Unable to update image registry; sync can be retried.");
    report.failed = Math.max(report.failed, tanks.length - report.unchanged - report.skipped - report.deferred);
  }
  return report;
}

/** Read the registry and immutable PNG from durable storage, with no Runtime Cache. */
export async function readTankImage(tankId: number): Promise<{ stream: ReadableStream<Uint8Array>; size: number; etag: string } | null> {
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  if (!token) return null;
  const entries = await getDeliveryRegistry(token);
  const record = entries[String(tankId)];
  if (!record) return null;
  return readTankImageByHash(record.sha256);
}

/** Immutable website images can be retrieved without downloading the registry. */
export async function readTankImageByHash(sha256: string): Promise<{ stream: ReadableStream<Uint8Array>; size: number; etag: string } | null> {
  if (!isTankImageStorageConfigured() || !/^[a-f0-9]{64}$/.test(sha256)) return null;
  const result = await get(imagePath(sha256), { access: "private", ...blobOptions() });
  if (!result || result.statusCode !== 200 || result.blob.contentType !== "image/png") return null;
  return { stream: result.stream, size: result.blob.size, etag: `"${sha256}"` };
}

/**
 * Explicit maintenance operation. Publish only verified immutable PNGs
 * already in the private registry, using a distinct public-store token.
 */
export async function mirrorPublicTankImages(limit: number) {
  const origin = getPublicTankImageOrigin();
  const token = process.env.TANK_IMAGE_PUBLIC_BLOB_TOKEN?.trim();
  if (!origin || !token || !isTankImageStorageConfigured() || token === process.env.BLOB_READ_WRITE_TOKEN?.trim()) {
    throw new Error("Configure a separate public Blob store and the private image store.");
  }
  const storeId = /^vercel_blob_rw_([a-z0-9-]+)_/i.exec(token)?.[1];
  if (!storeId || origin !== `https://${storeId.toLowerCase()}.public.blob.vercel-storage.com`) {
    throw new Error("Public Blob token does not match the configured store origin.");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Mirror limit must be 1–100.");
  let registry = await loadRegistry();
  const pendingHashes = [...new Set(Object.values(registry.entries)
    .filter((record) => record.publicOrigin !== origin)
    .map((record) => record.sha256))].slice(0, limit);
  const published = new Set<string>();
  const failures: string[] = [];
  for (const hash of pendingHashes) {
    try {
      const image = await readTankImageByHash(hash);
      if (!image || image.size > MAX_IMAGE_BYTES) throw new Error("Invalid stored image");
      const bytes = Buffer.from(await new Response(image.stream).arrayBuffer());
      if (bytes.length > MAX_IMAGE_BYTES || !bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE) ||
        createHash("sha256").update(bytes).digest("hex") !== hash) {
        throw new Error("Image checksum mismatch");
      }
      const path = imagePath(hash);
      const expectedUrl = `${origin}/${path}`;
      try {
        const result = await put(path, bytes, {
          token, access: "public", contentType: "image/png", addRandomSuffix: false,
          cacheControlMaxAge: 31536000, abortSignal: operationSignal(),
        });
        if (result.url !== expectedUrl) throw new Error("Public store does not match configured origin");
      } catch {
        // A previous interrupted run may already have published this file.
        // Verify the exact public URL and its content before recording it.
        const response = await fetch(expectedUrl, { redirect: "error", signal: operationSignal() });
        if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "image/png" ||
          Number(response.headers.get("content-length")) > MAX_IMAGE_BYTES) throw new Error("Public object unavailable");
        const existing = Buffer.from(await response.arrayBuffer());
        if (existing.length !== bytes.length || !existing.equals(bytes)) throw new Error("Public object mismatch");
      }
      published.add(hash);
    } catch {
      failures.push(hash);
    }
  }
  if (published.size) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const entries = Object.fromEntries(Object.entries(registry.entries).map(([id, record]) => [
        id, published.has(record.sha256) ? { ...record, publicOrigin: origin } : record,
      ]));
      try {
        await put(REGISTRY_PATH, JSON.stringify(entries), {
          ...blobOptions(), access: "private", contentType: "application/json", addRandomSuffix: false,
          ...(registry.etag ? { allowOverwrite: true, ifMatch: registry.etag } : {}),
          cacheControlMaxAge: 60,
        });
        deliveryRegistry = undefined;
        break;
      } catch (error) {
        if (attempt === 2) throw error;
        registry = await loadRegistry();
      }
    }
  }
  return { published: published.size, failed: failures.length, attempted: pendingHashes.length };
}
