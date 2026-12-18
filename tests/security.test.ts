import { afterEach, describe, expect, it } from "vitest";
import { sanitizeHttpUrl } from "@/lib/normalize";
import {
  canonicalizeEmailForRateLimit,
  getClientIp,
  isAutomatedEmailLinkScanner,
  verifyAdminSecret,
} from "@/lib/security";
import {
  createAlertSessionToken,
  createManageToken,
  verifyAlertSessionToken,
  verifyManageToken,
} from "@/lib/session";

describe("security helpers", () => {
  const origSecret = process.env.ADMIN_SECRET;

  afterEach(() => {
    if (origSecret === undefined) delete process.env.ADMIN_SECRET;
    else process.env.ADMIN_SECRET = origSecret;
  });

  it("allows only http and https URLs and rejects javascript/data schemes", () => {
    expect(sanitizeHttpUrl("https://worldoftanks.eu/en/news/specials/test/")).toBe(
      "https://worldoftanks.eu/en/news/specials/test/"
    );
    expect(sanitizeHttpUrl("http://example.com/offer")).toBe(
      "http://example.com/offer"
    );
    expect(sanitizeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeHttpUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizeHttpUrl("not-a-url")).toBeNull();
    expect(sanitizeHttpUrl("")).toBeNull();
  });

  it("verifies admin secret safely including multi-byte UTF-8 inputs", () => {
    process.env.ADMIN_SECRET = "super-secret-123";

    const okReq = new Request("http://localhost/api/admin/verify", {
      headers: { "x-admin-secret": "super-secret-123" },
    });
    expect(verifyAdminSecret(okReq)).toBe(true);

    // Same UTF-16 length (16) but different UTF-8 byte length (previously threw RangeError)
    const utf8Req = new Request("http://localhost/api/admin/verify", {
      headers: { "x-admin-secret": "süper-sëcret-123" },
    });
    expect(verifyAdminSecret(utf8Req)).toBe(false);

    const wrongReq = new Request("http://localhost/api/admin/verify", {
      headers: { "x-admin-secret": "wrong" },
    });
    expect(verifyAdminSecret(wrongReq)).toBe(false);
  });

  it("canonicalizes Gmail dot and plus-alias tricks for rate limiting", () => {
    expect(canonicalizeEmailForRateLimit("User.Name+spam1@Gmail.com")).toBe(
      "username@gmail.com"
    );
    expect(canonicalizeEmailForRateLimit("u.s.e.r+test@googlemail.com")).toBe(
      "user@gmail.com"
    );
    // Non-Gmail domains keep dots and local tags intact
    expect(canonicalizeEmailForRateLimit("First.Last+tag@example.org")).toBe(
      "first.last+tag@example.org"
    );
  });

  it("prefers Vercel's non-spoofable edge IP header over x-forwarded-for", () => {
    const req = new Request("http://localhost/api/subscribe", {
      headers: {
        "x-forwarded-for": "1.2.3.4",
        "x-real-ip": "5.6.7.8",
        "x-vercel-forwarded-for": "203.0.113.10, 10.0.0.1",
      },
    });
    expect(getClientIp(req)).toBe("203.0.113.10");

    const fallbackReq = new Request("http://localhost/api/subscribe", {
      headers: { "x-forwarded-for": "198.51.100.42, 10.0.0.1" },
    });
    expect(getClientIp(fallbackReq)).toBe("198.51.100.42");

    const emptyReq = new Request("http://localhost/api/subscribe");
    expect(getClientIp(emptyReq)).toBe("unknown");
  });

  it("signs and verifies alert session and manage magic-link tokens without cross-purpose reuse", () => {
    process.env.ADMIN_SECRET = "test-signing-secret-xyz";

    const sessionToken = createAlertSessionToken("Player@Example.com");
    expect(sessionToken).toBeTruthy();
    expect(verifyAlertSessionToken(sessionToken)).toBe("player@example.com");

    // Tampered token is rejected
    expect(verifyAlertSessionToken(`${sessionToken}x`)).toBeNull();

    // Manage & unsubscribe-all tokens cannot be swapped across actions or used as session cookies
    const manageToken = createManageToken("Player@Example.com", "manage");
    const unsubToken = createManageToken(
      "Player@Example.com",
      "unsubscribe_all"
    );
    expect(verifyManageToken(manageToken, "manage")).toBe("player@example.com");
    expect(verifyManageToken(manageToken, "unsubscribe_all")).toBeNull();
    expect(verifyManageToken(unsubToken, "unsubscribe_all")).toBe(
      "player@example.com"
    );
    expect(verifyManageToken(unsubToken, "manage")).toBeNull();
    expect(verifyAlertSessionToken(manageToken)).toBeNull();
  });

  it("identifies email link-scanner bots and prefetches while allowing normal browsers", () => {
    const chromeReq = new Request("https://wotalerts.com/api/confirm?token=abc", {
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      },
    });
    expect(isAutomatedEmailLinkScanner(chromeReq)).toBe(false);

    const prefetchReq = new Request("https://wotalerts.com/api/confirm?token=abc", {
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0",
        "sec-purpose": "prefetch",
      },
    });
    expect(isAutomatedEmailLinkScanner(prefetchReq)).toBe(true);

    const scannerReq = new Request("https://wotalerts.com/api/confirm?token=abc", {
      headers: { "user-agent": "Mail-Tester LinkChecker/1.0" },
    });
    expect(isAutomatedEmailLinkScanner(scannerReq)).toBe(true);

    const noUaReq = new Request("https://wotalerts.com/api/confirm?token=abc");
    expect(isAutomatedEmailLinkScanner(noUaReq)).toBe(true);
  });
});
