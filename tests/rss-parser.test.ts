import { describe, expect, it } from "vitest";
import { heuristicVerifyOffers } from "@/lib/ai-verifier";
import { normalizeTankName, resolveSaleChannel } from "@/lib/normalize";
import {
  isCandidateOfferArticle,
  matchCandidateTanks,
  parseOfferArticleHtml,
  parseRssXml,
} from "@/lib/rss-parser";

const SAMPLE_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>World of Tanks News</title>
    <item>
      <title>Micropatch Release on December 17</title>
      <link>https://worldoftanks.eu/en/news/general-news/micropatch-dec-17/</link>
      <pubDate>Wed, 16 Dec 2026 15:00:00 GMT</pubDate>
      <description>Small bug fixes.</description>
    </item>
    <item>
      <title>A Flurry of Offers: Four Festive Premiums for Week 3</title>
      <link>https://worldoftanks.eu/en/news/specials/december-offers-2026-week-3/</link>
      <pubDate>Mon, 14 Dec 2026 09:00:00 GMT</pubDate>
      <description>Treat your Garage to four Tier VIII premiums.</description>
    </item>
    <item>
      <title>Holiday Shopping Spree: Tank Models and Apparel</title>
      <link>https://worldoftanks.eu/en/news/specials/holiday-merch/</link>
      <pubDate>Sun, 13 Dec 2026 13:00:00 GMT</pubDate>
      <description>Physical t-shirts and merch.</description>
    </item>
  </channel>
</rss>`;

const SAMPLE_ARTICLE_HTML = `<!doctype html>
<html>
<head>
  <meta property="og:title" content="A Flurry of Offers: Four Festive Premiums for Week 3" />
  <meta property="og:description" content="Treat your Garage to the Bofors Tornvagn, ISU-152K, GSOR 1010 FB, or ELC EVEN 90! Explore offers for gold, with bundles full of festive extras." />
</head>
<body>
  <main>
    <span data-timestamp="1797238800">Start</span>
    <span data-timestamp="1797843600">End</span>
    <p>Spend your gold on the well-armored
      <span class="content-tank_name content-tank_name__gold">Bofors Tornvagn</span>,
      <span class="content-tank_name content-tank_name__gold">ISU-152K</span>,
      <span class="content-tank_name content-tank_name__gold">GSOR 1010 FB</span>, or
      <span class="content-tank_name content-tank_name__gold">ELC EVEN 90</span>.
    </p>
    <h2 class="basic-screen_title">Bofors Tornvagn</h2>
    <h2 class="basic-screen_title">ISU-152K</h2>
    <h2 class="basic-screen_title">GSOR 1010 FB</h2>
    <h2 class="basic-screen_title">ELC EVEN 90</h2>
    <p>Compare armor against <span class="content-tank_name">Maus</span> and <span class="content-tank_name content-tank_name__gold">Škoda T 56</span>.</p>
  </main>
</body>
</html>`;

const MASTER_TANKS = [
  {
    tankId: 58497,
    name: "Bofors Tornvagn",
    shortName: "Tornvagn",
    normalizedName: normalizeTankName("Bofors Tornvagn"),
    tier: 8,
    nation: "sweden",
    type: "heavyTank",
    isPremium: true,
    isGift: false,
    priceGold: 10300,
  },
  {
    tankId: 59137,
    name: "ISU-152K",
    shortName: "ISU-152K",
    normalizedName: normalizeTankName("ISU-152K"),
    tier: 8,
    nation: "ussr",
    type: "AT-SPG",
    isPremium: true,
    isGift: false,
    priceGold: 8650,
  },
  {
    tankId: 52817,
    name: "GSOR 1010 FB",
    shortName: "GSOR 1010",
    normalizedName: normalizeTankName("GSOR 1010 FB"),
    tier: 8,
    nation: "uk",
    type: "mediumTank",
    isPremium: true,
    isGift: false,
    priceGold: 8600,
  },
  {
    tankId: 57665,
    name: "ELC EVEN 90",
    shortName: "ELC EVEN 90",
    normalizedName: normalizeTankName("ELC EVEN 90"),
    tier: 8,
    nation: "france",
    type: "lightTank",
    isPremium: true,
    isGift: false,
    priceGold: 5800,
  },
  {
    tankId: 6929,
    name: "Maus",
    shortName: "Maus",
    normalizedName: normalizeTankName("Maus"),
    tier: 10,
    nation: "germany",
    type: "heavyTank",
    isPremium: false,
    isGift: false,
    priceGold: null,
  },
  {
    tankId: 53041,
    name: "Škoda T 56",
    shortName: "Škoda T 56",
    normalizedName: normalizeTankName("Škoda T 56"),
    tier: 8,
    nation: "czech",
    type: "heavyTank",
    isPremium: true,
    isGift: false,
    priceGold: 10400,
  },
];

describe("WoT EU RSS & Offer Parser", () => {
  it("parses RSS items and filters out non-sale articles", () => {
    const items = parseRssXml(SAMPLE_RSS);
    expect(items).toHaveLength(3);

    const candidates = items.filter(isCandidateOfferArticle);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.title).toContain("Four Festive Premiums");
  });

  it("extracts timestamps, channel hint, and featured tanks from article HTML", () => {
    const parsed = parseOfferArticleHtml(
      SAMPLE_ARTICLE_HTML,
      "https://worldoftanks.eu/en/news/specials/december-offers-2026-week-3/"
    );

    expect(parsed.startsAt?.toISOString()).toBe("2026-12-14T09:00:00.000Z");
    expect(parsed.endsAt?.toISOString()).toBe("2026-12-21T09:00:00.000Z");
    expect(parsed.channelHint).toBe("ingame_gold");

    const matches = matchCandidateTanks(parsed, MASTER_TANKS);
    const matchedNames = matches.map((m) => m.name);

    // Non-premium tech tree tank (Maus) is ignored
    expect(matchedNames).not.toContain("Maus");
    // Diacritic tank name still matches candidate pool
    expect(matchedNames).toContain("Škoda T 56");

    // Deterministic heuristic keeps only the 4 featured tanks (not incidental Škoda mention)
    const verified = heuristicVerifyOffers(parsed, matches);
    expect(verified.isTankSale).toBe(true);
    expect(verified.offers.map((o) => o.tankId).sort()).toEqual(
      [52817, 57665, 58497, 59137].sort()
    );
  });

  it("rejects style-only articles in heuristic mode", () => {
    const styleHtml = `<html><head>
      <meta property="og:title" content="New 3D Style for Škoda T 56" />
      <meta property="og:description" content="Grab the new 3D Style in the store." />
    </head><body><main>
      <h2>Škoda T 56</h2>
      <span class="content-tank_name content-tank_name__gold">Škoda T 56</span>
    </main></body></html>`;

    const parsed = parseOfferArticleHtml(
      styleHtml,
      "https://worldoftanks.eu/en/news/specials/3d-style-skoda/"
    );
    const matches = matchCandidateTanks(parsed, MASTER_TANKS);
    const verified = heuristicVerifyOffers(parsed, matches);

    expect(verified.isTankSale).toBe(false);
    expect(verified.offers).toHaveLength(0);
  });

  it("extracts rich-article Holiday Ops Large Box tanks and classifies them as loot_boxes", () => {
    const richBoxHtml = `<html><head>
      <meta property="og:title" content="Large Boxes: Everything You Love and More" />
      <meta property="og:description" content="Holiday Ops 2027 Large Boxes with Premium vehicles." />
    </head><body><main>
      <div class="default-tooltip-src">
        <div class="default-tooltip_title"><div class="badge">\u200B</div>\u00A0XM94 Shadow</div>
        <div class="default-tooltip_text">Tier\u00A0VIII Premium American medium tank with a\u00A0Garage slot.</div>
      </div>
    </main></body></html>`;

    const parsed = parseOfferArticleHtml(
      richBoxHtml,
      "https://worldoftanks.eu/en/news/general-news/holiday-ops-2027-large-boxes/"
    );
    expect(parsed.channelHint).toBe("loot_boxes");
    expect(parsed.goldTankSpans).toContain("XM94 Shadow");

    const matches = matchCandidateTanks(parsed, [
      ...MASTER_TANKS,
      {
        tankId: 70689,
        name: "XM94 Shadow",
        shortName: "Shadow",
        normalizedName: normalizeTankName("XM94 Shadow"),
        tier: 8,
        nation: "usa",
        type: "mediumTank",
        isPremium: true,
        isGift: false,
        priceGold: null,
      },
    ]);
    expect(matches.map((m) => m.name)).toContain("XM94 Shadow");
    expect(
      resolveSaleChannel(
        "premium_shop",
        "https://worldoftanks.eu/en/news/specials/holiday-ops-large-boxes-december-2024/",
        "Holiday Ops 2025: Large Boxes—Treat Yourself!"
      )
    ).toBe("loot_boxes");
  });
});
