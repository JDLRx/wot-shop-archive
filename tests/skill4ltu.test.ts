import { describe, expect, it } from "vitest";
import {
  buildSkill4ltuTankUrls, extractOfficialWotEuUrl, hasOverlappingSale, parseSkill4ltuSalesHtml,
} from "@/lib/skill4ltu";

const article = "https://worldoftanks.eu/en/news/specials/skoda-t-56/";
const section = (...rows: string[]) => `<div class="sales-section">${rows.join("")}</div>`;

function row(title: string, type = "Others", region = "EU", date = "Apr 24, 2025", href = "") {
  return `<div class="border-b"><div class="flex flex-col space-y-1">
    <div class="text-xs text-orange-500">${date}</div>
    ${href ? `<a href="${href}">${title}</a>` : `<span>${title}</span>`}
    <div class="text-xs text-orange-400"><div>${type}</div><div>${region}</div></div>
  </div></div>`;
}

describe("parseSkill4ltuSalesHtml", () => {
  it("extracts Škoda T 56 sales in page order at UTC noon", () => {
    const records = parseSkill4ltuSalesHtml(section(
      row("  Škoda   T 56  ", "Premium Shop", "EU/NA/ASIA", "Dec 4, 2026", article),
      row("Emerald Chests", "Lootbox", "EU/NA/ASIA"),
      row("Gold offer", "Ingame Shop", "EU_NA", "2025-04-24")
    ));
    expect(records[0]).toEqual({
      title: "Škoda T 56", rawDate: "Dec 4, 2026", startsAt: new Date("2026-12-04T12:00:00Z"),
      href: article, rawType: "Premium Shop", rawRegion: "EU/NA/ASIA",
      regions: ["EU", "NA", "ASIA"], isEuSale: true, mappedChannel: "premium_shop",
    });
    expect(records[1]).toMatchObject({ mappedChannel: "loot_boxes", isEuSale: true });
    expect(records[2]).toMatchObject({
      mappedChannel: "ingame_gold", regions: ["EU", "NA"], isEuSale: true,
      startsAt: new Date("2025-04-24T12:00:00Z"),
    });
  });

  it("recognizes Assembly Shop as an EU event", () => {
    const href = "https://worldoftanks.eu/en/news/general-news/assembly-shop-7-2025/";
    const html = section(row("Assembly Shop 7", "Others", "EU/NA/ASIA", "Apr 24, 2025", href));
    expect(parseSkill4ltuSalesHtml(html)[0]).toMatchObject({
      mappedChannel: "event", isEuSale: true, href, startsAt: new Date("2025-04-24T12:00:00Z"),
    });
  });

  it.each([
    ["Daily Offers", "Others", "event"],
    ["Auction", "Others", "auction"],
    ["Black Market", "In-game Shop", "auction"],
    ["Trade-In", "Premium Shop", "trade_in"],
    ["Battle Pass", "Gold", "battle_pass"],
    ["Battle Pass Cargo", "Others", "loot_boxes"],
    ["Vault", "Loot Box", "loot_boxes"],
    ["Footlockers", "Others", "loot_boxes"],
  ])("maps plain title %s with channel precedence", (title, type, mappedChannel) => {
    expect(parseSkill4ltuSalesHtml(section(row(title, type, "all")))[0])
      .toMatchObject({ title, mappedChannel, href: null, isEuSale: true });
  });

  it("uses link keywords and sanitizes unsafe links", () => {
    const records = parseSkill4ltuSalesHtml(section(
      row("Offers", "Others", "EU", "Apr 24, 2025", article + "battle-pass/"),
      row("Offers", "Others", "EU", "Apr 24, 2025", "javascript:alert(1)")
    ));
    expect(records[0].mappedChannel).toBe("battle_pass");
    expect(records[1].href).toBeNull();
  });

  it("retains AHT-7 ASIA sales and requires a complete EU token", () => {
    const records = parseSkill4ltuSalesHtml(section(
      row("Vault of Whispers", "Lootbox", "ASIA"), row("Other", "Others", "NEU")
    ));
    expect(records.map((r) => r.isEuSale)).toEqual([false, false]);
    expect(records[0].regions).toEqual(["ASIA"]);
  });

  it("handles absent metadata and div titles", () => {
    const html = section(...["", "<div>Premium Shop</div>"].map((meta) =>
      `<div><div><div>Feb 29, 2024</div><div>Daily Offers</div><div>${meta}</div></div></div>`
    ));
    const records = parseSkill4ltuSalesHtml(html);
    expect(records.map((r) => r.rawType)).toEqual(["", "Premium Shop"]);
    for (const record of records) {
      expect(record).toMatchObject({ title: "Daily Offers", regions: [], rawRegion: "", isEuSale: false });
    }
  });

  it("ignores missing sections, invalid dates and rollovers", () => {
    expect(parseSkill4ltuSalesHtml(row("Unreleased"))).toEqual([]);
    const invalid = ["Feb 29, 2025", "2025-04-31", "2014-12-31", "Jan 1, 2041", "unknown"];
    expect(parseSkill4ltuSalesHtml(section(...invalid.map((date) =>
      row("Invalid", "Others", "EU", date)
    )))).toEqual([]);
  });
});

describe("extractOfficialWotEuUrl", () => {
  it.each([article, article.replace("https:", "http:"), article.replace("//", "//www.")])(
    "normalizes %s", (url) => {
      expect(extractOfficialWotEuUrl(url + "?x=1#fragment"))
        .toEqual({ directEuUrl: article + "?x=1", candidateEuFromComUrl: null });
    }
  );
  it("only proposes an EU equivalent for US news", () => {
    expect(extractOfficialWotEuUrl(article.replace(".eu", ".com") + "?region=na"))
      .toEqual({ directEuUrl: null, candidateEuFromComUrl: article });
  });
  it.each([null, "javascript:alert(1)", "https://imgur.com/x", "https://worldoftanks.asia/",
    "https://skill4ltu.eu/", "https://worldoftanks.com/en/shop/", "https://worldoftanks.eu.example.org/",
    "https://worldoftanks.eu@evil.example/"])("rejects %s", (href) => {
    expect(extractOfficialWotEuUrl(href)).toEqual({ directEuUrl: null, candidateEuFromComUrl: null });
  });
});

describe("hasOverlappingSale", () => {
  const date = new Date("2025-04-24T12:00:00Z");
  it.each([-1, 1])("includes the exact seven-day boundary in direction %i", (sign) => {
    const boundary = date.getTime() + sign * 7 * 86400000;
    expect(hasOverlappingSale(["invalid", new Date(boundary).toISOString()], date)).toBe(true);
    expect(hasOverlappingSale([new Date(boundary + sign)], date)).toBe(false);
    expect(hasOverlappingSale([new Date(boundary)], date, 6)).toBe(false);
  });
});

describe("buildSkill4ltuTankUrls", () => {
  it("prioritizes the base slug and deduplicates catalog slugs", () => {
    const tank = { tankId: 123, name: "Škoda T 56" };
    const primary = "https://skill4ltu.eu/123/skoda-t-56";
    expect(buildSkill4ltuTankUrls(tank, "skoda-t-56")).toEqual([primary]);
    expect(buildSkill4ltuTankUrls(tank, "skoda-t-56-czech")).toEqual([primary, primary + "-czech"]);
    expect(buildSkill4ltuTankUrls({ ...tank, name: "..." })).toEqual(["https://skill4ltu.eu/123/tank-123"]);
  });
});
