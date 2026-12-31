import "dotenv/config";
import { config as loadEnv } from "dotenv";
import { inArray } from "drizzle-orm";
import { getDb, processedArticles, sales, tanks } from "../src/db";
import { verifyOffersWithAi } from "../src/lib/ai-verifier";
import {
  fetchArticleHtml,
  matchCandidateTanks,
  parseOfferArticleHtml,
} from "../src/lib/rss-parser";

loadEnv({ path: ".env.local", override: false });

type Category = "specials" | "general-news";
const GENERAL_OFFER_PATTERN =
  /(box|boxes|chest|chests|crate|crates|footlocker|raumfalte|assembly-shop|auction|trade-in|special-offers|offers|bundles|caravan|black-market|battle-pass|holiday-ops|waffentrager|emerald|shamrock|serpentine|glorious-in-green|anniversary|marathon|premium-shop)/i;

// Obvious non-tank special slugs to skip immediately without wasting Gemini quota
const SKIP_SLUG_PATTERN =
  /(x2-fever|x3-fever|x5-fever|xp-fever|free-xp|crew-is-crucial|consumables|equipment|garage-slots|discount-fever|boosteroid|merch|apparel|customizations|styles-only|twitch-drops|amazon-|wot-plus|battle-pass-points|bond-shop|personal-reserves|credit-boost|gold-for-)/i;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getPageArg(flag: string, fallback: number): number {
  const arg = process.argv.find((a) => a.startsWith(flag + "="));
  if (!arg) return fallback;
  const n = Number(arg.slice(flag.length + 1));
  if (!Number.isInteger(n) || n < 1 || n > 60) throw new Error(flag + " must be 1..60");
  return n;
}

async function fetchArchivePageLinks(category: Category, pageNo: number): Promise<string[] | null> {
  const base = `https://worldoftanks.eu/en/news/${category}/`;
  const url = pageNo === 1 ? base : `${base}p${pageNo}/`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "WoTAlerts/1.0 (+https://github.com)",
      "Accept-Language": "en-US,en;q=0.9",
    },
    cache: "no-store",
  });

  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Archive page ${pageNo} returned HTTP ${res.status}`);
  }

  const html = await res.text();
  const matches = html.match(new RegExp(`/en/news/${category}/[a-z0-9_-]+/`, "gi")) ?? [];
  const unique = new Set<string>();
  for (const path of matches) {
    const slug = path.split("/")[4];
    if (/^p\d+$/i.test(slug)) continue;
    if (category === "general-news" &&
        (!GENERAL_OFFER_PATTERN.test(slug) || SKIP_SLUG_PATTERN.test(slug))) continue;
    unique.add(`https://worldoftanks.eu${path}`);
  }
  return Array.from(unique);
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const pages = getPageArg("--pages", 3);
  const startPage = getPageArg("--start-page", 1);
  const rescanRich = process.argv.includes("--rescan-rich");
  const category = process.argv.find((a) => a.startsWith("--category="))?.slice(11) ?? "specials";
  if (category !== "specials" && category !== "general-news" && category !== "all") {
    throw new Error("Expected --category=specials|general-news|all");
  }
  const categories: Category[] = category === "all" ? ["specials", "general-news"] : [category];

  console.log(
    `Starting one-time historical backfill across ${pages} archive page(s) (dryRun=${dryRun}, ZERO subscriber emails will be sent)...`
  );

  const allUrls = new Set<string>();
  for (const section of categories) {
    for (let p = startPage; p < startPage + pages; p++) {
      await sleep(350);
      const links = await fetchArchivePageLinks(section, p);
      if (links === null) break;
      console.log(`${section} page ${p}: found ${links.length} article(s).`);
      for (const link of links) allUrls.add(link);
    }
  }

  const urls = Array.from(allUrls);
  console.log(`Total unique historical URLs: ${urls.length}`);

  const db = getDb();
  const masterTanks = await db.select().from(tanks);
  if (masterTanks.length === 0) {
    console.error("Tanks table is empty. Run `npm run sync:tanks` first.");
    process.exit(1);
  }
  const tankById = new Map(masterTanks.map((t) => [t.tankId, t]));

  // Skip already-processed URLs so the script is 100% resumable
  const processedSet = new Set<string>();
  const chunkSize = 100;
  for (let i = 0; i < urls.length; i += chunkSize) {
    const slice = urls.slice(i, i + chunkSize);
    const rows = await db
      .select({ url: processedArticles.url, status: processedArticles.status })
      .from(processedArticles)
      .where(inArray(processedArticles.url, slice));
    for (const r of rows) {
      if (rescanRich && r.status === "no_tank_sale") continue;
      processedSet.add(r.url);
    }
  }

  const pendingUrls = urls.filter((u) => !processedSet.has(u));
  console.log(
    `Already processed: ${processedSet.size} | Remaining to scan: ${pendingUrls.length}`
  );

  let skippedNonTank = 0;
  let scanned = 0;
  let articlesWithSales = 0;
  let newSalesRecorded = 0;
  let errors = 0;

  for (let idx = 0; idx < pendingUrls.length; idx++) {
    const url = pendingUrls[idx];
    const slug = url.split("/").at(-2)!;

    if (SKIP_SLUG_PATTERN.test(slug)) {
      skippedNonTank++;
      if (!dryRun) {
        await db
          .insert(processedArticles)
          .values({
            url,
            title: slug,
            status: "no_tank_sale",
            matchedTankCount: 0,
            extractor: "skipped",
            rawSummary: "Skipped non-tank special by URL slug during backfill.",
          })
          .onConflictDoNothing();
      }
      continue;
    }

    scanned++;
    try {
      await sleep(350);
      const html = await fetchArticleHtml(url);
      const parsed = parseOfferArticleHtml(html, url);
      const candidates = matchCandidateTanks(parsed, masterTanks);

      if (candidates.length === 0) {
        if (!dryRun) {
          await db
            .insert(processedArticles)
            .values({
              url,
              title: parsed.title || slug,
              publishedAt: parsed.publishedAt,
              status: "no_tank_sale",
              matchedTankCount: 0,
              extractor: "heuristic",
              rawSummary: "No candidate premium/special tanks found.",
            })
            .onConflictDoNothing();
        }
        continue;
      }

      // Polite spacing before Gemini API call
      await sleep(900);
      const verification = await verifyOffersWithAi(parsed, candidates);

      // CRITICAL: Never default to "today" for historical backfill!
      const startsAt = parsed.startsAt ?? parsed.publishedAt;
      const endsAt = parsed.endsAt;

      if (!startsAt) {
        console.log(
          `[${idx + 1}/${pendingUrls.length}] [NO-DATE] ${parsed.title} -> skipping sale insert`
        );
        if (!dryRun) {
          await db
            .insert(processedArticles)
            .values({
              url,
              title: parsed.title || slug,
              status: "no_tank_sale",
              matchedTankCount: 0,
              extractor: verification.extractor,
              rawSummary: "Skipped: no valid historical date found in article.",
            })
            .onConflictDoNothing();
        }
        continue;
      }

      if (verification.isTankSale && verification.offers.length > 0) {
        articlesWithSales++;
        console.log(
          `[${idx + 1}/${pendingUrls.length}] [SALE x${verification.offers.length}] (${startsAt.toISOString().slice(0, 10)}) ${parsed.title} [${verification.extractor}]`
        );

        if (!dryRun) {
          const now = new Date();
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
                sourceTitle: parsed.title || slug,
                sourceUrl: url,
                notes: offer.notes ?? null,
                // Mark as notified so historical backfill NEVER triggers emails
                notifiedAt: now,
                endingNotifiedAt: now,
              })
              .onConflictDoNothing({
                target: [sales.tankId, sales.sourceUrl],
              })
              .returning({ id: sales.id });

            if (inserted.length > 0) {
              newSalesRecorded++;
            }
          }
        }
      } else {
        console.log(
          `[${idx + 1}/${pendingUrls.length}] [NONE] ${parsed.title} [${verification.extractor}]`
        );
      }

      if (!dryRun) {
        await db
          .insert(processedArticles)
          .values({
            url,
            title: parsed.title || slug,
            publishedAt: parsed.publishedAt ?? startsAt,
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
      }
    } catch (err) {
      errors++;
      console.error(
        `[${idx + 1}/${pendingUrls.length}] [ERR] ${url}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  console.log("========================================");
  console.log(`Backfill complete!`);
  console.log(`  Archive URLs discovered : ${urls.length}`);
  console.log(`  Skipped (non-tank slug) : ${skippedNonTank}`);
  console.log(`  Articles scanned        : ${scanned}`);
  console.log(`  Articles with tank sales: ${articlesWithSales}`);
  console.log(`  New sales recorded      : ${newSalesRecorded}`);
  console.log(`  Errors                  : ${errors}`);
  console.log("========================================");
}

main().catch((err) => {
  console.error("Backfill failed:", err);
  process.exit(1);
});
