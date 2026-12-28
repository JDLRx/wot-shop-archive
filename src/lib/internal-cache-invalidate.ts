export async function invalidateLocalAppCache(
  kind: "sales" | "metadata" | "freshness"
): Promise<boolean> {
  const baseUrl = process.env.INTERNAL_APP_URL?.trim();
  const secret =
    process.env.CRON_SECRET?.trim() || process.env.ADMIN_SECRET?.trim();
  if (!baseUrl || !secret) return false;

  const endpoint = new URL("/api/cron/invalidate-catalog", baseUrl);
  endpoint.searchParams.set("kind", kind);

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      console.warn(
        `Local cache invalidation (${kind}) returned HTTP ${res.status}.`
      );
      return false;
    }

    return true;
  } catch (err) {
    console.warn(
      `Local cache invalidation (${kind}) failed:`,
      err instanceof Error ? err.message : String(err)
    );
    return false;
  }
}
