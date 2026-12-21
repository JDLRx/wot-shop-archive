import crypto from "crypto";
import { revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { isDatabaseConfigured } from "@/db";
import { runCheckOffers } from "@/lib/check-offers-runner";
import { CATALOG_CACHE_TAG } from "@/lib/queries";

export const preferredRegion = ["fra1"];
export const maxDuration = 60;
export const dynamic = "force-dynamic";

function isAuthorized(request: Request): boolean {
  const expected =
    process.env.CRON_SECRET?.trim() || process.env.ADMIN_SECRET?.trim();
  if (!expected) return false;
  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";
  if (!token) return false;
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured." },
      { status: 503 }
    );
  }

  try {
    const url = new URL(request.url);
    const dryRun = url.searchParams.get("dryRun") === "1";
    const forceAll = url.searchParams.get("force") === "1";

    const report = await runCheckOffers({ dryRun, forceAll });
    if (!dryRun && report.totalNewSales > 0) {
      revalidateTag(CATALOG_CACHE_TAG);
    }

    if (report.rssError !== null) {
      return NextResponse.json({ ok: false, ...report }, { status: 503 });
    }

    return NextResponse.json({
      ok: true,
      region: process.env.VERCEL_REGION ?? "local",
      ...report,
    });
  } catch (err) {
    console.error("Cron check-offers failed:", err);
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
