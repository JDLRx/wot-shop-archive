import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getEmailDeliveryMode,
  getEmailRedirectTo,
  sendEmail,
  sendSaleAlertEmail,
} from "@/lib/email";

const mocks = vi.hoisted(() => ({
  sendMail: vi.fn(),
}));

vi.mock("nodemailer", () => ({
  default: {
    createTransport: () => ({
      sendMail: mocks.sendMail,
    }),
  },
}));

const sampleMsg = {
  to: "real-subscriber@example.com",
  subject: "On sale now: Tier VIII Progetto M35 mod. 46",
  text: "Tank is on sale.",
  html: "<p>Tank is on sale.</p>",
  headers: { "Auto-Submitted": "auto-generated" },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SMTP_USER", "sender@example.com");
  vi.stubEnv("SMTP_PASS", "app-password");
  vi.stubEnv("EMAIL_DELIVERY_MODE", "");
  vi.stubEnv("EMAIL_REDIRECT_TO", "");
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("EMAIL_DELIVERY_MODE fail-safe guard", () => {
  it("defaults fail-closed to disabled when unset or unrecognized", async () => {
    expect(getEmailDeliveryMode()).toBe("disabled");
    await sendEmail(sampleMsg);
    expect(mocks.sendMail).not.toHaveBeenCalled();

    vi.stubEnv("EMAIL_DELIVERY_MODE", "production");
    expect(getEmailDeliveryMode()).toBe("disabled");
    await sendEmail(sampleMsg);
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("suppresses all SMTP calls in disabled mode", async () => {
    vi.stubEnv("EMAIL_DELIVERY_MODE", "disabled");
    await sendSaleAlertEmail({
      to: sampleMsg.to,
      tankName: "Progetto M35 mod. 46",
      tankTier: 8,
      tankId: 123,
      channel: "premium_shop",
      priceLabel: "€39.99",
      startsAt: new Date("2026-01-01T00:00:00Z"),
      endsAt: null,
      sourceUrl: "https://worldoftanks.eu/en/news/special-offers/test/",
      unsubscribeToken: "unsub-token",
    });
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("refuses to send in redirect mode when EMAIL_REDIRECT_TO is missing or invalid", async () => {
    vi.stubEnv("EMAIL_DELIVERY_MODE", "redirect");
    expect(getEmailRedirectTo()).toBeNull();
    await expect(sendEmail(sampleMsg)).rejects.toThrow("EMAIL_REDIRECT_TO");
    expect(mocks.sendMail).not.toHaveBeenCalled();

    vi.stubEnv("EMAIL_REDIRECT_TO", "not-an-email");
    expect(getEmailRedirectTo()).toBeNull();
    await expect(sendEmail(sampleMsg)).rejects.toThrow("EMAIL_REDIRECT_TO");
    expect(mocks.sendMail).not.toHaveBeenCalled();

    vi.stubEnv("EMAIL_REDIRECT_TO", "a@example.com,b@example.com");
    expect(getEmailRedirectTo()).toBeNull();
    await expect(sendEmail(sampleMsg)).rejects.toThrow("EMAIL_REDIRECT_TO");
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("rewrites recipient and prefixes subject with [SHADOW] in redirect mode", async () => {
    vi.stubEnv("EMAIL_DELIVERY_MODE", "redirect");
    vi.stubEnv("EMAIL_REDIRECT_TO", "owner-test@example.com");

    await sendEmail(sampleMsg);

    expect(mocks.sendMail).toHaveBeenCalledOnce();
    const sent = mocks.sendMail.mock.calls[0][0];
    expect(sent.to).toBe("owner-test@example.com");
    expect(sent.to).not.toBe(sampleMsg.to);
    expect(sent.subject).toBe(`[SHADOW] ${sampleMsg.subject}`);
    expect(sent.headers).toMatchObject({
      "Auto-Submitted": "auto-generated",
      "X-WoTAlerts-Shadow-Mode": "redirect",
    });
  });

  it("sends to the original recipient only when EMAIL_DELIVERY_MODE=live", async () => {
    vi.stubEnv("EMAIL_DELIVERY_MODE", "live");
    await sendEmail(sampleMsg);

    expect(mocks.sendMail).toHaveBeenCalledOnce();
    const sent = mocks.sendMail.mock.calls[0][0];
    expect(sent.to).toBe(sampleMsg.to);
    expect(sent.subject).toBe(sampleMsg.subject);
  });
});
