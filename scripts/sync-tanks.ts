import "dotenv/config";
import { config as loadEnv } from "dotenv";
import { sql } from "drizzle-orm";
import { getDb, syncStatus, tanks } from "../src/db";
import { fetchAllWargamingTanks } from "../src/lib/wargaming";

// Also load .env.local when running locally
loadEnv({ path: ".env.local", override: false });

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const appId = process.env.WG_APPLICATION_ID;

  if (!appId) {
    console.error(
      "Missing WG_APPLICATION_ID. Set it in .env.local or GitHub Secrets."
    );
    process.exit(1);
  }

  console.log("Fetching master tank list from Wargaming EU Encyclopedia API...");
  const allTanks = await fetchAllWargamingTanks(appId);
  const premiumCount = allTanks.filter((t) => t.isPremium || t.isGift).length;
  console.log(
    `Fetched ${allTanks.length} vehicles (${premiumCount} premium/gift tanks).`
  );

  if (dryRun) {
    console.log("--dry-run enabled; skipping database write.");
    console.log("Sample vehicles:", allTanks.slice(0, 5));
    return;
  }

  const db = getDb();
  const batchSize = 100;

  for (let i = 0; i < allTanks.length; i += batchSize) {
    const batch = allTanks.slice(i, i + batchSize);
    await db
      .insert(tanks)
      .values(batch)
      .onConflictDoUpdate({
        target: tanks.tankId,
        set: {
          name: sql`excluded.name`,
          shortName: sql`excluded.short_name`,
          normalizedName: sql`excluded.normalized_name`,
          tier: sql`excluded.tier`,
          nation: sql`excluded.nation`,
          type: sql`excluded.type`,
          isPremium: sql`excluded.is_premium`,
          isGift: sql`excluded.is_gift`,
          priceGold: sql`excluded.price_gold`,
          bigIcon: sql`excluded.big_icon`,
          contourIcon: sql`excluded.contour_icon`,
          updatedAt: sql`excluded.updated_at`,
        },
      });
  }

  await db
    .insert(syncStatus)
    .values({
      key: "tank_sync",
      lastRunAt: new Date(),
      summary: `Synced ${allTanks.length} vehicles (${premiumCount} premium/gift).`,
    })
    .onConflictDoUpdate({
      target: syncStatus.key,
      set: {
        lastRunAt: new Date(),
        summary: `Synced ${allTanks.length} vehicles (${premiumCount} premium/gift).`,
      },
    });

  console.log(`Synced ${allTanks.length} tanks into PostgreSQL.`);
}

main().catch((err) => {
  console.error("Tank sync failed:", err);
  process.exit(1);
});
