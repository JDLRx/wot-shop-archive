import { ImageResponse } from "next/og";

export const alt = "WoTAlerts — World of Tanks EU Tank Sales & Alerts";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          backgroundColor: "#141518",
          backgroundImage:
            "radial-gradient(circle at 85% 20%, rgba(52, 211, 153, 0.14), transparent 45%), radial-gradient(circle at 15% 85%, rgba(255, 255, 255, 0.05), transparent 45%)",
          color: "#f4f4f6",
          fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
        }}
      >
        {/* Top brand bar */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "20px" }}>
            <div
              style={{
                width: "84px",
                height: "84px",
                borderRadius: "20px",
                backgroundColor: "#1e2026",
                border: "2px solid #32353f",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "10px",
              }}
            >
              <svg
                width="64"
                height="64"
                viewBox="0 0 64 64"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  d="M23 17.5C25.5 14.2 29.8 12.8 34 13.8"
                  stroke="#34d399"
                  strokeWidth="3.4"
                  strokeLinecap="round"
                />
                <path
                  d="M18.5 12.5C22.8 7.5 30 5.8 37.2 7.8"
                  stroke="#34d399"
                  strokeOpacity="0.65"
                  strokeWidth="3.4"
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
                  strokeWidth="3.5"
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
                  strokeWidth="3.5"
                />
                <path
                  d="M44.5 39.5H56M50.25 39.5V53.5"
                  stroke="#f4f4f6"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span
                style={{
                  fontSize: "40px",
                  fontWeight: 700,
                  letterSpacing: "-0.02em",
                  lineHeight: 1.1,
                }}
              >
                WoTAlerts
              </span>
              <span
                style={{
                  fontSize: "20px",
                  color: "#a1a1aa",
                  marginTop: "4px",
                }}
              >
                wotalerts.vercel.app
              </span>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "10px",
              padding: "10px 20px",
              borderRadius: "9999px",
              backgroundColor: "rgba(52, 211, 153, 0.12)",
              border: "1px solid rgba(52, 211, 153, 0.35)",
              color: "#6ee7b7",
              fontSize: "20px",
              fontWeight: 600,
            }}
          >
            <div
              style={{
                width: "10px",
                height: "10px",
                borderRadius: "9999px",
                backgroundColor: "#34d399",
              }}
            />
            <span>EU Server Live Tracker</span>
          </div>
        </div>

        {/* Center headline */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "18px",
            maxWidth: "980px",
          }}
        >
          <div
            style={{
              fontSize: "62px",
              fontWeight: 800,
              letterSpacing: "-0.03em",
              lineHeight: 1.08,
            }}
          >
            World of Tanks EU Tank Sales &amp; Restock Alerts
          </div>
          <div
            style={{
              fontSize: "26px",
              color: "#a1a1aa",
              lineHeight: 1.4,
            }}
          >
            Check when any premium or special tank was last sold, compare past
            EUR &amp; Gold prices, and get emailed the moment it returns.
          </div>
        </div>

        {/* Bottom feature pills */}
        <div style={{ display: "flex", gap: "16px" }}>
          {[
            "527+ Premium & Special Tanks",
            "Verified Sale History & Prices",
            "Email Alerts Every 2 Hours",
          ].map((label) => (
            <div
              key={label}
              style={{
                display: "flex",
                alignItems: "center",
                padding: "12px 22px",
                borderRadius: "12px",
                backgroundColor: "#1e2026",
                border: "1px solid #2e313b",
                color: "#e4e4e7",
                fontSize: "20px",
                fontWeight: 500,
              }}
            >
              {label}
            </div>
          ))}
        </div>
      </div>
    ),
    { ...size }
  );
}
