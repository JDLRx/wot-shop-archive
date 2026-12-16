import { NextResponse } from "next/server";
import { getTankDetail } from "@/lib/queries";

export const dynamic = "force-dynamic";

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

    return NextResponse.json(detail);
  } catch (err) {
    console.error("GET /api/tanks/[tankId] error:", err);
    return NextResponse.json(
      { error: "Failed to load tank details" },
      { status: 500 }
    );
  }
}
