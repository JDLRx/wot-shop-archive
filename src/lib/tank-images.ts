import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { z } from "zod";
import { getSiteBaseUrl } from "@/lib/normalize";
import { getPublicTankImageOrigin } from "@/lib/public-tank-image-origin";

const MAX_IMAGE_BYTES = 512 * 1024;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const sourcePattern =
  /^https:\/\/api\.worldoftanks\.eu\/static\/\d+(?:\.\d+){1,3}\/wot\/encyclopedia\/vehicle\/[A-Za-z0-9_-]+\.png$/;

const registrySchema = z.record(
  z.object({
    source: z.string().regex(sourcePattern),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    size: z.number().int().positive(),
    checkedAt: z.string(),
  })
);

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

let cachedRegistry: { dir: string; mtimeMs: number; entries: ImageRegistry } | undefined;

export function getTankImagesDir(): string | null {
  const dir = process.env.TANK_IMAGES_DIR?.trim();
  return dir ? path.resolve(dir) : null;
}

export function isTankImageStorageConfigured(): boolean {
  return Boolean(getTankImagesDir());
}

function officialSource(raw?: string | null): string | null {
  const source = raw?.replace(/^http:\/\//i, "https://") ?? "";
  return sourcePattern.test(source) ? source : null;
}

export function getHostedTankImageUrl(
  baseUrl: string,
  tankId: number,
  source?: string | null
): string | null {
  if (
    !isTankImageStorageConfigured() ||
    !Number.isSafeInteger(tankId) ||
    tankId <= 0 ||
    !officialSource(source)
  ) {
    return null;
  }
  return `${baseUrl}/api/tank-images/${tankId}.png`;
}

function registryFilePath(dir: string): string {
  return path.join(dir, "registry.json");
}

function filesDirPath(dir: string): string {
  return path.join(dir, "files");
}

function imageFilePath(dir: string, sha256: string): string {
  return path.join(dir, "files", `${sha256}.png`);
}

function publicImagePath(sha256: string): string {
  return `tank-images/files/${sha256}.png`;
}

/** Validate immutable content-addressed filename `<sha256>.png`. */
export function getVerifiedWebsiteImageHash(filename: string): string | null {
  if (!isTankImageStorageConfigured()) return null;
  const match = /^([a-f0-9]{64})\.png$/.exec(filename);
  return match ? match[1] : null;
}

/** Use immutable image URLs for website data, with one registry lookup per batch. */
export async function withWebsiteTankImages<T extends ImageTank>(
  tanks: readonly T[]
): Promise<T[]> {
  if (!tanks.length) return [];
  const dir = getTankImagesDir();
  const entries = dir ? await getDeliveryRegistry(dir) : {};
  const baseUrl = getSiteBaseUrl();
  const publicOrigin = getPublicTankImageOrigin();
  return tanks.map((tank) => {
    const record = entries[String(tank.tankId)];
    const bigIcon =
      record && dir
        ? publicOrigin
          ? `${publicOrigin}/${publicImagePath(record.sha256)}`
          : `${baseUrl}/api/tank-images/${record.sha256}.png`
        : getHostedTankImageUrl(baseUrl, tank.tankId, tank.bigIcon);
    return { ...tank, bigIcon };
  });
}

function operationSignal(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(10000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function loadRegistryFromDisk(dir: string): Promise<ImageRegistry> {
  try {
    const raw = await readFile(registryFilePath(dir), "utf8");
    return registrySchema.parse(JSON.parse(raw));
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return {};
    }
    throw error;
  }
}

async function writeFileAtomic(targetPath: string, data: string | Buffer): Promise<void> {
  const tempPath = `${targetPath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(tempPath, data);
  try {
    await rename(tempPath, targetPath);
  } catch (error) {
    await unlink(tempPath).catch(() => {});
    throw error;
  }
}

/** Cache the parsed registry in memory and automatically reload whenever registry.json changes on disk. */
async function getDeliveryRegistry(dir: string): Promise<ImageRegistry> {
  try {
    const info = await stat(registryFilePath(dir));
    if (
      cachedRegistry &&
      cachedRegistry.dir === dir &&
      cachedRegistry.mtimeMs === info.mtimeMs
    ) {
      return cachedRegistry.entries;
    }
    const entries = await loadRegistryFromDisk(dir);
    cachedRegistry = { dir, mtimeMs: info.mtimeMs, entries };
    return entries;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      cachedRegistry = { dir, mtimeMs: 0, entries: {} };
      return {};
    }
    console.warn("[tank-images] Unable to read local image registry");
    return cachedRegistry?.dir === dir ? cachedRegistry.entries : {};
  }
}

async function listStoredImages(dir: string): Promise<Map<string, { size: number }>> {
  const files = new Map<string, { size: number }>();
  let names: string[];
  try {
    names = await readdir(filesDirPath(dir));
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return files;
    throw error;
  }
  await Promise.all(
    names.map(async (name) => {
      const match = /^([a-f0-9]{64})\.png$/.exec(name);
      if (!match) return;
      try {
        const info = await stat(path.join(filesDirPath(dir), name));
        if (info.isFile()) {
          files.set(match[1], { size: info.size });
        }
      } catch {
        // Ignore files removed concurrently.
      }
    })
  );
  return files;
}

async function downloadImage(source: string, signal?: AbortSignal): Promise<Buffer> {
  const response = await fetch(source, {
    cache: "no-store",
    redirect: "error",
    signal: operationSignal(signal),
    headers: { Accept: "image/png" },
  });
  if (
    !response.ok ||
    response.headers.get("content-type")?.split(";")[0].trim() !== "image/png" ||
    Number(response.headers.get("content-length")) > MAX_IMAGE_BYTES
  ) {
    throw new Error("Invalid image response");
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (
    bytes.length > MAX_IMAGE_BYTES ||
    !bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
  ) {
    throw new Error("Invalid PNG");
  }
  return bytes;
}

async function storeImage(dir: string, sha256: string, bytes: Buffer): Promise<void> {
  const target = imageFilePath(dir, sha256);
  try {
    const existing = await stat(target);
    if (existing.isFile() && existing.size === bytes.length) {
      return;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
  }
  await writeFileAtomic(target, bytes);
}

/** Synchronize only new or changed official source URLs, keeping identical PNGs once. */
export async function syncTankImages(
  tanks: readonly ImageTank[],
  options?: SyncOptions
) {
  const report = { updated: 0, unchanged: 0, failed: 0, skipped: 0, deferred: 0 };
  const dir = getTankImagesDir();
  if (!dir || !tanks.length) return { ...report, skipped: tanks.length };

  try {
    options?.signal?.throwIfAborted();
    await mkdir(filesDirPath(dir), { recursive: true });

    const currentRegistry = await loadRegistryFromDisk(dir);
    const stored = options?.verifyStored ? await listStoredImages(dir) : null;
    const updates: ImageRegistry = {};
    const knownHashes = new Set(
      Object.values(currentRegistry)
        .filter((entry) => !stored || stored.get(entry.sha256)?.size === entry.size)
        .map((entry) => entry.sha256)
    );
    const maxNewFiles =
      options?.maxNewFiles === undefined ? Infinity : Math.max(0, options.maxNewFiles);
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
      const previous = currentRegistry[String(tank.tankId)];
      if (
        previous &&
        knownHashes.has(previous.sha256) &&
        (options?.missingOnly || previous.source === source)
      ) {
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
    const selected =
      options?.maxDownloads === undefined
        ? candidates
        : candidates.slice(0, options.maxDownloads);
    report.deferred = candidates.length - selected.length;

    for (let offset = 0; offset < selected.length; offset += 4) {
      await Promise.all(
        selected.slice(offset, offset + 4).map(async ({ tankId, source }) => {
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
                upload = storeImage(dir, sha256, bytes);
                uploads.set(sha256, upload);
              }
              await upload;
            }
            updates[String(tankId)] = {
              source,
              sha256,
              size: bytes.length,
              checkedAt: new Date().toISOString(),
            };
          } catch {
            report.failed++;
            console.warn(`[tank-images] Unable to synchronize tank ${tankId}`);
          }
        })
      );
    }

    if (Object.keys(updates).length) {
      const latestRegistry = await loadRegistryFromDisk(dir);
      const pending = Object.fromEntries(
        Object.entries(updates).filter(
          ([id]) => !options?.missingOnly || !latestRegistry[id]
        )
      );
      const alreadyAdded = Object.keys(updates).length - Object.keys(pending).length;
      if (Object.keys(pending).length) {
        await writeFileAtomic(
          registryFilePath(dir),
          JSON.stringify({ ...latestRegistry, ...pending })
        );
        report.updated = Object.keys(pending).length;
        report.unchanged += alreadyAdded;
        cachedRegistry = undefined;
        options?.onUpdated?.(Object.keys(pending).map(Number));
      } else {
        report.unchanged += alreadyAdded;
      }
    }
  } catch {
    console.warn("[tank-images] Unable to update image registry; sync can be retried.");
    report.failed = Math.max(
      report.failed,
      tanks.length - report.unchanged - report.skipped - report.deferred
    );
  }
  return report;
}

/** Read the registry and immutable PNG from the local image volume. */
export async function readTankImage(
  tankId: number
): Promise<{ stream: ReadableStream<Uint8Array>; size: number; etag: string } | null> {
  const dir = getTankImagesDir();
  if (!dir) return null;
  const entries = await getDeliveryRegistry(dir);
  const record = entries[String(tankId)];
  if (!record) return null;
  return readTankImageByHash(record.sha256);
}

/** Immutable website images can be retrieved directly by SHA-256 without reading the registry. */
export async function readTankImageByHash(
  sha256: string
): Promise<{ stream: ReadableStream<Uint8Array>; size: number; etag: string } | null> {
  const dir = getTankImagesDir();
  if (!dir || !/^[a-f0-9]{64}$/.test(sha256)) return null;
  const target = imageFilePath(dir, sha256);
  try {
    const info = await stat(target);
    if (!info.isFile() || info.size <= 0 || info.size > MAX_IMAGE_BYTES) return null;
    const nodeStream = createReadStream(target);
    const stream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;
    return { stream, size: info.size, etag: `"${sha256}"` };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    throw error;
  }
}
