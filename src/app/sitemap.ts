import type { MetadataRoute } from "next";
import { getSiteBaseUrl } from "@/lib/normalize";
import { getSitemapTanks } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = getSiteBaseUrl();
  const entries = await getSitemapTanks();

  const latestOverall =
    entries.length > 0
      ? new Date(Math.max(...entries.map((e) => e.lastModified.getTime())))
      : new Date();

  return [
    {
      url: baseUrl,
      lastModified: latestOverall,
      changeFrequency: "hourly",
      priority: 1.0,
    },
    ...entries.map((entry) => ({
      url: `${baseUrl}/tank/${entry.slug}`,
      lastModified: entry.lastModified,
      changeFrequency: "daily" as const,
      priority: 0.8,
    })),
  ];
}
