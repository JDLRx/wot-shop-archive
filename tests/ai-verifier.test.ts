import { afterEach, expect, it, vi } from "vitest";
import { verifyOffersWithAi } from "@/lib/ai-verifier";

const generateContent = vi.hoisted(() => vi.fn());
vi.mock("@google/genai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@google/genai")>()),
  GoogleGenAI: class {
    models = { generateContent };
  },
}));

afterEach(() => vi.unstubAllEnvs());

it.each([[17850, 8800], [8800, 17850]])(
  "keeps the cheapest Caliban offer when tabs list %i then %i Gold",
  async (first, second) => {
    vi.stubEnv("GEMINI_API_KEY", "mock");
    generateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        isTankSale: true,
        summary: "Caliban",
        offers: [first, second].map((priceAmount) => ({
          tankId: 1, channel: "ingame_gold", currency: "GOLD", priceAmount,
          priceLabel: priceAmount === 8800 ? null : "17,850 Gold",
        })),
      }),
    });

    const result = await verifyOffersWithAi(
      {
        title: "Caliban", url: "https://worldoftanks.eu/", ogDescription: "",
        goldTankSpans: [], allTankSpans: [], sectionHeadings: [],
        publishedAt: null, startsAt: null, endsAt: null, channelHint: "ingame_gold",
        cleanBodyText: "Ready to Celebrate 17,850 Gold. Arrived to Celebrate 8,800 Gold.",
      },
      [{
        tankId: 1, name: "Caliban", shortName: "Caliban", tier: 8, nation: "uk",
        type: "heavyTank", isPremium: true, isGift: false, priceGold: null, matchedIn: ["heading"],
      }]
    );

    expect(result.extractor).toBe("gemini");
    expect(result.offers).toMatchObject([{ priceAmount: 8800, currency: "GOLD", priceLabel: null }]);
    const request = generateContent.mock.lastCall![0];
    expect(request.contents).toContain("lowest actual standalone purchase price");
    const fields = request.config.responseSchema.properties.offers.items.properties;
    expect(fields.priceAmount.description).toMatch(/crossed-out prices and compensation/);
  }
);
