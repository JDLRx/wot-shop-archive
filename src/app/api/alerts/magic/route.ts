import { and, eq } from "drizzle-orm";
import { revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { getDb, isDatabaseConfigured, subscriptions } from "@/db";
import {
  getSubscribedCookieOptions,
  serializeSubscribedCookie,
} from "@/lib/cookies";
import { CATALOG_CACHE_TAG, syncTankWatchersCount } from "@/lib/queries";
import { isAutomatedEmailLinkScanner } from "@/lib/security";
import {
  createAlertSessionToken,
  getAlertSessionCookieOptions,
  verifyManageToken,
} from "@/lib/session";

export const dynamic = "force-dynamic";

// Ignore HEAD probes from email link-checkers without triggering unsubscribe_all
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
  const action = url.searchParams.get("action")?.trim();
  const token = url.searchParams.get("token")?.trim();

  if (
    !token ||
    !isDatabaseConfigured() ||
    (action !== "manage" && action !== "unsubscribe_all")
  ) {
    return NextResponse.redirect(new URL("/?notice=invalid_token", url.origin));
  }

  const email = verifyManageToken(token, action);
  if (!email) {
    return NextResponse.redirect(new URL("/?notice=invalid_token", url.origin));
  }

  const db = getDb();

  if (action === "unsubscribe_all") {
    const existing = await db
      .select({ tankId: subscriptions.tankId })
      .from(subscriptions)
      .where(eq(subscriptions.email, email));

    await db.delete(subscriptions).where(eq(subscriptions.email, email));

    const uniqueTankIds = Array.from(new Set(existing.map((r) => r.tankId)));
    await Promise.all(uniqueTankIds.map((id) => syncTankWatchersCount(id)));
    if (uniqueTankIds.length > 0) {
      revalidateTag(CATALOG_CACHE_TAG);
    }

    const target = new URL("/", url.origin);
    target.searchParams.set("notice", "unsubscribed_all");
    target.searchParams.set("count", String(uniqueTankIds.length));

    const response = NextResponse.redirect(target);
    response.cookies.set({
      ...getSubscribedCookieOptions(),
      value: "",
    });
    return response;
  }

  // action === "manage": verify all pending rows (if any) or sync verified alerts and sign in session
  const verifiedRows = await db
    .select({ tankId: subscriptions.tankId })
    .from(subscriptions)
    .where(and(eq(subscriptions.email, email), eq(subscriptions.verified, true)));

  const tankIds = verifiedRows.map((r) => r.tankId);

  const target = new URL("/", url.origin);
  target.searchParams.set("manage", "1");

  const response = NextResponse.redirect(target);
  response.cookies.set({
    ...getSubscribedCookieOptions(),
    value: serializeSubscribedCookie(tankIds),
  });

  const sessionToken = createAlertSessionToken(email);
  if (sessionToken) {
    response.cookies.set({
      ...getAlertSessionCookieOptions(),
      value: sessionToken,
    });
  }
  return response;
}

// RFC 8058 One-Click Unsubscribe All support for mail clients
export async function POST(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token")?.trim();

  if (!token || !isDatabaseConfigured()) {
    return NextResponse.json({ error: "Invalid token" }, { status: 400 });
  }

  const email = verifyManageToken(token, "unsubscribe_all");
  if (!email) {
    return NextResponse.json({ error: "Invalid token" }, { status: 400 });
  }

  const db = getDb();
  const existing = await db
    .select({ tankId: subscriptions.tankId })
    .from(subscriptions)
    .where(eq(subscriptions.email, email));

  await db.delete(subscriptions).where(eq(subscriptions.email, email));
  const uniqueTankIds = Array.from(new Set(existing.map((r) => r.tankId)));
  await Promise.all(uniqueTankIds.map((id) => syncTankWatchersCount(id)));
  if (uniqueTankIds.length > 0) {
    revalidateTag(CATALOG_CACHE_TAG);
  }

  return NextResponse.json({ ok: true, removedCount: uniqueTankIds.length });
}
