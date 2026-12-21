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
import {
  dispatchPendingSaleNotifications,
  type DispatchSummary,
} from "@/lib/notifications";
import {
  fetchArticleHtmlWithMeta,
  fetchWotEuRss,
  isCandidateOfferArticle,
  matchCandidateTanks,
  parseOfferArticleHtml,
  type RssArticleItem,
} from "@/lib/rss-parser";

export const MAX_ARTICLE_FETCH_ATTEMPTS = 4;
const RETRYABLE_STATUSES = ["retry_1", "retry_2", "retry_3"] as const;

export function getRetryAttemptNumber(status: string): number {
  const match = /^retry_(\d+)$/.exec(status);
  return match ? Number(match[1]) : 0;
}

/** Bounded exponential backoff: 1h after attempt 1, 2h after attempt 2, 4h after attempt 3. */
export function getRetryBackoffMs(attempt: number): number {
  const clamped = Math.max(1, Math.min(attempt, MAX_ARTICLE_FETCH_ATTEMPTS - 1));
  return Math.pow(2, clamped - 1) * 60 * 60 * 1000;
}

export function isRetryDue(
  status: string,
  processedAt: Date,
  now = new Date()
): boolean {
  const attempt = getRetryAttemptNumber(status);
  if (attempt < 1 || attempt >= MAX_ARTICLE_FETCH_ATTEMPTS) return false;
  return now.getTime() - processedAt.getTime() >= getRetryBackoffMs(attempt);
}

export function getNextRetryStatus(previousAttempts: number): string {
  const nextAttempt = previousAttempts + 1;
  return nextAttempt >= MAX_ARTICLE_FETCH_ATTEMPTS
    ? "error_exhausted"
    : `retry_${nextAttempt}`;
}

export interface ScannedArticleReport {
  url: string;
  title: string;
  action:
    | "skipped_non_offer"
    | "retry_scheduled"
    | "retry_exhausted"
    | "processed"
    | "error";
  attempt?: number;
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
  dueRetryCount: number;
  exhaustedRetries: number;
  totalNewSales: number;
  pendingNotificationRuns: DispatchSummary[];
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

async function recordRetryableFailure(
  db: ReturnType<typeof getDb>,
  item: { link: string; title: string; pubDate: Date | null },
  previousAttempts: number,
  reason: string,
  now: Date
): Promise<{ status: string; attempt: number; exhausted: boolean }> {
  const nextStatus = getNextRetryStatus(previousAttempts);
  const attempt = previousAttempts + 1;
  const exhausted = nextStatus === "error_exhausted";
  const summary = `[attempt ${attempt}/${MAX_ARTICLE_FETCH_ATTEMPTS}] ${reason}`.slice(
    0,
    280
  );

  await db
    .insert(processedArticles)
    .values({
      url: item.link,
      title: item.title,
      publishedAt: item.pubDate,
      status: nextStatus,
      matchedTankCount: 0,
      extractor: "retry",
      rawSummary: summary,
      processedAt: now,
    })
    .onConflictDoUpdate({
      target: processedArticles.url,
      set: {
        status: nextStatus,
        rawSummary: summary,
        processedAt: now,
      },
    });

  return { status: nextStatus, attempt, exhausted };
}

export async function runCheckOffers(options?: {
  dryRun?: boolean;
  forceAll?: boolean;
  now?: Date;
}): Promise<CheckOffersRunReport> {
  const dryRun = options?.dryRun ?? false;
  const forceAll = options?.forceAll ?? false;
  const now = options?.now ?? new Date();

  console.log("Fetching WoT EU News RSS feed...");
  let rssItems: RssArticleItem[] = [];
  let rssFetchError: string | null = null;
  try {
    rssItems = await fetchWotEuRss();
    console.log(`Found ${rssItems.length} RSS articles.`);
  } catch (err) {
    rssFetchError = err instanceof Error ? err.message : String(err);
    console.error("RSS fetch failed; continuing with due retries and pending alerts:", rssFetchError);
  }

  const db = dryRun && !process.env.DATABASE_URL ? null : getDb();

  // Build work queue: new RSS articles + due retries (even after leaving the RSS feed)
  const existingStatusByUrl = new Map<
    string,
    { status: string; processedAt: Date; title: string; publishedAt: Date | null }
  >();
  const dueRetryItems: Array<{
    item: RssArticleItem;
    previousAttempts: number;
  }> = [];

  if (db) {
    const rssUrls = rssItems.map((i) => i.link);
    const [existingForRss, pendingRetryRows] = await Promise.all([
      rssUrls.length > 0 && !forceAll
        ? db
            .select({
              url: processedArticles.url,
              status: processedArticles.status,
              processedAt: processedArticles.processedAt,
              title: processedArticles.title,
              publishedAt: processedArticles.publishedAt,
            })
            .from(processedArticles)
            .where(inArray(processedArticles.url, rssUrls))
        : Promise.resolve([]),
      db
        .select({
          url: processedArticles.url,
          status: processedArticles.status,
          processedAt: processedArticles.processedAt,
          title: processedArticles.title,
          publishedAt: processedArticles.publishedAt,
        })
        .from(processedArticles)
        .where(inArray(processedArticles.status, [...RETRYABLE_STATUSES])),
    ]);

    for (const row of existingForRss) {
      existingStatusByUrl.set(row.url, row);
    }

    const rssByUrl = new Map(rssItems.map((i) => [i.link, i]));
    for (const row of pendingRetryRows) {
      existingStatusByUrl.set(row.url, row);
      if (forceAll || isRetryDue(row.status, row.processedAt, now)) {
        const rssMatch = rssByUrl.get(row.url);
        dueRetryItems.push({
          item: rssMatch ?? {
            title: row.title,
            link: row.url,
            pubDate: row.publishedAt,
            categories: [],
            description: "",
          },
          previousAttempts: getRetryAttemptNumber(row.status),
        });
      }
    }
  }

  const queuedUrls = new Set(dueRetryItems.map((r) => r.item.link));
  const newRssWork: Array<{ item: RssArticleItem; previousAttempts: number }> = [];
  for (const item of rssItems) {
    if (queuedUrls.has(item.link)) continue;
    if (!forceAll && existingStatusByUrl.has(item.link)) continue;
    newRssWork.push({ item, previousAttempts: 0 });
  }

  const workQueue = [...dueRetryItems, ...newRssWork];
  console.log(
    `${newRssWork.length} new article(s) and ${dueRetryItems.length} due retry(s) to evaluate.`
  );

  const report: CheckOffersRunReport = {
    rssCount: rssItems.length,
    unprocessedCount: newRssWork.length,
    dueRetryCount: dueRetryItems.length,
    exhaustedRetries: 0,
    totalNewSales: 0,
    pendingNotificationRuns: [],
    scanned: [],
  };

  if (workQueue.length === 0) {
    if (db && !dryRun) {
      // Always process pending/failed sale notifications even when RSS has no new articles
      report.pendingNotificationRuns = await dispatchPendingSaleNotifications(now);
      await Promise.all([
        db
          .insert(syncStatus)
          .values({
            key: "offers_check",
            lastRunAt: now,
            summary: rssFetchError
              ? `RSS unavailable (${rssFetchError.slice(0, 100)}); processed ${report.pendingNotificationRuns.length} pending notification(s).`
              : "Checked RSS feed; no new articles.",
          })
          .onConflictDoUpdate({
            target: syncStatus.key,
            set: {
              lastRunAt: now,
              summary: rssFetchError
                ? `RSS unavailable (${rssFetchError.slice(0, 100)}); processed ${report.pendingNotificationRuns.length} pending notification(s).`
                : "Checked RSS feed; no new articles.",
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
    for (const { item } of workQueue) {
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

  for (const { item, previousAttempts } of workQueue) {
    if (previousAttempts === 0 && !isCandidateOfferArticle(item)) {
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
            processedAt: now,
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

    console.log(
      `[SCAN${previousAttempts > 0 ? ` retry #${previousAttempts + 1}` : ""}] ${item.title} -> ${item.link}`
    );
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
      if (parsed.cleanBodyText.length < 500 && candidates.length === 0) {
        const stubBodyPreview = parsed.cleanBodyText.slice(0, 350);
        console.warn(
          `  -> [WARN] Suspiciously short/stub article body (${parsed.cleanBodyText.length} chars); scheduling bounded retry.`
        );
        let action: "retry_scheduled" | "retry_exhausted" = "retry_scheduled";
        let attempt = previousAttempts + 1;
        if (!dryRun) {
          const retryRes = await recordRetryableFailure(
            db,
            item,
            previousAttempts,
            `Stub/empty HTML body (${parsed.cleanBodyText.length} chars)`,
            now
          );
          attempt = retryRes.attempt;
          if (retryRes.exhausted) {
            action = "retry_exhausted";
            report.exhaustedRetries++;
          }
        }
        report.scanned.push({
          url: item.link,
          title: item.title,
          action,
          attempt,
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

      const startsAt = parsed.startsAt ?? item.pubDate ?? now;
      const endsAt = parsed.endsAt;
      let recordedForArticle = 0;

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
            recordedForArticle++;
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
          processedAt: now,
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
            processedAt: now,
          },
        });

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
        recordedSales: recordedForArticle,
        summary: verification.summary,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`  ! Error processing ${item.link}:`, msg);
      let action: "retry_scheduled" | "retry_exhausted" = "retry_scheduled";
      let attempt = previousAttempts + 1;
      if (!dryRun) {
        const retryRes = await recordRetryableFailure(
          db,
          item,
          previousAttempts,
          msg,
          now
        );
        attempt = retryRes.attempt;
        if (retryRes.exhausted) {
          action = "retry_exhausted";
          report.exhaustedRetries++;
        }
      }
      report.scanned.push({
        url: item.link,
        title: item.title,
        action,
        attempt,
        summary: msg.slice(0, 280),
      });
    }
  }

  if (!dryRun) {
    // Dispatch ALL pending notifications (newly inserted + any previously failed / newly started)
    report.pendingNotificationRuns = await dispatchPendingSaleNotifications(now);
    for (const res of report.pendingNotificationRuns) {
      console.log(
        `     @ Alerts for ${res.tankName}: sent=${res.sent}, skipped=${res.skippedAlreadySent}, errors=${res.errors}${
          res.deferredUpcoming
            ? " (deferred upcoming)"
            : res.suppressedExpired
              ? " (suppressed expired)"
              : ""
        }`
      );
    }

    await Promise.all([
      db
        .insert(syncStatus)
        .values({
          key: "offers_check",
          lastRunAt: now,
          summary: `Scanned ${workQueue.length} article(s); recorded ${report.totalNewSales} new sale(s)${
            report.exhaustedRetries > 0
              ? `; ${report.exhaustedRetries} exhausted retry(s)`
              : ""
          }.`,
        })
        .onConflictDoUpdate({
          target: syncStatus.key,
          set: {
            lastRunAt: now,
            summary: `Scanned ${workQueue.length} article(s); recorded ${report.totalNewSales} new sale(s)${
              report.exhaustedRetries > 0
                ? `; ${report.exhaustedRetries} exhausted retry(s)`
                : ""
            }.`,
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
