import { and, eq, inArray, lt } from "drizzle-orm";
import {
  getDb,
  processedArticles,
  rateLimits,
  sales,
  subscriptions,
  syncStatus,
  tanks,
} from "@/db";
import { verifyOffersWithAi } from "@/lib/ai-verifier";
import { dispatchSaleNotifications } from "@/lib/notifications";
import {
  fetchArticleHtmlWithMeta,
  fetchWotEuRss,
  isCandidateOfferArticle,
  matchCandidateTanks,
  parseOfferArticleHtml,
} from "@/lib/rss-parser";

export interface ScannedArticleReport {
  url: string;
  title: string;
  action: "skipped_non_offer" | "skipped_stub" | "processed" | "error";
  httpStatus?: number;
  finalUrl?: string;
  htmlLen?: number;
  bodyLen?: number;
  goldSpans?: number;
  candidates?: number;
  stubBodyPreview?: string;
  extractor?: string;
  isTankSale?: boolean;
  offersCount?: number;
  recordedSales?: number;
  summary?: string;
}

export interface CheckOffersRunReport {
  rssCount: number;
  unprocessedCount: number;
  totalNewSales: number;
  scanned: ScannedArticleReport[];
}

async function pruneStaleRecords(db: ReturnType<typeof getDb>) {
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  await Promise.all([
    db.delete(rateLimits).where(lt(rateLimits.windowStart, oneDayAgo)),
    db
      .delete(subscriptions)
      .where(
        and(
          eq(subscriptions.verified, false),
          lt(subscriptions.createdAt, sevenDaysAgo)
        )
      ),
  ]);
}

export async function runCheckOffers(options?: {
  dryRun?: boolean;
  forceAll?: boolean;
}): Promise<CheckOffersRunReport> {
  const dryRun = options?.dryRun ?? false;
  const forceAll = options?.forceAll ?? false;

  console.log("Fetching WoT EU News RSS feed...");
  const rssItems = await fetchWotEuRss();
  console.log(`Found ${rssItems.length} RSS articles.`);

  const db = dryRun && !process.env.DATABASE_URL ? null : getDb();

  const processedSet = new Set<string>();
  if (db && !forceAll && rssItems.length > 0) {
    const urls = rssItems.map((i) => i.link);
    const existing = await db
      .select({ url: processedArticles.url })
      .from(processedArticles)
      .where(inArray(processedArticles.url, urls));
    for (const row of existing) {
      processedSet.add(row.url);
    }
  }

  const unprocessed = rssItems.filter((item) => !processedSet.has(item.link));
  console.log(`${unprocessed.length} unprocessed article(s) to evaluate.`);

  const report: CheckOffersRunReport = {
    rssCount: rssItems.length,
    unprocessedCount: unprocessed.length,
    totalNewSales: 0,
    scanned: [],
  };

  if (unprocessed.length === 0) {
    if (db && !dryRun) {
      await Promise.all([
        db
          .insert(syncStatus)
          .values({
            key: "offers_check",
            lastRunAt: new Date(),
            summary: "Checked RSS feed; no new articles.",
          })
          .onConflictDoUpdate({
            target: syncStatus.key,
            set: {
              lastRunAt: new Date(),
              summary: "Checked RSS feed; no new articles.",
            },
          }),
        pruneStaleRecords(db),
      ]);
    }
    console.log("Nothing new to process. Done.");
    return report;
  }

  if (!db) {
    console.log(
      "--dry-run without DATABASE_URL: showing candidate offer articles only."
    );
    for (const item of unprocessed) {
      const candidate = isCandidateOfferArticle(item);
      console.log(
        `  [${candidate ? "CHECK" : "SKIP "}] ${item.title} (${item.link})`
      );
      report.scanned.push({
        url: item.link,
        title: item.title,
        action: candidate ? "processed" : "skipped_non_offer",
      });
    }
    return report;
  }

  const masterTanks = await db.select().from(tanks);
  if (masterTanks.length === 0) {
    throw new Error(
      "The tanks table is empty! Run `npm run sync:tanks` first to populate the master tank catalog."
    );
  }

  const tankById = new Map(masterTanks.map((t) => [t.tankId, t]));

  for (const item of unprocessed) {
    if (!isCandidateOfferArticle(item)) {
      console.log(`[SKIP] Non-offer article: ${item.title}`);
      if (!dryRun) {
        await db
          .insert(processedArticles)
          .values({
            url: item.link,
            title: item.title,
            publishedAt: item.pubDate,
            status: "no_tank_sale",
            matchedTankCount: 0,
            extractor: "skipped",
            rawSummary: "Filtered out by RSS offer keywords.",
          })
          .onConflictDoNothing();
      }
      report.scanned.push({
        url: item.link,
        title: item.title,
        action: "skipped_non_offer",
      });
      continue;
    }

    console.log(`[SCAN] ${item.title} -> ${item.link}`);
    try {
      const { html, status, finalUrl } = await fetchArticleHtmlWithMeta(
        item.link
      );
      const parsed = parseOfferArticleHtml(html, item.link);
      const candidates = matchCandidateTanks(parsed, masterTanks);
      console.log(
        `  -> fetched status=${status}, finalUrl=${finalUrl}, htmlLen=${html.length}, bodyLen=${parsed.cleanBodyText.length}, goldSpans=${parsed.goldTankSpans.length}, candidates=${candidates.length}`
      );

      // Guard against bot-challenge / GeoIP / empty stub pages returning HTTP 200
      // so we never permanently blacklist a real offer in processed_articles.
      if (parsed.cleanBodyText.length < 500 && candidates.length === 0) {
        const stubBodyPreview = parsed.cleanBodyText.slice(0, 350);
        console.warn(
          `  -> [WARN] Suspiciously short/stub article body (${parsed.cleanBodyText.length} chars); skipping processed_articles so next run retries. Body: ${stubBodyPreview}`
        );
        report.scanned.push({
          url: item.link,
          title: item.title,
          action: "skipped_stub",
          httpStatus: status,
          finalUrl,
          htmlLen: html.length,
          bodyLen: parsed.cleanBodyText.length,
          goldSpans: parsed.goldTankSpans.length,
          candidates: 0,
          stubBodyPreview,
        });
        continue;
      }

      const verification = await verifyOffersWithAi(parsed, candidates);
      console.log(
        `  -> extractor=${verification.extractor}, isTankSale=${verification.isTankSale}, offers=${verification.offers.length}`
      );
      console.log(`  -> summary: ${verification.summary}`);

      if (dryRun) {
        for (const o of verification.offers) {
          const tank = tankById.get(o.tankId);
          console.log(
            `     * [DRY-RUN] ${tank?.name ?? o.tankId} (${o.channel}) ${o.priceLabel ?? ""}`
          );
        }
        report.scanned.push({
          url: item.link,
          title: item.title,
          action: "processed",
          httpStatus: status,
          finalUrl,
          htmlLen: html.length,
          bodyLen: parsed.cleanBodyText.length,
          goldSpans: parsed.goldTankSpans.length,
          candidates: candidates.length,
          extractor: verification.extractor,
          isTankSale: verification.isTankSale,
          offersCount: verification.offers.length,
          recordedSales: 0,
          summary: verification.summary,
        });
        continue;
      }

      const startsAt = parsed.startsAt ?? item.pubDate ?? new Date();
      const endsAt = parsed.endsAt;
      const insertedSaleIds: number[] = [];

      if (verification.isTankSale) {
        for (const offer of verification.offers) {
          const tank = tankById.get(offer.tankId);
          if (!tank) continue;

          const priceLabel =
            offer.priceLabel ||
            (offer.priceAmount && offer.currency
              ? `${offer.priceAmount} ${offer.currency}`
              : offer.channel === "ingame_gold" && tank.priceGold
                ? `~${tank.priceGold.toLocaleString("en-US")} Gold (base)`
                : null);

          const inserted = await db
            .insert(sales)
            .values({
              tankId: offer.tankId,
              channel: offer.channel,
              priceAmount:
                offer.priceAmount != null ? String(offer.priceAmount) : null,
              currency: offer.currency ?? null,
              priceLabel,
              startsAt,
              endsAt,
              sourceType: "rss_auto",
              sourceTitle: item.title,
              sourceUrl: item.link,
              notes: offer.notes ?? null,
            })
            .onConflictDoNothing({
              target: [sales.tankId, sales.sourceUrl],
            })
            .returning({ id: sales.id });

          if (inserted.length > 0) {
            insertedSaleIds.push(inserted[0].id);
            report.totalNewSales++;
            console.log(
              `     + Recorded sale #${inserted[0].id} for ${tank.name}`
            );
          }
        }
      }

      await db
        .insert(processedArticles)
        .values({
          url: item.link,
          title: item.title,
          publishedAt: item.pubDate,
          status:
            verification.isTankSale && verification.offers.length > 0
              ? "sale_detected"
              : "no_tank_sale",
          matchedTankCount: verification.offers.length,
          extractor: verification.extractor,
          rawSummary: verification.summary,
        })
        .onConflictDoUpdate({
          target: processedArticles.url,
          set: {
            status:
              verification.isTankSale && verification.offers.length > 0
                ? "sale_detected"
                : "no_tank_sale",
            matchedTankCount: verification.offers.length,
            extractor: verification.extractor,
            rawSummary: verification.summary,
            processedAt: new Date(),
          },
        });

      for (const saleId of insertedSaleIds) {
        const result = await dispatchSaleNotifications(saleId);
        console.log(
          `     @ Alerts for ${result.tankName}: sent=${result.sent}, skipped=${result.skippedAlreadySent}, errors=${result.errors}`
        );
      }

      report.scanned.push({
        url: item.link,
        title: item.title,
        action: "processed",
        httpStatus: status,
        finalUrl,
        htmlLen: html.length,
        bodyLen: parsed.cleanBodyText.length,
        goldSpans: parsed.goldTankSpans.length,
        candidates: candidates.length,
        extractor: verification.extractor,
        isTankSale: verification.isTankSale,
        offersCount: verification.offers.length,
        recordedSales: insertedSaleIds.length,
        summary: verification.summary,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`  ! Error processing ${item.link}:`, msg);
      if (!dryRun) {
        await db
          .insert(processedArticles)
          .values({
            url: item.link,
            title: item.title,
            publishedAt: item.pubDate,
            status: "error",
            matchedTankCount: 0,
            extractor: "skipped",
            rawSummary: msg.slice(0, 280),
          })
          .onConflictDoNothing();
      }
      report.scanned.push({
        url: item.link,
        title: item.title,
        action: "error",
        summary: msg.slice(0, 280),
      });
    }
  }

  if (!dryRun) {
    await Promise.all([
      db
        .insert(syncStatus)
        .values({
          key: "offers_check",
          lastRunAt: new Date(),
          summary: `Scanned ${unprocessed.length} article(s); recorded ${report.totalNewSales} new sale(s).`,
        })
        .onConflictDoUpdate({
          target: syncStatus.key,
          set: {
            lastRunAt: new Date(),
            summary: `Scanned ${unprocessed.length} article(s); recorded ${report.totalNewSales} new sale(s).`,
          },
        }),
      pruneStaleRecords(db),
    ]);
  }

  console.log(
    `Finished checking offers. Recorded ${report.totalNewSales} new sale(s).`
  );
  return report;
}
