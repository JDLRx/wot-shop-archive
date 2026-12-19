import * as cheerio from "cheerio";
import { resolveSaleChannel, sanitizeHttpUrl, slugifyTankName } from "@/lib/normalize";

export type SaleChannel =
  | "premium_shop" | "ingame_gold" | "auction" | "trade_in"
  | "battle_pass" | "loot_boxes" | "event" | "other";

export interface Skill4ltuSaleRecord {
  rawDate: string;
  startsAt: Date;
  title: string;
  href: string | null;
  rawType: string;
  rawRegion: string;
  regions: string[];
  isEuSale: boolean;
  mappedChannel: SaleChannel;
}

export function buildSkill4ltuTankUrls(
  tank: { tankId: number; name: string },
  catalogSlug?: string
): string[] {
  const base = `https://skill4ltu.eu/${tank.tankId}/`;
  const slug = slugifyTankName(tank.name) || `tank-${tank.tankId}`;
  return catalogSlug && catalogSlug !== slug ? [base + slug, base + catalogSlug] : [base + slug];
}

const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

function parseDate(raw: string): Date | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const named = /^([a-z]{3}) (\d{1,2}), (\d{4})$/i.exec(raw);
  if (!iso && !named) return null;
  const year = Number(iso?.[1] ?? named?.[3]);
  const month = iso ? Number(iso[2]) - 1 : months.indexOf(named![1].toLowerCase());
  const day = Number(iso?.[3] ?? named?.[2]);
  if (year < 2015 || year > 2040 || month < 0 || month > 11) return null;
  const date = new Date(Date.UTC(year, month, day, 12));
  return date.getUTCDate() === day ? date : null;
}

function mapChannel(rawType: string, title: string, href: string | null): SaleChannel {
  const text = `${title} ${href ?? ""}`;
  if (
    /loot\s*box/i.test(rawType) ||
    resolveSaleChannel("other", href, title) === "loot_boxes" ||
    /\b(chests?|crates?|loot\s*box(?:es)?|large box(?:es)?|boxes|footlocker|raumfalte|cargo)\b/i.test(text)
  ) return "loot_boxes";
  if (/\bbattle[- ]?pass\b/i.test(text)) return "battle_pass";
  if (/\btrade[- ]?in\b/i.test(text)) return "trade_in";
  if (/\b(auction|black[- ]?market)\b/i.test(text)) return "auction";
  if (/in[- ]?game\s*shop|gold/i.test(rawType)) return "ingame_gold";
  if (/premium\s*shop/i.test(rawType)) return "premium_shop";
  return "event";
}

export function parseSkill4ltuSalesHtml(html: string): Skill4ltuSaleRecord[] {
  const $ = cheerio.load(html);
  const records: Skill4ltuSaleRecord[] = [];
  const clean = (text: string) => text.trim().replace(/\s+/g, " ");
  $(".sales-section > div").each((_, item) => {
    const fields = $(item).children("div").first().children();
    const rawDate = clean(fields.eq(0).text());
    const startsAt = parseDate(rawDate);
    if (!startsAt) return;

    const anchor = $(item).find("a").first();
    const title = clean((anchor.length ? anchor : fields.eq(1)).text());
    const href = sanitizeHttpUrl(anchor.attr("href"));
    const metadata = fields.eq(2).children("div");
    const rawType = clean(metadata.eq(0).text());
    const rawRegion = clean(metadata.eq(1).text());
    const regions = rawRegion.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
    records.push({
      rawDate, startsAt, title, href, rawType, rawRegion, regions,
      isEuSale: regions.includes("EU") || regions.includes("ALL"),
      mappedChannel: mapChannel(rawType, title, href),
    });
  });
  return records;
}

export function extractOfficialWotEuUrl(href: string | null): {
  directEuUrl: string | null;
  candidateEuFromComUrl: string | null;
} {
  const none = { directEuUrl: null, candidateEuFromComUrl: null };
  const safe = sanitizeHttpUrl(href);
  if (!safe) return none;
  const { hostname, pathname, search } = new URL(safe);
  const euPath = `https://worldoftanks.eu${pathname}`;
  if (hostname === "worldoftanks.eu" || hostname === "www.worldoftanks.eu") {
    return { ...none, directEuUrl: euPath + search };
  }
  if ((hostname === "worldoftanks.com" || hostname === "www.worldoftanks.com") &&
      pathname.startsWith("/en/news/")) {
    return { ...none, candidateEuFromComUrl: euPath };
  }
  return none;
}

export function hasOverlappingSale(
  existingDates: (Date | string)[], candidate: Date, windowDays = 7
): boolean {
  return existingDates.some((date) =>
    Math.abs(new Date(date).getTime() - candidate.getTime()) <= windowDays * 86_400_000
  );
}
