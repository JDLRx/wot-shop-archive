import { NextResponse } from "next/server";
import { getTanksWithSales } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const includeTechTree = searchParams.get("all") === "1";
    const data = await getTanksWithSales({ includeTechTree });
    return NextResponse.json(data);
  } catch (err) {
    console.error("GET /api/tanks error:", err);
    return NextResponse.json(
      { error: "Failed to load tank catalog" },
      { status: 500 }
    );
  }
}
