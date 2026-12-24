import { NextResponse } from "next/server";
import { isDatabaseConfigured } from "@/db";
import { runCheckOffers } from "@/lib/check-offers-runner";
import { invalidateFreshness, invalidateTankSales } from "@/lib/catalog-cache";
import { OfferCheckBusyError, withOfferCheckLease } from "@/lib/offer-check-lease";
import { verifyCronSecret } from "@/lib/security";

export const preferredRegion = ["fra1"];
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!verifyCronSecret(request)) {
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

    if (!dryRun && process.env.OFFER_CHECK_EXECUTION === "github") {
      return NextResponse.json({ error: "Offer checks are configured to run in GitHub Actions." }, { status: 409 });
    }
    const changed = new Set<number>();
    const run = () => runCheckOffers({ dryRun, forceAll, onSaleRecorded: (id) => changed.add(id) });
    const report = await (async () => {
      try {
        return await (dryRun ? run() : withOfferCheckLease(run));
      } finally {
        // Even a partially unsuccessful run can have committed sales.
        if (!dryRun) invalidateTankSales(changed);
      }
    })();

    if (report.rssError !== null) {
      return NextResponse.json({ ok: false, ...report }, { status: 503 });
    }

    if (!dryRun) invalidateFreshness();

    return NextResponse.json({
      ok: true,
      region: process.env.VERCEL_REGION ?? "local",
      ...report,
    });
  } catch (err) {
    if (err instanceof OfferCheckBusyError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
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
