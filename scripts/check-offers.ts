import "dotenv/config";
import { config as loadEnv } from "dotenv";
import { runCheckOffers } from "../src/lib/check-offers-runner";

loadEnv({ path: ".env.local", override: false });

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const forceAll = process.argv.includes("--force");
  await runCheckOffers({ dryRun, forceAll });
}

main().catch((err) => {
  console.error("check-offers failed:", err);
  process.exit(1);
});
