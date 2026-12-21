import "dotenv/config";
import { config as loadEnv } from "dotenv";
import { and, eq, inArray, lt } from "drizzle-orm";
import {
  getDb,
  processedArticles,
  rateLimits,
  sales,
  subscriptions,
  syncStatus,
  tanks,
} from "../src/db";
import { verifyOffersWithAi } from "../src/lib/ai-verifier";
import { dispatchSaleNotifications } from "../src/lib/notifications";
import {
  fetchArticleHtmlWithMeta,
  fetchWotEuRss,
  isCandidateOfferArticle,
  matchCandidateTanks,
  parseOfferArticleHtml,
} from "../src/lib/rss-parser";

loadEnv({ path: ".env.local", override: false });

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

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const forceAll = process.argv.includes("--force");

  console.log("Fetching WoT EU News RSS feed...");
  const rssItems = await fetchWotEuRss();
  console.log(`Found ${rssItems.length} RSS articles.`);

  const db = dryRun && !process.env.DATABASE_URL ? null : getDb();

  // Load already-processed URLs so each article is only checked once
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
    return;
  }

  if (!db) {
    console.log(
      "--dry-run without DATABASE_URL: showing candidate offer articles only."
    );
    for (const item of unprocessed) {
      const candidate = isCandidateOfferArticle(item);
      console.log(`  [${candidate ? "CHECK" : "SKIP "}] ${item.title} (${item.link})`);
    }
    return;
  }

  const masterTanks = await db.select().from(tanks);
  if (masterTanks.length === 0) {
    console.error(
      "The tanks table is empty! Run `npm run sync:tanks` first to populate the master tank catalog."
    );
    process.exit(1);
  }

  const tankById = new Map(masterTanks.map((t) => [t.tankId, t]));
  let totalNewSales = 0;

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

      // Guard against bot-challenge / empty stub pages returning HTTP 200 so we never
      // permanently blacklist a real offer in processed_articles.
      if (parsed.cleanBodyText.length < 200 && candidates.length === 0) {
        const preview = html.replace(/\s+/g, " ").slice(0, 350);
        console.warn(
          `  -> [WARN] Suspiciously short/empty article body (${parsed.cleanBodyText.length} chars); skipping processed_articles so next run retries. Preview: ${preview}`
        );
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
            totalNewSales++;
            console.log(`     + Recorded sale #${inserted[0].id} for ${tank.name}`);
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

      // Dispatch email alerts for newly recorded sales
      for (const saleId of insertedSaleIds) {
        const result = await dispatchSaleNotifications(saleId);
        console.log(
          `     @ Alerts for ${result.tankName}: sent=${result.sent}, skipped=${result.skippedAlreadySent}, errors=${result.errors}`
        );
      }
    } catch (err) {
      console.error(
        `  ! Error processing ${item.link}:`,
        err instanceof Error ? err.message : err
      );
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
            rawSummary: err instanceof Error ? err.message.slice(0, 280) : "Unknown error",
          })
          .onConflictDoNothing();
      }
    }
  }

  if (!dryRun) {
    await Promise.all([
      db
        .insert(syncStatus)
        .values({
          key: "offers_check",
          lastRunAt: new Date(),
          summary: `Scanned ${unprocessed.length} article(s); recorded ${totalNewSales} new sale(s).`,
        })
        .onConflictDoUpdate({
          target: syncStatus.key,
          set: {
            lastRunAt: new Date(),
            summary: `Scanned ${unprocessed.length} article(s); recorded ${totalNewSales} new sale(s).`,
          },
        }),
      pruneStaleRecords(db),
    ]);
  }

  console.log(`Finished checking offers. Recorded ${totalNewSales} new sale(s).`);
}

main().catch((err) => {
  console.error("Offer checker failed:", err);
  process.exit(1);
});
