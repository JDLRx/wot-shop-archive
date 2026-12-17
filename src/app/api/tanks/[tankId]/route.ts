import { NextResponse } from "next/server";
import { getTankDetail } from "@/lib/queries";

const CDN_CACHE_HEADER = "public, s-maxage=300, stale-while-revalidate=3600";

export async function GET(
  _request: Request,
  context: { params: Promise<{ tankId: string }> }
) {
  try {
    const { tankId: rawId } = await context.params;
    const tankId = Number(rawId);
    if (!Number.isInteger(tankId) || tankId <= 0) {
      return NextResponse.json({ error: "Invalid tankId" }, { status: 400 });
    }

    const detail = await getTankDetail(tankId);
    if (!detail) {
      return NextResponse.json({ error: "Tank not found" }, { status: 404 });
    }

    return NextResponse.json(detail, {
      headers: { "Cache-Control": CDN_CACHE_HEADER },
    });
  } catch (err) {
    console.error("GET /api/tanks/[tankId] error:", err);
    return NextResponse.json(
      { error: "Failed to load tank details" },
      { status: 500 }
    );
  }
}
