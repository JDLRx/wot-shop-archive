import { createHash } from "node:crypto";
import { BlobNotFoundError, get, head, list, put } from "@vercel/blob";
import { z } from "zod";

const REGISTRY_PATH = "tank-images/registry.json";
const MAX_IMAGE_BYTES = 512 * 1024;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const sourcePattern = /^https:\/\/api\.worldoftanks\.eu\/static\/\d+(?:\.\d+){1,3}\/wot\/encyclopedia\/vehicle\/[A-Za-z0-9_-]+\.png$/;
const registrySchema = z.record(z.object({
  source: z.string().regex(sourcePattern),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  size: z.number().int().positive(),
  checkedAt: z.string(),
}));
type ImageRegistry = z.infer<typeof registrySchema>;
type ImageTank = { tankId: number; bigIcon?: string | null };
type SyncOptions = {
  missingOnly?: boolean;
  maxDownloads?: number;
  verifyStored?: boolean;
  rotation?: number;
  signal?: AbortSignal;
};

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

async function listStoredImages(signal?: AbortSignal): Promise<Map<string, number>> {
  const files = new Map<string, number>();
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: "tank-images/files/", limit: 1000, cursor, ...blobOptions(signal) });
    for (const file of page.blobs) files.set(file.pathname, file.size);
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
      .filter((entry) => !stored || stored.get(imagePath(entry.sha256)) === entry.size)
      .map((entry) => entry.sha256));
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
  if (!isTankImageStorageConfigured()) return null;
  const { entries } = await loadRegistry(true);
  const record = entries[String(tankId)];
  if (!record) return null;
  const result = await get(imagePath(record.sha256), { access: "private", ...blobOptions() });
  if (!result || result.statusCode !== 200 || result.blob.contentType !== "image/png") return null;
  return { stream: result.stream, size: result.blob.size, etag: `"${record.sha256}"` };
}
