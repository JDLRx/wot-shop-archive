import crypto from "node:crypto";

const ALLOWED_HOST = "worldoftanks.eu";
const ALLOWED_PATH_PREFIXES = ["/en/news/", "/en/rss/"];

export function isAllowedArticleUrl(raw: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;
  if (parsed.hostname.toLowerCase() !== ALLOWED_HOST) return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  if (!ALLOWED_PATH_PREFIXES.some((prefix) => parsed.pathname.startsWith(prefix))) {
    return null;
  }

  return parsed;
}

function verifyProxySecret(request: Request, configured: string): boolean {
  const authHeader = request.headers.get("authorization") ?? "";
  const provided = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";
  if (!provided) return false;

  const expectedDigest = crypto
    .createHash("sha256")
    .update(configured, "utf8")
    .digest();
  const providedDigest = crypto
    .createHash("sha256")
    .update(provided, "utf8")
    .digest();

  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

export async function POST(request: Request): Promise<Response> {
  const configuredSecret = process.env.ARTICLE_FETCH_PROXY_SECRET?.trim();
  if (!configuredSecret) {
    return Response.json(
      { error: "Fetcher secret not configured" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (!verifyProxySecret(request, configuredSecret)) {
    return Response.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "Invalid JSON body" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const rawUrl =
    body && typeof body === "object" && "url" in body && typeof body.url === "string"
      ? body.url.trim()
      : "";
  const target = isAllowedArticleUrl(rawUrl);
  if (!target) {
    return Response.json(
      { error: "URL not allowed" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const upstream = await fetch(target.toString(), {
      headers: {
        "User-Agent": "WoTAlerts/1.0 (+https://wotalerts.com)",
        "Accept-Language": "en-US,en;q=0.9",
      },
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });

    const finalUrl = upstream.url || target.toString();
    let finalParsed: URL;
    try {
      finalParsed = new URL(finalUrl);
    } catch {
      return Response.json(
        { error: "Invalid upstream redirect URL" },
        { status: 502, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (
      finalParsed.protocol !== "https:" ||
      finalParsed.hostname.toLowerCase() !== ALLOWED_HOST
    ) {
      return Response.json(
        { error: "Disallowed upstream redirect host" },
        { status: 502, headers: { "Cache-Control": "no-store" } }
      );
    }

    const html = await upstream.text();
    return Response.json(
      {
        status: upstream.status,
        finalUrl,
        html,
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }
    );
  } catch {
    return Response.json(
      { error: "Upstream article fetch failed" },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}
