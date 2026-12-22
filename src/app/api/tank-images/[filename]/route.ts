import { readTankImage } from "@/lib/tank-images";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ filename: string }> }): Promise<Response> {
  const { filename } = await params;
  const match = /^([1-9]\d*)\.png$/.exec(filename);
  const tankId = match ? Number(match[1]) : 0;
  if (!Number.isSafeInteger(tankId) || !tankId) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  try {
    const image = await readTankImage(tankId);
    if (!image) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    return new Response(image.stream, {
      headers: {
        "Content-Type": "image/png", "Content-Length": String(image.size),
        "Cache-Control": "public, max-age=3600, s-maxage=86400",
        "ETag": image.etag, "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response(null, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
