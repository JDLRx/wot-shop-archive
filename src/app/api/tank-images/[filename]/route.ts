import { getVerifiedWebsiteImageHash, readTankImage, readTankImageByHash } from "@/lib/tank-images";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ filename: string }> }): Promise<Response> {
  const { filename } = await params;
  const hash = getVerifiedWebsiteImageHash(filename);
  const match = /^([1-9]\d*)\.png$/.exec(filename);
  const tankId = match ? Number(match[1]) : 0;
  if (!hash && (!Number.isSafeInteger(tankId) || !tankId)) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  // Query parameters must not turn a single cached image into unlimited
  // separate Blob lookups. Preserve the image for clients that add tracking.
  if (new URL(request.url).search) {
    return new Response(null, { status: 308, headers: {
      Location: `/api/tank-images/${filename}`, "Cache-Control": "public, max-age=3600, s-maxage=86400",
    } });
  }
  try {
    const image = hash ? await readTankImageByHash(hash) : await readTankImage(tankId);
    if (!image) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    return new Response(image.stream, {
      headers: {
        "Content-Type": "image/png", "Content-Length": String(image.size),
        "Cache-Control": hash ? "public, max-age=31536000, s-maxage=31536000, immutable" : "public, max-age=3600, s-maxage=86400",
        "ETag": image.etag, "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response(null, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
