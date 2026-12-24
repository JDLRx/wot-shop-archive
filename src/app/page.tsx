import { unstable_noStore as noStore } from "next/cache";
import { TankCatalog } from "@/components/TankCatalog";
import { getSiteBaseUrl } from "@/lib/normalize";
import { getTanksWithSales } from "@/lib/queries";

// Cache rendered HTML for 2 hours (revalidated on demand after sales writes)
export const revalidate = 7200;

export default async function HomePage() {
  const { configured, tanks, freshness } = await getTanksWithSales();
  if (!configured) {
    // Prevent Docker builds without DATABASE_URL from baking an empty static page.
    noStore();
  }
  const siteBaseUrl = getSiteBaseUrl();

  const websiteJsonLd = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "WoTAlerts",
    alternateName: "WoT Alerts",
    url: `${siteBaseUrl}/`,
    description:
      "World of Tanks EU premium tank sale history, prices, and email notifications when a tank comes back to the shop.",
    potentialAction: {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: `${siteBaseUrl}/?q={search_term_string}`,
      },
      "query-input": "required name=search_term_string",
    },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(websiteJsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <TankCatalog
        configured={configured}
        initialTanks={tanks}
        freshness={freshness}
      />
    </>
  );
}
