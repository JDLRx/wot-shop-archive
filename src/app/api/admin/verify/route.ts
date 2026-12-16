import { NextResponse } from "next/server";
import { isDatabaseConfigured } from "@/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { getClientIp, hashIdentifier, verifyAdminSecret } from "@/lib/security";

export async function POST(request: Request) {
  if (isDatabaseConfigured()) {
    const ipKey = hashIdentifier("admin:verify", getClientIp(request));
    const limit = await checkRateLimit({
      key: ipKey,
      maxRequests: 10,
      windowSeconds: 900, // 15 minutes
    });
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many login attempts. Please wait 15 minutes." },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        }
      );
    }
  }

  if (!process.env.ADMIN_SECRET?.trim()) {
    return NextResponse.json(
      { error: "Admin access is disabled (ADMIN_SECRET is not configured)." },
      { status: 503 }
    );
  }

  if (!verifyAdminSecret(request)) {
    return NextResponse.json(
      { error: "Invalid admin secret." },
      { status: 401 }
    );
  }

  return NextResponse.json({ ok: true });
}
