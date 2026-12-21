import { describe, expect, it } from "vitest";
import { heuristicVerifyOffers } from "@/lib/ai-verifier";
import {
  getNextRetryStatus,
  getRetryAttemptNumber,
  getRetryBackoffMs,
  isRetryDue,
  MAX_ARTICLE_FETCH_ATTEMPTS,
} from "@/lib/check-offers-runner";
import {
  getSaleWindowState,
  selectDisplaySale,
} from "@/lib/normalize";
import { sanitizeNotificationError } from "@/lib/notifications";
import {
  matchCandidateTanks,
  parseOfferArticleHtml,
} from "@/lib/rss-parser";
import type { Tank } from "@/db/schema";

const LOWE_TANK: Tank = {
  tankId: 1,
  name: "Lowe",
  shortName: "Lowe",
  normalizedName: "lowe",
  tier: 8,
  nation: "germany",
  type: "heavyTank",
  isPremium: true,
  isGift: false,
  priceGold: 11200,
  bigIcon: null,
  contourIcon: null,
  watchersCount: 0,
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

describe("High #3: cosmetic and rental fallback exclusions", () => {
  it("rejects the synthetic 3D-style-only Lowe fixture", () => {
    const html = `
      <article>
        <h1>New 3D Style for the Premium Tank Lowe</h1>
        <p>Buy the style only. Vehicle not included.</p>
      </article>
    `;
    const parsed = parseOfferArticleHtml(
      html,
      "https://worldoftanks.eu/en/news/specials/test/"
    );
    const candidates = matchCandidateTanks(parsed, [LOWE_TANK]);
    const result = heuristicVerifyOffers(parsed, candidates);

    expect(result.isTankSale).toBe(false);
    expect(result.offers).toHaveLength(0);
  });

  it("still accepts a bundle that explicitly includes both vehicle and 3D style", () => {
    const html = `
      <article>
        <h1>Lowe + New 3D Style Bundle</h1>
        <p>This bundle includes the vehicle Lowe plus its exclusive 3D style, available for gold.</p>
      </article>
    `;
    const parsed = parseOfferArticleHtml(
      html,
      "https://worldoftanks.eu/en/news/specials/lowe-bundle/"
    );
    const candidates = matchCandidateTanks(parsed, [LOWE_TANK]);
    const result = heuristicVerifyOffers(parsed, candidates);

    expect(result.isTankSale).toBe(true);
    expect(result.offers.map((o) => o.tankId)).toEqual([1]);
  });

  it("rejects rental-only articles", () => {
    const html = `
      <article>
        <h1>Weekend Rental: Try the Lowe</h1>
        <p>Rental only for 7 days.</p>
      </article>
    `;
    const parsed = parseOfferArticleHtml(
      html,
      "https://worldoftanks.eu/en/news/specials/lowe-rental/"
    );
    const candidates = matchCandidateTanks(parsed, [LOWE_TANK]);
    const result = heuristicVerifyOffers(parsed, candidates);

    expect(result.isTankSale).toBe(false);
    expect(result.offers).toHaveLength(0);
  });
});

describe("High #4: sale window states and active offer selection", () => {
  const now = new Date("2026-12-21T12:00:00Z");

  it("classifies upcoming, active, expired, and unknown-end offers consistently", () => {
    expect(
      getSaleWindowState(
        { startsAt: "2026-12-25T09:00:00Z", endsAt: "2026-12-31T09:00:00Z" },
        now
      )
    ).toBe("upcoming");

    expect(
      getSaleWindowState(
        { startsAt: "2026-12-20T09:00:00Z", endsAt: "2026-12-28T09:00:00Z" },
        now
      )
    ).toBe("active");

    expect(
      getSaleWindowState(
        { startsAt: "2026-12-01T09:00:00Z", endsAt: "2026-12-08T09:00:00Z" },
        now
      )
    ).toBe("expired");

    // Unknown end date uses 7-day grace window
    expect(
      getSaleWindowState({ startsAt: "2026-12-16T09:00:00Z", endsAt: null }, now)
    ).toBe("active");
    expect(
      getSaleWindowState({ startsAt: "2026-12-10T09:00:00Z", endsAt: null }, now)
    ).toBe("expired");
  });

  it("prefers the currently active offer over a future announcement", () => {
    const futureOffer = {
      id: 20,
      startsAt: "2026-12-26T09:00:00Z",
      endsAt: "2027-01-02T09:00:00Z",
      label: "future",
    };
    const activeOffer = {
      id: 19,
      startsAt: "2026-12-20T09:00:00Z",
      endsAt: "2026-12-25T09:00:00Z",
      label: "active",
    };
    const oldOffer = {
      id: 18,
      startsAt: "2026-10-01T09:00:00Z",
      endsAt: "2026-10-08T09:00:00Z",
      label: "old",
    };

    const chosen = selectDisplaySale([futureOffer, oldOffer, activeOffer], now);
    expect(chosen?.label).toBe("active");
  });

  it("prefers the most recent ended offer over a future offer when none is active", () => {
    const futureOffer = {
      id: 20,
      startsAt: "2026-12-26T09:00:00Z",
      endsAt: "2027-01-02T09:00:00Z",
      label: "future",
    };
    const endedOffer = {
      id: 18,
      startsAt: "2026-12-01T09:00:00Z",
      endsAt: "2026-12-08T09:00:00Z",
      label: "ended",
    };

    const chosen = selectDisplaySale([futureOffer, endedOffer], now);
    expect(chosen?.label).toBe("ended");
  });
});

describe("High #1: bounded article fetch retry scheduling", () => {
  it("tracks retry attempts, exponential backoff, and exhaustion cleanly", () => {
    expect(getRetryAttemptNumber("retry_1")).toBe(1);
    expect(getRetryAttemptNumber("retry_3")).toBe(3);
    expect(getRetryAttemptNumber("error_exhausted")).toBe(0);
    expect(getRetryAttemptNumber("sale_detected")).toBe(0);

    expect(getRetryBackoffMs(1)).toBe(60 * 60 * 1000);
    expect(getRetryBackoffMs(2)).toBe(2 * 60 * 60 * 1000);
    expect(getRetryBackoffMs(3)).toBe(4 * 60 * 60 * 1000);

    expect(getNextRetryStatus(0)).toBe("retry_1");
    expect(getNextRetryStatus(1)).toBe("retry_2");
    expect(getNextRetryStatus(2)).toBe("retry_3");
    expect(getNextRetryStatus(MAX_ARTICLE_FETCH_ATTEMPTS - 1)).toBe(
      "error_exhausted"
    );
  });

  it("marks retries due only after backoff elapses", () => {
    const failedAt = new Date("2026-12-21T10:00:00Z");
    expect(
      isRetryDue("retry_1", failedAt, new Date("2026-12-21T10:30:00Z"))
    ).toBe(false);
    expect(
      isRetryDue("retry_1", failedAt, new Date("2026-12-21T11:00:00Z"))
    ).toBe(true);
    expect(
      isRetryDue("error_exhausted", failedAt, new Date("2026-12-22T10:00:00Z"))
    ).toBe(false);
  });
});

describe("Medium #1: notification error PII redaction", () => {
  it("strips email addresses and hex tokens from provider error messages", () => {
    const sanitized = sanitizeNotificationError(
      new Error(
        "550 Mailbox unavailable for commander.jane@example.com token=abcdef0123456789abcdef0123456789"
      )
    );
    expect(sanitized).not.toContain("commander.jane@example.com");
    expect(sanitized).not.toContain("abcdef0123456789abcdef0123456789");
    expect(sanitized).toContain("[redacted-email]");
    expect(sanitized).toContain("[redacted-token]");
  });
});
