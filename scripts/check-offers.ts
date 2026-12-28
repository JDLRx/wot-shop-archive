import "dotenv/config";
import { config as loadEnv } from "dotenv";
import { closeDb } from "../src/db";
import { runCheckOffers } from "../src/lib/check-offers-runner";
import { invalidateLocalAppCache } from "../src/lib/internal-cache-invalidate";
import { withOfferCheckLease } from "../src/lib/offer-check-lease";

loadEnv({ path: ".env.local", override: false });

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const forceAll = process.argv.includes("--force");
  const run = () => runCheckOffers({ dryRun, forceAll });
  try {
    const report = await (dryRun ? run() : withOfferCheckLease(run));
    if (!dryRun && !report.rssError) {
      await invalidateLocalAppCache("sales");
    }
    if (report.rssError || report.pendingNotificationRuns.some((run) => run.errors > 0)) {
      process.exitCode = 1;
    }
  } finally {
    try {
      await closeDb();
    } catch {
      // Ignore pool shutdown errors during exit.
    }
  }
}

main().catch(() => {
  // Database errors can include SQL parameters containing subscriber data.
  console.error("Offer check failed. Check service configuration and job status.");
  process.exit(1);
});
