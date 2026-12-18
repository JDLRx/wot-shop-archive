import crypto from "crypto";
import { and, eq } from "drizzle-orm";
import { revalidateTag } from "next/cache";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getDb, isDatabaseConfigured, subscriptions, tanks } from "@/db";
import { CATALOG_CACHE_TAG, syncTankWatchersCount } from "@/lib/queries";
import { isAutomatedEmailLinkScanner } from "@/lib/security";
import {
  getSubscribedCookieOptions,
  parseSubscribedCookie,
  serializeSubscribedCookie,
  SUBSCRIBED_COOKIE_NAME,
} from "@/lib/cookies";
import {
  createAlertSessionToken,
  getAlertSessionCookieOptions,
} from "@/lib/session";

export const dynamic = "force-dynamic";

// Ignore HEAD probes from email link-checkers without consuming the token
export async function HEAD() {
  return new NextResponse(null, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET(request: Request) {
  if (isAutomatedEmailLinkScanner(request)) {
    return new NextResponse("OK", {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  const url = new URL(request.url);
  const token = url.searchParams.get("token")?.trim();

  if (!token || !isDatabaseConfigured()) {
    return NextResponse.redirect(new URL("/?notice=invalid_token", url.origin));
  }

  const db = getDb();
  // Also capture tank tier so the celebratory confirmation popup shows "Tier VIII Škoda T 56"
  const [row] = await db
    .select({
      sub: subscriptions,
      tankName: tanks.name,
      tankTier: tanks.tier,
    })
    .from(subscriptions)
    .innerJoin(tanks, eq(subscriptions.tankId, tanks.tankId))
    .where(eq(subscriptions.verifyToken, token))
    .limit(1);

  if (!row) {
    return NextResponse.redirect(new URL("/?notice=invalid_token", url.origin));
  }

  // Rotate verifyToken on confirmation so old email links cannot be replayed
  const rotatedVerifyToken = crypto.randomBytes(24).toString("hex");
  await db
    .update(subscriptions)
    .set({
      verified: true,
      verifiedAt: new Date(),
      verifyToken: rotatedVerifyToken,
    })
    .where(eq(subscriptions.id, row.sub.id));

  await syncTankWatchersCount(row.sub.tankId);
  revalidateTag(CATALOG_CACHE_TAG);

  // Merge existing cookie + all verified tanks for this email so the UI reflects every active alert
  const cookieStore = await cookies();
  const existingIds = parseSubscribedCookie(
    cookieStore.get(SUBSCRIBED_COOKIE_NAME)?.value
  );

  const verifiedForEmail = await db
    .select({ tankId: subscriptions.tankId })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.email, row.sub.email),
        eq(subscriptions.verified, true)
      )
    );

  const mergedIds = new Set<number>([
    ...existingIds,
    row.sub.tankId,
    ...verifiedForEmail.map((r) => r.tankId),
  ]);

  const target = new URL("/", url.origin);
  target.searchParams.set("notice", "confirmed");
  target.searchParams.set("tank", row.tankName);
  target.searchParams.set("tankTier", String(row.tankTier));

  const response = NextResponse.redirect(target);
  response.cookies.set({
    ...getSubscribedCookieOptions(),
    value: serializeSubscribedCookie(mergedIds),
  });

  // Set tamper-proof HttpOnly session cookie so future Notify Me clicks work in 1 click!
  const sessionToken = createAlertSessionToken(row.sub.email);
  if (sessionToken) {
    response.cookies.set({
      ...getAlertSessionCookieOptions(),
      value: sessionToken,
    });
  }
  return response;
}
