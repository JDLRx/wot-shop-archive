import { NextResponse } from "next/server";
import { getTankDetail } from "@/lib/queries";

// Cache the actual response in ISR so the per-tank sales tag can invalidate
// it. Avoid an independent CDN TTL that could outlive a recorded sale.
export const dynamic = "force-static";
export const revalidate = 300;

export async function GET(
  _request: Request,
  context: { params: Promise<{ tankId: string }> }
) {
  // Let transient failures escape so ISR can retry instead of caching a 500.
  const { tankId: rawId } = await context.params;
  const tankId = Number(rawId);
  if (!Number.isSafeInteger(tankId) || tankId <= 0 || tankId > 2147483647) {
    return NextResponse.json({ error: "Invalid tankId" }, { status: 400 });
  }

  const detail = await getTankDetail(tankId);
  if (!detail) {
    return NextResponse.json({ error: "Tank not found" }, { status: 404 });
  }

  return NextResponse.json(detail);
}
