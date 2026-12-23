import { NextResponse } from "next/server";
import { getTanksWithSales } from "@/lib/queries";

const CDN_CACHE_HEADER = "public, s-maxage=1800, stale-while-revalidate=7200";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const includeTechTree = searchParams.get("all") === "1";
    const data = await getTanksWithSales({ includeTechTree });
    return NextResponse.json(data, {
      headers: { "Cache-Control": CDN_CACHE_HEADER },
    });
  } catch (err) {
    console.error("GET /api/tanks error:", err);
    return NextResponse.json(
      { error: "Failed to load tank catalog" },
      { status: 500 }
    );
  }
}
