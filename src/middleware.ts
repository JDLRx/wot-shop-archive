import { NextResponse } from "next/server";
import { getPublicTankImageOrigin } from "@/lib/public-tank-image-origin";

const isProd = process.env.NODE_ENV === "production";

function buildContentSecurityPolicy(): string {
  return [
    "default-src 'self'",
    isProd
      ? "script-src 'self' 'unsafe-inline'"
      : "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    [
      "img-src 'self' data: https://api.worldoftanks.eu https://*.wgcdn.co",
      getPublicTankImageOrigin(),
    ]
      .filter(Boolean)
      .join(" "),
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isProd ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

export function middleware() {
  const response = NextResponse.next();
  response.headers.set("Content-Security-Policy", buildContentSecurityPolicy());
  return response;
}
