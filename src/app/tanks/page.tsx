import type { Metadata } from "next";
import { unstable_noStore as noStore } from "next/cache";
import Link from "next/link";
import { isDatabaseConfigured } from "@/db";
import { formatNation, formatTankType, TIER_ROMAN } from "@/lib/normalize";
import { getTankDirectory, type TankDirectoryEntry } from "@/lib/queries";

// Keep one small ISR page, refreshed on metadata changes or after 24 hours.
export const revalidate = 86400;

const title = "World of Tanks EU Tank Directory";
const description =
  "Browse World of Tanks EU premium and reward tanks by tier. Find each tank's sale history, prices, acquisition information and restock alerts.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/tanks" },
  openGraph: { type: "website", title, description, url: "/tanks" },
  twitter: { card: "summary_large_image", title, description },
};

export default async function TankDirectoryPage() {
  if (!isDatabaseConfigured()) {
    noStore();
  }
  const tanks = await getTankDirectory();
  const tanksByTier = new Map<number, TankDirectoryEntry[]>();

  for (const tank of tanks) {
    const group = tanksByTier.get(tank.tier) ?? [];
    group.push(tank);
    tanksByTier.set(tank.tier, group);
  }

  const tiers = [...tanksByTier.entries()].sort(([a], [b]) => b - a);

  return (
    <div className="space-y-5 md:space-y-6">
      <header className="space-y-2">
        <Link
          href="/"
          prefetch={false}
          className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          Back to sales catalog
        </Link>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          WoT EU Tank Directory
        </h1>
        <p className="text-sm text-muted-foreground">
          {tanks.length} premium and reward tanks. Select a tank to view its sale
          history, price or acquisition information and available alerts.
        </p>
      </header>

      {tiers.length > 0 ? (
        <nav aria-label="Jump to tank tier" className="flex flex-wrap gap-2">
          {tiers.map(([tier]) => (
            <a
              key={tier}
              href={`#tier-${tier}`}
              className="rounded-md border bg-card px-3 py-1.5 text-sm font-medium hover:bg-accent"
            >
              Tier {TIER_ROMAN[tier] ?? tier}
            </a>
          ))}
        </nav>
      ) : (
        <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
          The tank directory is currently empty. Please check back soon.
        </p>
      )}

      {tiers.map(([tier, group]) => (
        <section
          key={tier}
          id={`tier-${tier}`}
          aria-labelledby={`tier-heading-${tier}`}
          className="scroll-mt-24 rounded-xl border bg-card p-3 sm:p-5"
        >
          <div className="mb-3 flex items-baseline gap-2">
            <h2 id={`tier-heading-${tier}`} className="text-lg font-semibold">
              Tier {TIER_ROMAN[tier] ?? tier}
            </h2>
            <span className="text-xs text-muted-foreground">
              {group.length} {group.length === 1 ? "tank" : "tanks"}
            </span>
          </div>
          <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {group
              .sort((a, b) => a.name.localeCompare(b.name) || a.tankId - b.tankId)
              .map((tank) => (
                <li key={tank.tankId} className="min-w-0">
                  <Link
                    href={`/tank/${tank.slug}`}
                    prefetch={false}
                    className="block rounded-md px-2 py-2 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span className="block text-sm font-medium [overflow-wrap:anywhere]">
                      {tank.name}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {formatNation(tank.nation)} · {formatTankType(tank.type)}
                    </span>
                  </Link>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
