import type { MetadataRoute } from "next";
import { getSiteBaseUrl } from "@/lib/normalize";
import { getSitemapTanks } from "@/lib/queries";

export const revalidate = 7200;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = getSiteBaseUrl();
  const entries = await getSitemapTanks();

  const latestOverall =
    entries.length > 0
      ? new Date(
          Math.max(...entries.map((e) => Date.parse(e.lastModified) || 0))
        )
      : new Date();

  return [
    {
      url: baseUrl,
      lastModified: latestOverall,
      changeFrequency: "hourly",
      priority: 1.0,
    },
    { url: `${baseUrl}/tanks` },
    { url: `${baseUrl}/faq`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${baseUrl}/privacy`, changeFrequency: "yearly", priority: 0.4 },
    { url: `${baseUrl}/terms`, changeFrequency: "yearly", priority: 0.4 },
    ...entries.map((entry) => ({
      url: `${baseUrl}/tank/${entry.slug}`,
      lastModified: new Date(entry.lastModified),
      changeFrequency: "daily" as const,
      priority: 0.8,
    })),
  ];
}
