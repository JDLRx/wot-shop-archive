import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { heuristicVerifyOffers } from "@/lib/ai-verifier";
import {
  fetchArticleHtmlWithMeta,
  fetchWotEuRss,
  matchCandidateTanks,
  parseOfferArticleHtml,
} from "@/lib/rss-parser";
import { sendEmail } from "@/lib/email";
import TankOpenGraphImage from "@/app/tank/[slug]/opengraph-image";

const mocks = vi.hoisted(() => ({
  transport: vi.fn(),
  getTankBySlug: vi.fn(),
  image: vi.fn(),
}));
vi.mock("nodemailer", () => ({ default: { createTransport: mocks.transport } }));
vi.mock("@/lib/queries", () => ({ getTankBySlug: mocks.getTankBySlug }));
vi.mock("next/og", () => ({ ImageResponse: class {
  constructor(element: React.ReactElement) { mocks.image(element); }
} }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const url = "https://worldoftanks.eu/en/news/specials/lowe/";
it.each(["Vehicle not included", "Tank not included", "Style only", "Rental only"])(
  "respects %s even with a gold purchase phrase",
  (exclusion) => {
    const article = parseOfferArticleHtml(
      "<article><h1>New 3D Style for Lowe</h1><p>This style is available for gold. " +
      exclusion + ".</p></article>", url
    );
    const candidates = matchCandidateTanks(article, [{
      tankId: 1, name: "Lowe", shortName: "Lowe", normalizedName: "lowe",
      tier: 8, nation: "germany", type: "heavyTank", isPremium: true,
      isGift: false, priceGold: 11200,
    }]);
    expect(candidates).toHaveLength(1);
    expect(heuristicVerifyOffers(article, candidates)).toMatchObject({
      isTankSale: false, offers: [],
    });
  }
);

it("uses a 15 second timeout for the feed and each article", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout");
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response("<rss><channel/></rss>"))
    .mockResolvedValueOnce(new Response("<article/>"));
  vi.stubGlobal("fetch", fetchMock);
  await fetchWotEuRss();
  await fetchArticleHtmlWithMeta(url);
  for (const [i, [, options]] of fetchMock.mock.calls.entries()) {
    expect(timeout.mock.calls[i]).toEqual([15000]);
    expect(options.signal).toBe(timeout.mock.results[i].value);
  }
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

const message = { to: "player@example.org", subject: "Test", html: "", text: "" };
it("omits the recipient from the unconfigured SMTP warning", async () => {
  vi.stubEnv("SMTP_USER", "");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  await sendEmail({ ...message, subject: "Reminder for " + message.to });
  expect(warn).toHaveBeenCalledOnce();
  expect(JSON.stringify(warn.mock.calls)).not.toContain(message.to);
});

it("limits SMTP connection, greeting and socket wait times", async () => {
  vi.stubEnv("SMTP_USER", "test");
  vi.stubEnv("SMTP_PASS", "test");
  mocks.transport.mockReturnValueOnce({ sendMail: vi.fn() });
  await sendEmail(message);
  expect(mocks.transport).toHaveBeenCalledWith(expect.objectContaining({
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
  }));
});

it("shows the active price in share previews ahead of a future offer", async () => {
  vi.stubGlobal("React", React);
  const now = Date.now();
  mocks.getTankBySlug.mockResolvedValueOnce({
    tank: { name: "Lowe", tier: 8, nation: "germany", type: "heavyTank" },
    isOnSaleNow: true,
    sales: [
      { startsAt: new Date(now + 60000), channel: "premium_shop", priceLabel: "Future price" },
      { startsAt: new Date(now - 60000), channel: "premium_shop", priceLabel: "Active price" },
    ],
  });
  await TankOpenGraphImage({ params: Promise.resolve({ slug: "lowe" }) });
  const image = JSON.stringify(mocks.image.mock.calls[0][0]);
  expect(image).toContain("Active price");
  expect(image).not.toContain("Future price");
});
