import { GoogleGenAI, Type } from "@google/genai";
import { z } from "zod";
import type {
  CandidateTankMatch,
  ParsedOfferArticle,
} from "@/lib/rss-parser";

const OfferChannelSchema = z.enum([
  "premium_shop",
  "ingame_gold",
  "auction",
  "trade_in",
  "battle_pass",
  "loot_boxes",
  "event",
  "other",
]);

const ConfirmedOfferSchema = z.object({
  tankId: z.number().int().positive(),
  channel: OfferChannelSchema,
  priceAmount: z.number().positive().nullable().optional(),
  currency: z.enum(["EUR", "GOLD", "BONDS"]).nullable().optional(),
  priceLabel: z
    .string()
    .nullable()
    .optional()
    .transform((s) => {
      if (!s) return null;
      const trimmed = s.trim();
      // Only allow short, actual currency price labels (e.g. "€39.99", "10,300 Gold", "8,000 Bonds")
      if (
        trimmed.length > 26 ||
        !/\d/.test(trimmed) ||
        !/(€|\bEUR\b|\bGold\b|\bBonds\b)/i.test(trimmed)
      ) {
        return null;
      }
      return trimmed;
    }),
  notes: z
    .string()
    .nullable()
    .optional()
    .transform((s) => (s ? s.trim().slice(0, 240) : s)),
});

const AiResponseSchema = z.object({
  isTankSale: z.boolean(),
  summary: z.string().transform((s) => s.trim().slice(0, 300)),
  offers: z.array(ConfirmedOfferSchema),
});

export type ConfirmedOffer = z.infer<typeof ConfirmedOfferSchema>;

export interface VerificationResult {
  isTankSale: boolean;
  summary: string;
  offers: ConfirmedOffer[];
  extractor: "gemini" | "heuristic";
  degraded?: boolean;
}

let cachedAiClient: GoogleGenAI | null = null;
let cachedAiKey: string | null = null;

function getAiClient(apiKey: string): GoogleGenAI {
  if (cachedAiClient && cachedAiKey === apiKey) {
    return cachedAiClient;
  }
  cachedAiClient = new GoogleGenAI({ apiKey });
  cachedAiKey = apiKey;
  return cachedAiClient;
}

function isTransientGeminiError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /\b(503|UNAVAILABLE|overloaded|temporarily unavailable|ECONNRESET|ETIMEDOUT)\b/i.test(
    message
  );
}

/**
 * Option 2: Use Gemini with strict JSON structured output to confirm which
 * candidate tanks are ACTUALLY being sold (filtering out 2D/3D styles,
 * rentals, boosters, missions, and incidental comparison mentions).
 * Falls back cleanly to deterministic heuristics if GEMINI_API_KEY is absent
 * or the API call fails.
 */
export async function verifyOffersWithAi(
  article: ParsedOfferArticle,
  candidates: CandidateTankMatch[]
): Promise<VerificationResult> {
  if (candidates.length === 0) {
    return {
      isTankSale: false,
      summary: "No candidate premium/special tanks found in article.",
      offers: [],
      extractor: "heuristic",
    };
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return heuristicVerifyOffers(article, candidates);
  }

  try {
    const ai = getAiClient(apiKey);
    const model = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";

    const candidateSummary = candidates.slice(0, 40).map((c) => ({
      tankId: c.tankId,
      name: c.name,
      tier: c.tier,
      nation: c.nation,
      isPremium: c.isPremium,
      basePriceGold: c.priceGold,
      matchedIn: c.matchedIn,
    }));

    const prompt = [
      "You are a strict World of Tanks EU tank-sale extractor.",
      "Analyze the official WoT EU news article below and determine which tanks from the CANDIDATE LIST are ACTUALLY being sold or offered for purchase right now (Premium Shop, In-Game Gold, Auction, Trade-In, or Assembly/Special Event).",
      "",
      "CRITICAL RULES:",
      "1. ONLY include tanks that the player can actually BUY/OBTAIN as a vehicle in this offer (including Battle Pass Special Chapter vehicles buyable via Improved Pass/stages, and Premium/Special vehicles that drop from purchasable Loot Boxes / Large Boxes / Crates / Chests).",
      "2. EXCLUDE tanks that are only mentioned for a 2D/3D style (e.g. Wonder Boxes containing only styles/commanders), camo, decal, rental, Twitch drop, balance patch, comparison, non-tank bundle (boosters, credits, gold-only packs, merch), OR permanent seasonal Battle Pass Token Store reward tanks (like Char Futur 4, AE Phase I, Cobra, Kunze Panzer) unless directly sold for EUR/Gold.",
      "3. ONLY use tankId values that appear verbatim in the CANDIDATE LIST.",
      "4. For EACH vehicle, compare ALL tabs and bundles before returning one offer. ALWAYS select the lowest actual standalone purchase price (tank plus garage slot/crew only, often Standard or Arrived to Celebrate).",
      "Ignore deluxe bundles with styles, reserves or other extras (Ready to Celebrate, Supreme, Ultimate, Ready for Battle), even if listed first. Never use crossed-out pre-discount prices, compensation values or candidate basePriceGold.",
      "Use the final discounted priceAmount and currency from the same package. Prefer null for priceLabel or a short matching price like '8,800 Gold' (max 24 characters). Put explanations in notes. If no exact standalone price is stated, including random loot drops, set all three price fields to null.",
      "5. Choose the best channel: premium_shop, ingame_gold, auction, trade_in, battle_pass (for Battle Pass Special Chapters / Improved Pass / stage-gated vehicles), loot_boxes (ALWAYS use loot_boxes — NEVER premium_shop — for Holiday Ops Large Boxes, Emerald Boxes/Chests, Serpentine Boxes, Engineer's Crates, Raumfalte Cargo, or any random loot container drops), event, or other.",
      "",
      `ARTICLE TITLE: ${article.title}`,
      `META DESCRIPTION: ${article.ogDescription}`,
      `URL: ${article.url}`,
      `SECTION HEADINGS: ${article.sectionHeadings.slice(0, 20).join(" | ")}`,
      `CANDIDATE LIST (JSON): ${JSON.stringify(candidateSummary)}`,
      "",
      "ARTICLE TEXT:",
      article.cleanBodyText.slice(0, 7500),
    ].join("\n");

    const generateParams = {
      model,
      contents: prompt,
      config: {
        temperature: 0,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            isTankSale: { type: Type.BOOLEAN },
            summary: { type: Type.STRING },
            offers: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  tankId: { type: Type.INTEGER },
                  channel: {
                    type: Type.STRING,
                    enum: [
                      "premium_shop",
                      "ingame_gold",
                      "auction",
                      "trade_in",
                      "battle_pass",
                      "loot_boxes",
                      "event",
                      "other",
                    ],
                  },
                  priceAmount: {
                    type: Type.NUMBER,
                    nullable: true,
                    description:
                      "Lowest payable standalone tank price across all tabs after discounts. Exclude deluxe bundles, crossed-out prices and compensation. Null if unavailable.",
                  },
                  currency: {
                    type: Type.STRING,
                    enum: ["EUR", "GOLD", "BONDS"],
                    description: "Currency of the cheapest standalone price, or null if unknown.",
                    nullable: true,
                  },
                  priceLabel: {
                    type: Type.STRING,
                    nullable: true,
                    description:
                      "Prefer null when amount and currency are set. Otherwise only a matching short price such as '8,800 Gold', or null.",
                  },
                  notes: { type: Type.STRING, nullable: true },
                },
                required: ["tankId", "channel"],
              },
            },
          },
          required: ["isTankSale", "summary", "offers"],
        },
      },
    };

    // Retry once on transient Gemini 503/UNAVAILABLE spikes before falling back
    let response;
    try {
      response = await ai.models.generateContent(generateParams);
    } catch (firstErr) {
      if (!isTransientGeminiError(firstErr)) throw firstErr;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      response = await ai.models.generateContent(generateParams);
    }

    const rawText = response.text;
    if (!rawText) {
      throw new Error("Empty response from Gemini");
    }

    const parsed = AiResponseSchema.parse(JSON.parse(rawText));

    // Strictly validate every returned tankId against the known candidate set
    const validIds = new Set(candidates.map((c) => c.tankId));
    const uniqueOffers = new Map<number, ConfirmedOffer>();
    for (const offer of parsed.offers) {
      if (!validIds.has(offer.tankId)) continue;
      // Gemini may still return separate tabs. Only compare like currencies.
      const current = uniqueOffers.get(offer.tankId);
      if (
        !current ||
        (offer.currency &&
          offer.channel === current.channel &&
          offer.currency === current.currency &&
          offer.priceAmount != null &&
          current.priceAmount != null &&
          offer.priceAmount < current.priceAmount)
      ) {
        uniqueOffers.set(offer.tankId, offer);
      }
    }

    const validatedOffers = Array.from(uniqueOffers.values());
    return {
      isTankSale: parsed.isTankSale && validatedOffers.length > 0,
      summary: parsed.summary,
      offers: validatedOffers,
      extractor: "gemini",
    };
  } catch (err) {
    console.warn(
      "Gemini verification failed, falling back to deterministic heuristic:",
      err instanceof Error ? err.message : err
    );
    return { ...heuristicVerifyOffers(article, candidates), degraded: true };
  }
}

/**
 * Deterministic fallback when GEMINI_API_KEY is unset or temporarily unavailable.
 * Requires positive evidence that the vehicle itself is sold and rejects
 * style-only, rental-only, or explicitly excluded articles.
 */
export function heuristicVerifyOffers(
  article: ParsedOfferArticle,
  candidates: CandidateTankMatch[]
): VerificationResult {
  const headlineAndDesc = `${article.title} ${article.ogDescription}`.toLowerCase();
  const fullText =
    `${article.title} ${article.ogDescription} ${article.cleanBodyText}`.toLowerCase();

  // Explicit exclusions in the article body/description (e.g. "Buy the style only. Vehicle not included.")
  const explicitlyExcludesVehicle =
    /\b(vehicle(?:s)? not included|tank(?:s)? not included|does not include (?:the )?(?:vehicle|tank)|style(?:s)? only|2d style only|3d style only|rental(?:s)? only|for rent only|customization(?:s)? only)\b/i.test(
      fullText
    );

  // Positive evidence that a vehicle itself is being sold alongside styles/extras
  const hasExplicitVehicleBundleEvidence =
    /\b(includes? the (?:vehicle|tank)|vehicle \+|tank \+|bundle(?:s)? with (?:the )?(?:vehicle|tank)|add (?:the )?[\w\s.-]+ to your garage|treat your garage to|get (?:the )?[\w\s.-]+ in the premium shop|available for gold|offers? for gold)\b/i.test(
      fullText
    );

  if (explicitlyExcludesVehicle) {
    return {
      isTankSale: false,
      summary: "Heuristic skipped offer that explicitly excludes the vehicle.",
      offers: [],
      extractor: "heuristic",
    };
  }

  // Reject articles clearly focused on 2D/3D styles, boosters, gold packs, rentals, or merch
  // unless there is explicit evidence that vehicles themselves are included in the offer.
  const looksLikeCosmeticOrNonTank =
    /\b(3d style|2d style|styles? only|personal reserves|gold pack|credit pack|merch|apparel|battle pass|rental)\b/i.test(
      headlineAndDesc
    );

  if (looksLikeCosmeticOrNonTank && !hasExplicitVehicleBundleEvidence) {
    return {
      isTankSale: false,
      summary: "Heuristic skipped cosmetic or non-tank offer article.",
      offers: [],
      extractor: "heuristic",
    };
  }

  // High-confidence candidates: appeared in og:description or section heading
  const strongMatches = candidates.filter(
    (c) =>
      c.matchedIn.includes("og_description") ||
      (c.matchedIn.includes("heading") && c.matchedIn.includes("gold_span"))
  );

  const selected =
    strongMatches.length > 0
      ? strongMatches
      : candidates.filter((c) => c.matchedIn.includes("heading")).slice(0, 6);

  const offers: ConfirmedOffer[] = selected.map((c) => ({
    tankId: c.tankId,
    channel: article.channelHint,
    priceAmount:
      article.channelHint === "ingame_gold" && c.priceGold ? c.priceGold : null,
    currency:
      article.channelHint === "ingame_gold" && c.priceGold ? "GOLD" : null,
    priceLabel:
      article.channelHint === "ingame_gold" && c.priceGold
        ? `~${c.priceGold.toLocaleString("en-US")} Gold (base)`
        : null,
    notes: "Detected via deterministic parser fallback",
  }));

  return {
    isTankSale: offers.length > 0,
    summary:
      offers.length > 0
        ? `Heuristic matched ${offers.length} featured tank(s).`
        : "No high-confidence tank offers detected.",
    offers,
    extractor: "heuristic",
  };
}
