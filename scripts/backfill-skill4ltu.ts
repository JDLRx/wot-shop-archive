import "dotenv/config";
import dotenv from "dotenv";
import { writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { inArray } from "drizzle-orm";
import { getDb, processedArticles, sales, tanks } from "../src/db";
import type { NewSale, Tank } from "../src/db/schema";
import { verifyOffersWithAi } from "../src/lib/ai-verifier";
import { buildTankSlugMap, getTankAcquisitionInfo, isUnachievableTank } from "../src/lib/normalize";
import { fetchArticleHtml, matchCandidateTanks, parseOfferArticleHtml } from "../src/lib/rss-parser";
import {
  buildSkill4ltuTankUrls, extractOfficialWotEuUrl, hasOverlappingSale,
  parseSkill4ltuSalesHtml, type Skill4ltuSaleRecord,
} from "../src/lib/skill4ltu";

dotenv.config({ path: ".env.local", override: false });

interface Scan {
  tankId: number;
  httpStatus: number | null;
  euSales: Skill4ltuSaleRecord[];
  nonEuSales: Skill4ltuSaleRecord[];
}

class BlockedError extends Error {}

async function request(url: string, method: "HEAD" | "GET", readHtml = false) {
  for (let attempt = 0; ; attempt++) {
    await sleep(attempt ? 1000 : 350);
    try {
      const response = await fetch(url, {
        method,
        headers: { "User-Agent": "WoTAlerts/1.0 (+https://wotalerts.com)" },
        signal: AbortSignal.timeout(30000),
        redirect: readHtml ? "follow" : "manual",
      });
      const { status } = response;
      if (status === 403 || status === 429) {
        throw new BlockedError(`HTTP ${status} at ${url}. Stopping.`);
      }
      if (readHtml && status === 200) return { status, html: await response.text() };
      await response.body?.cancel();
      if (!attempt && (status >= 500 || status === 408)) continue;
      return { status, html: "" };
    } catch (error) {
      if (error instanceof BlockedError) throw error;
      if (attempt) {
        console.warn("Request failed", url, error);
        return { status: null, html: "" };
      }
    }
  }
}

async function scanTank(tank: Tank, slug?: string): Promise<Scan> {
  const result: Scan = { tankId: tank.tankId, httpStatus: null, euSales: [], nonEuSales: [] };
  for (const url of buildSkill4ltuTankUrls(tank, slug)) {
    const { status, html } = await request(url, "GET", true);
    if (result.httpStatus !== 200) result.httpStatus = status;
    if (status === 404) continue;
    if (status !== 200) break;
    const records = parseSkill4ltuSalesHtml(html);
    for (const record of records) {
      (record.isEuSale ? result.euSales : result.nonEuSales).push(record);
    }
    if (records.length) break;
  }
  return result;
}

async function resolveLinks(scans: Scan[]) {
  const verifiedEuUrlMap = new Map<string, string | null>();
  const checked = new Map<string, boolean>();
  for (const scan of scans) {
    for (const { href } of scan.euSales) {
      if (!href || verifiedEuUrlMap.has(href)) continue;
      const { directEuUrl, candidateEuFromComUrl: candidate } = extractOfficialWotEuUrl(href);
      if (candidate && !checked.has(candidate)) {
        let response = await request(candidate, "HEAD");
        if (response.status === 405) response = await request(candidate, "GET");
        checked.set(candidate, response.status === 200);
      }
      verifiedEuUrlMap.set(href, candidate && checked.get(candidate) ? candidate : directEuUrl);
    }
  }
  return verifiedEuUrlMap;
}

function baseLabel(channel: string, tank: Tank) {
  return channel === "ingame_gold" && tank.priceGold
    ? `~${tank.priceGold.toLocaleString("en-US")} Gold (base)`
    : null;
}

function classify(tank: Tank, scan?: Scan) {
  if (tank.priceGold != null) return "always_available_gold";
  if (!scan?.euSales.length && scan?.nonEuSales.length) return "non_eu_only";
  if (!scan?.euSales.length && !scan?.nonEuSales.length &&
      (tank.tier >= 7 || tank.tankId >= 65000)) return "unreleased_or_supertest";
  return "legacy_rare_or_skinned_variant";
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const onlyMissing = args.includes("--only-missing");
  const report = args.find((arg) => arg.startsWith("--report="))?.slice(9);
  const limitArg = args.find((arg) => arg.startsWith("--limit="));
  const limit = limitArg ? Number(limitArg.slice(8)) : undefined;
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) {
    throw new Error("--limit must be a positive integer");
  }

  const db = getDb();
  const masterTanks = await db.select().from(tanks).orderBy(tanks.tankId);
  const existing = await db.select({
    tankId: sales.tankId, startsAt: sales.startsAt, sourceUrl: sales.sourceUrl,
  }).from(sales);
  const slugMap = buildTankSlugMap(masterTanks);
  const tankById = new Map(masterTanks.map((t) => [t.tankId, t]));
  const visible = masterTanks.filter((t) =>
    !isUnachievableTank(t.tankId, t.name) && !getTankAcquisitionInfo(t.tankId)
  );
  const existingDatesByTank = new Map<number, Date[]>();
  const existingUrlsByTank = new Map<number, Set<string>>();
  function remember(tankId: number, date: Date, url: string | null) {
    const dates = existingDatesByTank.get(tankId) ?? [];
    dates.push(date);
    existingDatesByTank.set(tankId, dates);
    if (url) {
      const urls = existingUrlsByTank.get(tankId) ?? new Set<string>();
      urls.add(url);
      existingUrlsByTank.set(tankId, urls);
    }
  }
  for (const row of existing) remember(row.tankId, row.startsAt, row.sourceUrl);
  const missing = visible.filter((t) => !existingDatesByTank.has(t.tankId));
  const targets = (onlyMissing ? missing : visible).slice(0, limit);

  // A. Scan in stable tank ID order.
  const scans: Scan[] = [];
  for (const tank of targets) {
    scans.push(await scanTank(tank, slugMap.get(tank.tankId)));
  }

  // Simulate the same inserts in dry runs so phase C sees phase B's coverage.
  const plannedInserts: NewSale[] = [];
  async function save(
    row: Omit<NewSale, "notifiedAt" | "endingNotifiedAt"> & {
      sourceUrl: string | null;
    }
  ) {
    const { tankId, startsAt, sourceUrl } = row;
    if (sourceUrl !== null) {
      if (!sourceUrl.startsWith("https://worldoftanks.eu/")) throw new Error("Invalid EU source");
      if (existingUrlsByTank.get(tankId)?.has(sourceUrl)) return;
    }
    const now = new Date();
    const sale = { ...row, notifiedAt: now, endingNotifiedAt: now };
    if (!dryRun) {
      const insert = db.insert(sales).values(sale);
      const query = sourceUrl
        ? insert.onConflictDoNothing({ target: [sales.tankId, sales.sourceUrl] })
        : insert;
      const inserted = await query.returning({ id: sales.id });
      if (!inserted.length) return;
    }
    remember(tankId, startsAt, sourceUrl);
    plannedInserts.push(sale);
  }

  // B. Verify regional equivalents and harvest official articles first.
  const verifiedEuUrlMap = await resolveLinks(scans);
  const urls = [...new Set(verifiedEuUrlMap.values())].filter((u): u is string => u !== null);
  const detected = new Set<string>();
  for (let i = 0; i < urls.length; i += 100) {
    const rows = await db.select({ url: processedArticles.url, status: processedArticles.status })
      .from(processedArticles).where(inArray(processedArticles.url, urls.slice(i, i + 100)));
    for (const row of rows) if (row.status === "sale_detected") detected.add(row.url);
  }
  const failedArticles: string[] = [];
  for (const url of urls) {
    if (detected.has(url)) continue;
    await sleep(350);
    let html: string;
    try {
      html = await fetchArticleHtml(url);
    } catch (error) {
      if (error instanceof Error && /\((403|429)\)$/.test(error.message)) throw error;
      console.warn("Article unavailable", url, error);
      failedArticles.push(url);
      continue;
    }
    const parsed = parseOfferArticleHtml(html, url);
    const candidates = matchCandidateTanks(parsed, masterTanks);
    const startsAt = parsed.startsAt ?? parsed.publishedAt;
    if (!startsAt || !candidates.length) continue;
    await sleep(900);
    const verification = await verifyOffersWithAi(parsed, candidates);
    if (!verification.isTankSale || !verification.offers.length) continue;
    for (const offer of verification.offers) {
      const tank = tankById.get(offer.tankId);
      if (!tank) continue;
      await save({
        tankId: tank.tankId, channel: offer.channel,
        priceAmount: offer.priceAmount == null ? null : String(offer.priceAmount),
        currency: offer.currency ?? null,
        priceLabel: offer.priceLabel || (offer.priceAmount && offer.currency
          ? `${offer.priceAmount} ${offer.currency}` : baseLabel(offer.channel, tank)),
        startsAt, endsAt: parsed.endsAt,
        sourceType: "rss_auto", sourceTitle: parsed.title || "EU Historical Offer",
        sourceUrl: url, notes: offer.notes ?? null,
      });
    }
    if (!dryRun) {
      const article = {
        title: parsed.title || "EU Historical Offer", publishedAt: parsed.publishedAt ?? startsAt,
        status: "sale_detected", matchedTankCount: verification.offers.length,
        extractor: verification.extractor, rawSummary: verification.summary, processedAt: new Date(),
      };
      await db.insert(processedArticles).values({ url, ...article })
        .onConflictDoUpdate({ target: processedArticles.url, set: article });
    }
  }

  // C. Fill gaps left by article text, including graphics-only rotations.
  const articleSales = plannedInserts.length;
  for (const scan of scans) {
    const tank = tankById.get(scan.tankId)!;
    for (const record of scan.euSales) {
      const sourceUrl = record.href ? verifiedEuUrlMap.get(record.href) ?? null : null;
      if (sourceUrl && existingUrlsByTank.get(tank.tankId)?.has(sourceUrl)) continue;
      if (hasOverlappingSale(existingDatesByTank.get(tank.tankId) ?? [], record.startsAt, 7)) continue;
      await save({
        tankId: tank.tankId, channel: record.mappedChannel,
        priceAmount: null, currency: null, priceLabel: baseLabel(record.mappedChannel, tank),
        startsAt: record.startsAt, endsAt: null,
        sourceType: sourceUrl ? "rss_auto" : "historical_eu",
        sourceTitle: record.title || "EU Historical Offer", sourceUrl, notes: null,
      });
    }
  }

  // D. Include the whole visible catalog even when --limit restricts scans.
  const byId = new Map(scans.map((scan) => [scan.tankId, scan]));
  const describe = ({ tankId, name, tier, priceGold }: Tank) => ({
    tankId, name, tier, priceGold, provisional: byId.get(tankId)?.httpStatus !== 200,
  });
  const newlyFilledTanks = missing.filter((t) => existingDatesByTank.has(t.tankId)).map(describe);
  const remainingBuckets: Record<ReturnType<typeof classify>, ReturnType<typeof describe>[]> = {
    always_available_gold: [], non_eu_only: [],
    unreleased_or_supertest: [], legacy_rare_or_skinned_variant: [],
  };
  for (const tank of missing) {
    if (existingDatesByTank.has(tank.tankId)) continue;
    remainingBuckets[classify(tank, byId.get(tank.tankId))].push(describe(tank));
  }
  const summary = {
    dryRun, totalVisibleShopTanks: visible.length, scanned: scans.length,
    zeroBefore: missing.length, zeroAfter: missing.length - newlyFilledTanks.length,
    newlyFilled: newlyFilledTanks.length, articleSales,
    skill4ltuSales: plannedInserts.length - articleSales,
    provisionalClassifications: Object.values(remainingBuckets).flat().filter((t) => t.provisional).length,
    ...Object.fromEntries(Object.entries(remainingBuckets).map(([key, group]) => [key, group.length])),
  };
  console.table(summary);
  if (report) {
    await writeFile(report, JSON.stringify({
      summary, newlyFilledTanks, remainingBuckets, samplePlannedInserts: plannedInserts.slice(0, 20),
      plannedInserts, scans, verifiedEuUrlMap: Object.fromEntries(verifiedEuUrlMap), failedArticles,
    }, null, 2));
  }
}

main().catch((error) => {
  console.error("Skill4ltu backfill failed", error);
  process.exitCode = 1;
});
