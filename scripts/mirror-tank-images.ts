import "dotenv/config";
import { config } from "dotenv";
import { mirrorPublicTankImages } from "../src/lib/tank-images";

config({ path: ".env.local", override: false });

async function main() {
  const arg = process.argv.find((value) => value.startsWith("--limit="));
  const limit = arg ? Number(arg.slice("--limit=".length)) : 25;
  const report = await mirrorPublicTankImages(limit);
  console.log("Public tank image mirror:", report);
  if (report.failed) process.exitCode = 1;
}

main().catch(() => {
  console.error("Public tank image mirror failed. Check the store configuration and try again.");
  process.exitCode = 1;
});
