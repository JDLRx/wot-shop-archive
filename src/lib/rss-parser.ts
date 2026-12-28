import * as cheerio from "cheerio";
import { XMLParser } from "fast-xml-parser";
import type { Tank } from "@/db/schema";
import { normalizeTankName } from "@/lib/normalize";

export const WOT_EU_RSS_URL = "https://worldoftanks.eu/en/rss/news/";

export interface RssArticleItem {
  title: string;
  link: string;
  pubDate: Date | null;
  categories: string[];
  description: string;
}

export interface ParsedOfferArticle {
  url: string;
  title: string;
  ogDescription: string;
  goldTankSpans: string[];
  allTankSpans: string[];
  sectionHeadings: string[];
  publishedAt: Date | null;
  startsAt: Date | null;
  endsAt: Date | null;
  channelHint:
    | "premium_shop"
    | "ingame_gold"
    | "auction"
    | "trade_in"
    | "battle_pass"
    | "loot_boxes"
    | "event"
    | "other";
  cleanBodyText: string;
}

export interface CandidateTankMatch {
  tankId: number;
  name: string;
  shortName: string;
  tier: number;
  nation: string;
  type: string;
  isPremium: boolean;
  isGift: boolean;
  priceGold: number | null;
  matchedIn: ("og_description" | "heading" | "gold_span" | "body_span")[];
}

const OFFER_KEYWORDS =
  /\b(offer|offers|premium|shop|sale|sales|gold|bundle|bundles|auction|trade[- ]?in|assembly shop|festive|specials|store|vehicle|tank|tanks|large boxes|loot boxes|emerald boxes|emerald chests|crates|cargo)\b/i;

const EXCLUDE_TITLE_KEYWORDS =
  /\b(micropatch|patch notes|update \d|common test|twitch drops|esports|invitational|tournament|merch|apparel|tank models|streams|wallpapers|music)\b/i;

export async function fetchWotEuRss(
  rssUrl = WOT_EU_RSS_URL
): Promise<RssArticleItem[]> {
  const res = await fetch(rssUrl, {
    headers: {
      "User-Agent": "WoTAlerts/1.0 (+https://github.com)",
      Accept: "application/rss+xml, application/xml, text/xml",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch WoT EU RSS (${res.status})`);
  }

  const xml = await res.text();
  return parseRssXml(xml);
}

export function parseRssXml(xml: string): RssArticleItem[] {
  const parser = new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
    trimValues: true,
  });

  const parsed = parser.parse(xml);
  const rawItems = parsed?.rss?.channel?.item;
  if (!rawItems) return [];

  const items = Array.isArray(rawItems) ? rawItems : [rawItems];

  return items
    .map((item: Record<string, unknown>) => {
      const title = extractText(item.title);
      const link = extractText(item.link);
      const pubDateRaw = extractText(item.pubDate);
      const description = stripHtml(extractText(item.description));

      const rawCats = item.category;
      const catArr = Array.isArray(rawCats)
        ? rawCats
        : rawCats
          ? [rawCats]
          : [];
      const categories = catArr.map(extractText).filter(Boolean);

      const pubDate = pubDateRaw ? new Date(pubDateRaw) : null;
      return {
        title,
        link,
        pubDate: pubDate && !Number.isNaN(pubDate.getTime()) ? pubDate : null,
        categories,
        description,
      };
    })
    .filter((i: RssArticleItem) => Boolean(i.link && i.title));
}

function extractText(val: unknown): string {
  if (typeof val === "string") return val.trim();
  if (val && typeof val === "object" && "#text" in val) {
    return String((val as { "#text": unknown })["#text"] ?? "").trim();
  }
  return "";
}

function stripHtml(input: string): string {
  return input.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function isCandidateOfferArticle(item: RssArticleItem): boolean {
  const lowerUrl = item.link.toLowerCase();
  const isSpecialsUrl =
    lowerUrl.includes("/news/specials/") ||
    lowerUrl.includes("/news/premium-shop/");

  // Explicitly skip non-sale articles like merch, streams, micropatches, tournaments
  if (EXCLUDE_TITLE_KEYWORDS.test(item.title) && !isSpecialsUrl) {
    return false;
  }

  if (isSpecialsUrl) {
    return !/\b(merch|apparel|tank models)\b/i.test(item.title);
  }

  const combined = `${item.title} ${item.description} ${item.categories.join(" ")}`;
  return OFFER_KEYWORDS.test(combined);
}

export interface FetchedArticleResult {
  html: string;
  status: number;
  finalUrl: string;
}

export async function fetchArticleHtmlWithMeta(
  url: string
): Promise<FetchedArticleResult> {
  const proxyUrl = process.env.ARTICLE_FETCH_PROXY_URL?.trim();
  if (proxyUrl) {
    const proxySecret = process.env.ARTICLE_FETCH_PROXY_SECRET?.trim();
    if (!proxySecret) {
      throw new Error(
        "ARTICLE_FETCH_PROXY_SECRET is required when ARTICLE_FETCH_PROXY_URL is set."
      );
    }

    const res = await fetch(proxyUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${proxySecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ url }),
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });

    if (!res.ok) {
      throw new Error(`Article fetch proxy failed for ${url} (${res.status})`);
    }

    const payload = (await res.json()) as {
      status?: unknown;
      finalUrl?: unknown;
      html?: unknown;
    };
    if (typeof payload.status !== "number" || typeof payload.html !== "string") {
      throw new Error(
        `Article fetch proxy returned an invalid payload for ${url}`
      );
    }
    if (payload.status < 200 || payload.status >= 300) {
      throw new Error(`Failed to fetch article ${url} (${payload.status})`);
    }

    return {
      html: payload.html,
      status: payload.status,
      finalUrl:
        typeof payload.finalUrl === "string" && payload.finalUrl
          ? payload.finalUrl
          : url,
    };
  }

  const res = await fetch(url, {
    headers: {
      "User-Agent": "WoTAlerts/1.0 (+https://wotalerts.com)",
      "Accept-Language": "en-US,en;q=0.9",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch article ${url} (${res.status})`);
  }

  return {
    html: await res.text(),
    status: res.status,
    finalUrl: res.url || url,
  };
}

export async function fetchArticleHtml(url: string): Promise<string> {
  const { html } = await fetchArticleHtmlWithMeta(url);
  return html;
}

export function parseOfferArticleHtml(
  html: string,
  url: string
): ParsedOfferArticle {
  const $ = cheerio.load(html);

  const title =
    $('meta[property="og:title"]').attr("content")?.trim() ||
    $("h1").first().text().trim() ||
    $("title").text().trim();

  const ogDescription =
    $('meta[property="og:description"]').attr("content")?.trim() ||
    $('meta[name="description"]').attr("content")?.trim() ||
    "";

  const publishedAt = extractPublishedDate($);

  // Remove global chrome (nav, footer, scripts, styles) before reading article body
  $(
    "script, style, noscript, nav, footer, header, .nav-wrapper, .footer, .commonmenu-wrapper"
  ).remove();

  // Extract main article timestamps from Wargaming's data-timestamp attributes
  const timestampSet = new Set<number>();
  $("[data-timestamp]").each((_, el) => {
    const raw = $(el).attr("data-timestamp");
    if (!raw || !/^\d{9,11}$/.test(raw.trim())) return;
    const sec = Number(raw.trim());
    // Sanity check: between 2020 and 2040
    if (sec >= 1577836800 && sec <= 2208988800) {
      timestampSet.add(sec);
    }
  });

  const sortedTs = Array.from(timestampSet).sort((a, b) => a - b);
  const startsAt = sortedTs.length > 0 ? new Date(sortedTs[0] * 1000) : null;
  const endsAt =
    sortedTs.length > 1
      ? new Date(sortedTs[sortedTs.length - 1] * 1000)
      : null;

  // Wargaming marks premium tanks with span.content-tank_name__gold on classic articles,
  // and with .default-tooltip_title / .vehicle-name on newer Rich Article pages (e.g. Holiday Ops Large Boxes)
  const cleanRichText = (raw: string) =>
    raw
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\u00A0/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const richArticleVehicleTitles: string[] = [];
  $(".default-tooltip_title").each((_, el) => {
    const titleText = cleanRichText($(el).text());
    const siblingDesc = cleanRichText(
      $(el).siblings(".default-tooltip_text").text()
    );
    if (
      titleText &&
      titleText.length <= 80 &&
      (!siblingDesc || /\btier\b/i.test(siblingDesc))
    ) {
      richArticleVehicleTitles.push(titleText);
    }
  });
  $(".vehicle-name").each((_, el) => {
    const text = cleanRichText($(el).text());
    if (text && text.length >= 2 && text.length <= 80) {
      richArticleVehicleTitles.push(text);
    }
  });

  const goldTankSpans = uniqueStrings([
    ...$("span.content-tank_name__gold")
      .map((_, el) => cleanRichText($(el).text()))
      .get(),
    ...richArticleVehicleTitles,
  ]);

  const allTankSpans = uniqueStrings([
    ...$("span.content-tank_name")
      .map((_, el) => cleanRichText($(el).text()))
      .get(),
    ...richArticleVehicleTitles,
  ]);

  const sectionHeadings = uniqueStrings(
    $("h1, h2, h3, h4")
      .map((_, el) => cleanRichText($(el).text()))
      .get()
      .filter((t) => t.length >= 2 && t.length <= 120)
  );

  // Build concise cleaned body text for AI inspection & channel detection
  const mainContainer =
    $("article").first().length > 0
      ? $("article").first()
      : $("main").first().length > 0
        ? $("main").first()
        : $("body");

  const richVehicleSummary =
    richArticleVehicleTitles.length > 0
      ? ` Featured vehicles in article widgets: ${uniqueStrings(richArticleVehicleTitles).join(", ")}. `
      : "";

  const cleanBodyText = (
    richVehicleSummary + cleanRichText(mainContainer.text())
  ).slice(0, 10000);

  const channelHint = detectChannelHint(
    `${url.replace(/[-_/]+/g, " ")} ${title} ${ogDescription} ${cleanBodyText.slice(0, 3000)}`
  );

  return {
    url,
    title,
    ogDescription,
    goldTankSpans,
    allTankSpans,
    sectionHeadings,
    publishedAt,
    startsAt,
    endsAt,
    channelHint,
    cleanBodyText,
  };
}

function parseValidArticleDate(raw: string | undefined | null): Date | null {
  if (!raw) return null;
  const d = new Date(raw.trim());
  if (Number.isNaN(d.getTime())) return null;
  const year = d.getUTCFullYear();
  if (year < 2015 || year > 2040) return null;
  return d;
}

function extractPublishedDate($: cheerio.CheerioAPI): Date | null {
  const metaDate = parseValidArticleDate(
    $('meta[property="article:published_time"]').attr("content")
  );
  if (metaDate) return metaDate;

  let jsonLdDate: Date | null = null;
  $('script[type="application/ld+json"]').each((_, el) => {
    if (jsonLdDate) return;
    const text = $(el).text();
    const m = text.match(/"datePublished"\s*:\s*"([^"]+)"/);
    if (m?.[1]) {
      jsonLdDate = parseValidArticleDate(m[1]);
    }
  });
  if (jsonLdDate) return jsonLdDate;

  const timeElDate = parseValidArticleDate(
    $("time[datetime]").first().attr("datetime")
  );
  return timeElDate;
}

function detectChannelHint(
  text: string
): ParsedOfferArticle["channelHint"] {
  const lower = text.toLowerCase();
  if (
    /\b(large box(?:es)?|loot box(?:es)?|emerald box(?:es)?|emerald chests?|serpentine box(?:es)?|shamrock box(?:es)?|raumfalte|engineer'?s? crates?|footlockers?)\b/.test(
      lower
    )
  ) {
    return "loot_boxes";
  }
  if (/\btrade[- ]?in\b/.test(lower)) return "trade_in";
  if (/\bauction\b/.test(lower)) return "auction";
  if (
    /\bbattle pass\b/.test(lower) &&
    /\b(special chapter|improved pass|bundle|bundles|chapter|stage)\b/.test(
      lower
    )
  ) {
    return "battle_pass";
  }
  if (
    /\b(spend your gold|for gold|in-game store|in-game shop|available for gold)\b/.test(
      lower
    ) &&
    !/\bpremium shop\b/.test(lower)
  ) {
    return "ingame_gold";
  }
  if (/\bpremium shop\b/.test(lower)) return "premium_shop";
  if (/\b(assembly shop|black market|caravan|holiday ops)\b/.test(lower)) {
    return "event";
  }
  return "premium_shop";
}

function uniqueStrings(arr: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of arr) {
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

type MasterTankCandidate = Pick<
  Tank,
  | "tankId"
  | "name"
  | "shortName"
  | "normalizedName"
  | "tier"
  | "nation"
  | "type"
  | "isPremium"
  | "isGift"
  | "priceGold"
>;

interface TankMatcherIndex {
  byNormName: Map<string, MasterTankCandidate>;
  byNormShort: Map<string, MasterTankCandidate>;
  premiumPatterns: { tank: MasterTankCandidate; pattern: RegExp }[];
}

// Cache lookup maps and precompiled regexes per masterTanks array across articles in a run
const matcherIndexCache = new WeakMap<object, TankMatcherIndex>();

function getTankMatcherIndex(
  masterTanks: MasterTankCandidate[]
): TankMatcherIndex {
  const cached = matcherIndexCache.get(masterTanks);
  if (cached) return cached;

  const byNormName = new Map<string, MasterTankCandidate>();
  const byNormShort = new Map<string, MasterTankCandidate>();
  const premiumPatterns: { tank: MasterTankCandidate; pattern: RegExp }[] = [];

  for (const tank of masterTanks) {
    // Prefer premium/gift when two tanks share a normalized name
    const existing = byNormName.get(tank.normalizedName);
    if (!existing || ((tank.isPremium || tank.isGift) && !existing.isPremium)) {
      byNormName.set(tank.normalizedName, tank);
    }

    const normShort = normalizeTankName(tank.shortName);
    if (normShort.length >= 4 && !byNormShort.has(normShort)) {
      byNormShort.set(normShort, tank);
    }

    if ((tank.isPremium || tank.isGift) && tank.normalizedName.length >= 3) {
      premiumPatterns.push({
        tank,
        pattern: new RegExp(
          `(?:^|[^a-z0-9])${escapeRegExp(tank.normalizedName)}(?:$|[^a-z0-9])`
        ),
      });
    }
  }

  const index: TankMatcherIndex = { byNormName, byNormShort, premiumPatterns };
  matcherIndexCache.set(masterTanks, index);
  return index;
}

/**
 * Cross-match parsed article tokens against the master tank list from Wargaming API.
 * Only premium/gift tanks (or tanks explicitly featured in headings/og:description) are returned.
 */
export function matchCandidateTanks(
  article: ParsedOfferArticle,
  masterTanks: MasterTankCandidate[]
): CandidateTankMatch[] {
  const { byNormName, byNormShort, premiumPatterns } =
    getTankMatcherIndex(masterTanks);

  const matched = new Map<number, CandidateTankMatch>();

  const recordMatch = (
    tank: MasterTankCandidate,
    where: CandidateTankMatch["matchedIn"][number]
  ) => {
    const existing = matched.get(tank.tankId);
    if (existing) {
      if (!existing.matchedIn.includes(where)) {
        existing.matchedIn.push(where);
      }
      return;
    }
    matched.set(tank.tankId, {
      tankId: tank.tankId,
      name: tank.name,
      shortName: tank.shortName,
      tier: tank.tier,
      nation: tank.nation,
      type: tank.type,
      isPremium: tank.isPremium,
      isGift: tank.isGift,
      priceGold: tank.priceGold,
      matchedIn: [where],
    });
  };

  // 1. Exact matches from gold tank spans
  for (const spanText of article.goldTankSpans) {
    const norm = normalizeTankName(spanText);
    const tank = byNormName.get(norm) ?? byNormShort.get(norm);
    if (tank && (tank.isPremium || tank.isGift)) {
      recordMatch(tank, "gold_span");
    }
  }

  // 2. Exact matches from all tank spans (only premium/gift)
  for (const spanText of article.allTankSpans) {
    const norm = normalizeTankName(spanText);
    const tank = byNormName.get(norm);
    if (tank && (tank.isPremium || tank.isGift)) {
      recordMatch(tank, "body_span");
    }
  }

  // 3. Headings match (e.g. "Bofors Tornvagn", "ISU-152K, Tier VIII Soviet Tank Destroyer")
  const normHeadings = article.sectionHeadings.map(normalizeTankName);
  const normOg = normalizeTankName(`${article.title} ${article.ogDescription}`);

  for (const { tank, pattern } of premiumPatterns) {
    if (pattern.test(normOg)) {
      recordMatch(tank, "og_description");
    }
    if (normHeadings.some((h) => pattern.test(h))) {
      recordMatch(tank, "heading");
    }
  }

  // Sort by strength of signal (og_description + heading first)
  return Array.from(matched.values()).sort(
    (a, b) => scoreMatch(b) - scoreMatch(a)
  );
}

function scoreMatch(m: CandidateTankMatch): number {
  let score = 0;
  if (m.matchedIn.includes("og_description")) score += 4;
  if (m.matchedIn.includes("heading")) score += 3;
  if (m.matchedIn.includes("gold_span")) score += 2;
  if (m.matchedIn.includes("body_span")) score += 1;
  return score;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
