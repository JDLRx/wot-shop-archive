import { ImageResponse } from "next/og";
import {
  formatChannel,
  selectDisplaySale,
  formatNation,
  formatTankType,
  TIER_ROMAN,
} from "@/lib/normalize";
import { getTankBySlug } from "@/lib/queries";
import { getVerifiedWebsiteImageHash, readTankImage, readTankImageByHash } from "@/lib/tank-images";
import { getPublicTankImageHash } from "@/lib/public-tank-image-origin";

export const alt = "WoTAlerts — Tank Sale History & Restock Alerts";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";
// Cache the rendered PNG in Next's ISR cache. The tank's sales tag is
// collected by getTankBySlug, so a sale invalidates the preview as well.
export const dynamic = "force-static";
export const revalidate = 7200;

async function fetchImageDataUrl(url: string | null, tankId: number): Promise<string | null> {
  if (!url) return null;
  try {
    const filename = new URL(url).pathname.split("/").at(-1) ?? "";
    const hash = getPublicTankImageHash(url) ?? getVerifiedWebsiteImageHash(filename);
    const image = hash ? await readTankImageByHash(hash) : await readTankImage(tankId);
    if (!image) return null;
    const buf = Buffer.from(await new Response(image.stream).arrayBuffer());
    return `data:image/png;base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

function formatShortPrice(params: {
  priceAmount: string | null;
  currency: string | null;
  priceLabel: string | null;
  baseGold: number | null;
}): string | null {
  if (params.priceAmount && params.currency) {
    const num = Number(params.priceAmount);
    if (!Number.isNaN(num) && num > 0) {
      if (params.currency === "EUR") return `€${num.toFixed(2)}`;
      if (params.currency === "GOLD") {
        return `${Math.round(num).toLocaleString("en-US")} Gold`;
      }
      if (params.currency === "BONDS") {
        return `${Math.round(num).toLocaleString("en-US")} Bonds`;
      }
    }
  }
  if (params.priceLabel) return params.priceLabel;
  if (params.baseGold && params.baseGold > 0) {
    return `${params.baseGold.toLocaleString("en-US")} Gold`;
  }
  return null;
}

function formatShortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export default async function TankOpenGraphImage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const data = await getTankBySlug(slug);

  if (!data) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  const { tank, sales, isOnSaleNow } = data;
  const tankName = tank.name;
  const tierRoman = TIER_ROMAN[tank.tier] ?? String(tank.tier);
  const nationLabel = formatNation(tank.nation);
  const typeLabel = formatTankType(tank.type);
  const latestSale = selectDisplaySale(sales);
  const priceText = formatShortPrice({
    priceAmount: latestSale?.priceAmount ?? null,
    currency: latestSale?.currency ?? null,
    priceLabel: latestSale?.priceLabel ?? null,
    baseGold: tank.priceGold,
  });
  const tankImgDataUrl = await fetchImageDataUrl(tank.bigIcon, tank.tankId);

  const toastSubline = isOnSaleNow
    ? priceText
      ? `On sale now · ${priceText}`
      : "Your watched tank is on sale now"
    : "Get emailed the moment it returns";

  const mainSubline = isOnSaleNow
    ? `Currently on sale${priceText ? ` for ${priceText}` : ""}${latestSale ? ` (${formatChannel(latestSale.channel)})` : ""}. View full sale history or set an alert for the next drop.`
    : latestSale
      ? `Last sold ${formatShortDate(latestSale.startsAt)}${priceText ? ` · ${priceText}` : ""}. Register your email and get alerted the moment it returns.`
      : "Register your email and get alerted as soon as this tank goes on sale in the World of Tanks shop.";

  const titleFontSize =
    tankName.length > 22 ? 40 : tankName.length > 15 ? 48 : 56;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "50px 68px 68px",
          backgroundColor: "#0b0c0f",
          backgroundImage:
            "radial-gradient(circle at 78% 64%, rgba(52, 211, 153, 0.16) 0%, rgba(255, 255, 255, 0.05) 26%, transparent 56%), linear-gradient(100deg, #0b0c0f 0%, #111318 65%, #161920 100%)",
          color: "#f4f4f6",
          fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
        }}
      >
        {/* Top bar: Prominent World of Tanks Alerts brand + Dynamic "<Tank> in the Shop" toast */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "24px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
            <div
              style={{
                width: "60px",
                height: "60px",
                borderRadius: "14px",
                backgroundColor: "#15171d",
                border: "1px solid rgba(255,255,255,0.16)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "8px",
              }}
            >
              <svg
                width="40"
                height="40"
                viewBox="0 0 64 64"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  d="M23 17.5C25.5 14.2 29.8 12.8 34 13.8"
                  stroke="#34d399"
                  strokeWidth="3.6"
                  strokeLinecap="round"
                />
                <path
                  d="M18.5 12.5C22.8 7.5 30 5.8 37.2 7.8"
                  stroke="#34d399"
                  strokeOpacity="0.65"
                  strokeWidth="3.6"
                  strokeLinecap="round"
                />
                <path d="M20 29L24 21.5H36L39.5 29H20Z" fill="#f4f4f6" />
                <line
                  x1="37"
                  y1="25"
                  x2="55"
                  y2="25"
                  stroke="#f4f4f6"
                  strokeWidth="4"
                  strokeLinecap="round"
                />
                <rect
                  x="8"
                  y="31.5"
                  width="48"
                  height="3.4"
                  rx="1.7"
                  fill="#f4f4f6"
                />
                <path
                  d="M8.5 39.5L12 53.5L16 44.5L20 53.5L23.5 39.5"
                  stroke="#f4f4f6"
                  strokeWidth="3.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <rect
                  x="28.5"
                  y="39.5"
                  width="10.5"
                  height="14"
                  rx="4.2"
                  stroke="#f4f4f6"
                  strokeWidth="3.6"
                />
                <path
                  d="M44.5 39.5H56M50.25 39.5V53.5"
                  stroke="#f4f4f6"
                  strokeWidth="3.6"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            <span
              style={{
                fontSize: "42px",
                fontWeight: 800,
                letterSpacing: "-0.025em",
                lineHeight: 1,
                color: "#ffffff",
              }}
            >
              WoTAlerts
            </span>
          </div>

          {/* Floating tank-specific notification toast */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "14px",
              padding: "14px 20px",
              borderRadius: "14px",
              backgroundColor: "rgba(18, 20, 26, 0.94)",
              border: "1px solid rgba(52, 211, 153, 0.45)",
              maxWidth: "470px",
            }}
          >
            <div
              style={{
                width: "40px",
                height: "40px",
                borderRadius: "10px",
                backgroundColor: "rgba(52, 211, 153, 0.16)",
                border: "1px solid rgba(52, 211, 153, 0.32)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#34d399"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M22 13V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v12c0 1.1.9 2 2 2h8" />
                <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
                <path d="m16 19 2 2 4-4" />
              </svg>
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span
                style={{
                  fontSize: "16px",
                  fontWeight: 700,
                  color: "#6ee7b7",
                  lineHeight: 1.25,
                }}
              >
                {tankName} in the Shop
              </span>
              <span
                style={{
                  fontSize: "14px",
                  color: "#e4e4e7",
                  marginTop: "2px",
                }}
              >
                {toastSubline}
              </span>
            </div>
          </div>
        </div>

        {/* Lower split: Tank typography left + Tank render right */}
        <div
          style={{
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "space-between",
            gap: "36px",
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "16px",
              maxWidth: "600px",
              paddingBottom: "8px",
            }}
          >
            {tierRoman && nationLabel && typeLabel ? (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                }}
              >
                <span
                  style={{
                    padding: "4px 12px",
                    borderRadius: "7px",
                    backgroundColor: "#232630",
                    border: "1px solid #353947",
                    fontSize: "15px",
                    fontWeight: 700,
                    color: "#f4f4f6",
                  }}
                >
                  Tier {tierRoman}
                </span>
                <span style={{ fontSize: "18px", color: "#a1a7b3" }}>
                  {nationLabel} · {typeLabel}
                </span>
                {isOnSaleNow ? (
                  <span
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                      padding: "4px 12px",
                      borderRadius: "999px",
                      backgroundColor: "rgba(52, 211, 153, 0.14)",
                      border: "1px solid rgba(52, 211, 153, 0.38)",
                      color: "#6ee7b7",
                      fontSize: "13px",
                      fontWeight: 700,
                    }}
                  >
                    ON SALE
                  </span>
                ) : null}
              </div>
            ) : null}

            <div
              style={{
                fontSize: `${titleFontSize}px`,
                fontWeight: 800,
                letterSpacing: "-0.03em",
                lineHeight: 1.06,
                color: "#ffffff",
              }}
            >
              {tankName}
            </div>

            <div
              style={{
                fontSize: "22px",
                color: "#b8beca",
                lineHeight: 1.4,
              }}
            >
              {mainSubline}
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                fontSize: "16px",
                color: "#6ee7b7",
                fontWeight: 600,
                marginTop: "4px",
              }}
            >
              <div
                style={{
                  width: "8px",
                  height: "8px",
                  borderRadius: "999px",
                  backgroundColor: "#34d399",
                }}
              />
              <span>Free email alerts · No account needed</span>
            </div>
          </div>

          {/* Right: Specific tank vehicle render */}
          <div
            style={{
              width: "410px",
              height: "280px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: "18px",
              backgroundColor: "rgba(255,255,255,0.03)",
              border: "1px solid rgba(255,255,255,0.08)",
              padding: "16px",
            }}
          >
            {tankImgDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={tankImgDataUrl}
                alt={tankName}
                width={360}
                height={225}
                style={{ objectFit: "contain" }}
              />
            ) : (
              <div
                style={{
                  fontSize: "24px",
                  fontWeight: 700,
                  color: "#71717a",
                }}
              >
                {tankName}
              </div>
            )}
          </div>
        </div>
      </div>
    ),
    {
      ...size,
      // ImageResponse defaults to a one-year immutable browser cache.
      // Keep browsers revalidating this stable URL as the sale changes.
      headers: { "Cache-Control": "public, max-age=0, must-revalidate" },
    }
  );
}
