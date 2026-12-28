import { afterEach, describe, expect, it, vi } from "vitest";
import { invalidateLocalAppCache } from "@/lib/internal-cache-invalidate";
import { fetchArticleHtmlWithMeta } from "@/lib/rss-parser";
import {
  isAllowedArticleUrl,
  POST as fetchArticleProxyPost,
} from "../services/article-fetcher/api/fetch-article";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("services/article-fetcher", () => {
  it("strictly allowlists https://worldoftanks.eu/en/news/ and /en/rss/ URLs", () => {
    expect(
      isAllowedArticleUrl(
        "https://worldoftanks.eu/en/news/specials/december-offers-2026-week-5/"
      )?.hostname
    ).toBe("worldoftanks.eu");
    expect(
      isAllowedArticleUrl("https://worldoftanks.eu/en/rss/news/")?.pathname
    ).toBe("/en/rss/news/");

    expect(
      isAllowedArticleUrl("http://worldoftanks.eu/en/news/specials/test/")
    ).toBeNull();
    expect(
      isAllowedArticleUrl("https://worldoftanks.eu.evil.com/en/news/specials/test/")
    ).toBeNull();
    expect(
      isAllowedArticleUrl("https://worldoftanks.eu:8443/en/news/specials/test/")
    ).toBeNull();
    expect(
      isAllowedArticleUrl("https://user:pass@worldoftanks.eu/en/news/specials/test/")
    ).toBeNull();
    expect(
      isAllowedArticleUrl("https://worldoftanks.eu/en/game/")
    ).toBeNull();
    expect(isAllowedArticleUrl("http://127.0.0.1:3000/api/tanks")).toBeNull();
  });

  it("rejects unconfigured or unauthorized requests", async () => {
    vi.stubEnv("ARTICLE_FETCH_PROXY_SECRET", "");
    const unconfigured = await fetchArticleProxyPost(
      new Request("https://helper.vercel.app/api/fetch-article", {
        method: "POST",
        body: JSON.stringify({
          url: "https://worldoftanks.eu/en/news/specials/test/",
        }),
      })
    );
    expect(unconfigured.status).toBe(503);

    vi.stubEnv("ARTICLE_FETCH_PROXY_SECRET", "super-secret-token");
    const unauthorized = await fetchArticleProxyPost(
      new Request("https://helper.vercel.app/api/fetch-article", {
        method: "POST",
        headers: { Authorization: "Bearer wrong-token" },
        body: JSON.stringify({
          url: "https://worldoftanks.eu/en/news/specials/test/",
        }),
      })
    );
    expect(unauthorized.status).toBe(401);
  });

  it("fetches allowed article URLs and rejects off-domain redirects", async () => {
    vi.stubEnv("ARTICLE_FETCH_PROXY_SECRET", "super-secret-token");
    const articleUrl =
      "https://worldoftanks.eu/en/news/specials/december-offers-2026-week-5/";

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("<html><body>Week 5 offers</body></html>", {
          status: 200,
        })
      );

    const okRes = await fetchArticleProxyPost(
      new Request("https://helper.vercel.app/api/fetch-article", {
        method: "POST",
        headers: {
          Authorization: "Bearer super-secret-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ url: articleUrl }),
      })
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({
      status: 200,
      finalUrl: articleUrl,
      html: "<html><body>Week 5 offers</body></html>",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      articleUrl,
      expect.objectContaining({
        headers: expect.objectContaining({
          "User-Agent": "WoTAlerts/1.0 (+https://wotalerts.com)",
        }),
      })
    );

    const redirectedResponse = new Response("redirected", { status: 200 });
    Object.defineProperty(redirectedResponse, "url", {
      value: "https://evil.example.com/phish",
    });
    fetchMock.mockResolvedValueOnce(redirectedResponse);

    const blockedRedirect = await fetchArticleProxyPost(
      new Request("https://helper.vercel.app/api/fetch-article", {
        method: "POST",
        headers: {
          Authorization: "Bearer super-secret-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ url: articleUrl }),
      })
    );
    expect(blockedRedirect.status).toBe(502);
  });
});

describe("fetchArticleHtmlWithMeta", () => {
  it("routes through ARTICLE_FETCH_PROXY_URL when configured", async () => {
    vi.stubEnv(
      "ARTICLE_FETCH_PROXY_URL",
      "https://helper.vercel.app/api/fetch-article"
    );
    vi.stubEnv("ARTICLE_FETCH_PROXY_SECRET", "proxy-secret");

    const articleUrl =
      "https://worldoftanks.eu/en/news/specials/december-offers-2026-week-5/";
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({
        status: 200,
        finalUrl: articleUrl,
        html: "<html><body>Proxied HTML</body></html>",
      })
    );

    const result = await fetchArticleHtmlWithMeta(articleUrl);
    expect(result).toEqual({
      status: 200,
      finalUrl: articleUrl,
      html: "<html><body>Proxied HTML</body></html>",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://helper.vercel.app/api/fetch-article",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer proxy-secret",
        }),
        body: JSON.stringify({ url: articleUrl }),
      })
    );
  });

  it("throws when proxy URL is set without secret", async () => {
    vi.stubEnv(
      "ARTICLE_FETCH_PROXY_URL",
      "https://helper.vercel.app/api/fetch-article"
    );
    vi.stubEnv("ARTICLE_FETCH_PROXY_SECRET", "");

    await expect(
      fetchArticleHtmlWithMeta(
        "https://worldoftanks.eu/en/news/specials/december-offers-2026-week-5/"
      )
    ).rejects.toThrow("ARTICLE_FETCH_PROXY_SECRET");
  });
});

describe("invalidateLocalAppCache", () => {
  it("skips when INTERNAL_APP_URL is unset and posts with CRON_SECRET when set", async () => {
    vi.stubEnv("INTERNAL_APP_URL", "");
    vi.stubEnv("CRON_SECRET", "cron-secret");
    const fetchMock = vi.spyOn(globalThis, "fetch");

    expect(await invalidateLocalAppCache("sales")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    vi.stubEnv("INTERNAL_APP_URL", "http://127.0.0.1:3000");
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true }, { status: 200 }));

    expect(await invalidateLocalAppCache("sales")).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      new URL("http://127.0.0.1:3000/api/cron/invalidate-catalog?kind=sales"),
      expect.objectContaining({
        method: "POST",
        headers: { Authorization: "Bearer cron-secret" },
      })
    );
  });
});
