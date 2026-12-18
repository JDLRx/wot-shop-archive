import { eq } from "drizzle-orm";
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

export const dynamic = "force-dynamic";

// Ignore HEAD probes from email link-checkers without unsubscribing the user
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
  const [row] = await db
    .select({
      sub: subscriptions,
      tankName: tanks.name,
    })
    .from(subscriptions)
    .innerJoin(tanks, eq(subscriptions.tankId, tanks.tankId))
    .where(eq(subscriptions.unsubscribeToken, token))
    .limit(1);

  if (!row) {
    return NextResponse.redirect(
      new URL("/?notice=already_unsubscribed", url.origin)
    );
  }

  await db.delete(subscriptions).where(eq(subscriptions.id, row.sub.id));
  await syncTankWatchersCount(row.sub.tankId);
  revalidateTag(CATALOG_CACHE_TAG);

  // Remove this tank from the user's browser cookie so the button reverts to "Notify Me"
  const cookieStore = await cookies();
  const remainingIds = parseSubscribedCookie(
    cookieStore.get(SUBSCRIBED_COOKIE_NAME)?.value
  ).filter((id) => id !== row.sub.tankId);

  const target = new URL("/", url.origin);
  target.searchParams.set("notice", "unsubscribed");
  target.searchParams.set("tank", row.tankName);

  const response = NextResponse.redirect(target);
  response.cookies.set({
    ...getSubscribedCookieOptions(),
    value: serializeSubscribedCookie(remainingIds),
  });
  return response;
}

// RFC 8058 One-Click Unsubscribe support for mail clients (List-Unsubscribe-Post)
export async function POST(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token")?.trim();

  if (!token || !isDatabaseConfigured()) {
    return NextResponse.json({ error: "Invalid token" }, { status: 400 });
  }

  const db = getDb();
  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.unsubscribeToken, token))
    .limit(1);

  if (sub) {
    await db.delete(subscriptions).where(eq(subscriptions.id, sub.id));
    await syncTankWatchersCount(sub.tankId);
    revalidateTag(CATALOG_CACHE_TAG);
  }

  return NextResponse.json({ ok: true });
}
