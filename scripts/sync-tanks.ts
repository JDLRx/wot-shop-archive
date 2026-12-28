import "dotenv/config";
import { config as loadEnv } from "dotenv";
import { sql } from "drizzle-orm";
import { appendFileSync } from "node:fs";
import { closeDb, getDb, syncStatus, tanks } from "../src/db";
import { invalidateLocalAppCache } from "../src/lib/internal-cache-invalidate";
import { fetchAllWargamingTanks } from "../src/lib/wargaming";
import { isTankImageStorageConfigured, syncTankImages } from "../src/lib/tank-images";

// Also load .env.local when running locally
loadEnv({ path: ".env.local", override: false });

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const imagesOnly = process.argv.includes("--images-only");
  const appId = process.env.WG_APPLICATION_ID;

  if (!appId) {
    console.error(
      "Missing WG_APPLICATION_ID. Set it in .env.local or GitHub Secrets."
    );
    process.exit(1);
  }

  console.log("Fetching master tank list from Wargaming EU Encyclopedia API...");
  const allTanks = await fetchAllWargamingTanks(appId);
  const premiumTanks = allTanks.filter((t) => t.isPremium || t.isGift);
  const premiumCount = premiumTanks.length;
  console.log(
    `Fetched ${allTanks.length} vehicles (${premiumCount} premium/gift tanks).`
  );

  if (dryRun) {
    console.log("--dry-run enabled; skipping database and image storage writes.");
    console.log("Sample vehicles:", allTanks.slice(0, 5));
    return;
  }

  let catalogChanged = false;
  async function synchronizeImages() {
    if (!isTankImageStorageConfigured()) {
      if (imagesOnly) throw new Error("TANK_IMAGES_DIR is required for --images-only.");
      console.log("Tank image storage is not configured; skipping image sync.");
      return;
    }
    const report = await syncTankImages(allTanks, {
      verifyStored: true,
      // A manual image-only backfill can seed a fresh store. Scheduled jobs
      // bound new file writes even if an upstream release changes every PNG.
      ...(imagesOnly ? {} : { maxNewFiles: 100 }),
    });
    console.log("Tank image sync:", report);
    if (report.updated) catalogChanged = true;
    if (report.failed) process.exitCode = 1;
  }

  try {
    if (imagesOnly) {
      await synchronizeImages();
      return;
    }

    const db = getDb();
    const batchSize = 100;
    for (let i = 0; i < allTanks.length; i += batchSize) {
      const batch = allTanks.slice(i, i + batchSize);
      const changed = await db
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
          // Avoid rewriting every row (and changing sitemap lastModified)
          // during an unchanged weekly sync.
          setWhere: sql`(
          ${tanks.name}, ${tanks.shortName}, ${tanks.normalizedName}, ${tanks.tier},
          ${tanks.nation}, ${tanks.type}, ${tanks.isPremium}, ${tanks.isGift},
          ${tanks.priceGold}, ${tanks.bigIcon}, ${tanks.contourIcon}
        ) IS DISTINCT FROM (
          excluded.name, excluded.short_name, excluded.normalized_name, excluded.tier,
          excluded.nation, excluded.type, excluded.is_premium, excluded.is_gift,
          excluded.price_gold, excluded.big_icon, excluded.contour_icon
        )`,
        }).returning({ tankId: tanks.tankId });
      if (changed.length) catalogChanged = true;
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
    await synchronizeImages();
    await invalidateLocalAppCache(catalogChanged ? "metadata" : "freshness");
  } finally {
    try {
      await closeDb();
    } catch {
      // Ignore pool shutdown errors during exit.
    }
    if (process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT, `catalog_changed=${catalogChanged}\n`);
    }
  }
}

main().catch((err) => {
  console.error("Tank sync failed:", err);
  process.exit(1);
});
