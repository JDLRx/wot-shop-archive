import { and, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getDb, isDatabaseConfigured, subscriptions, tanks } from "@/db";
import { syncTankWatchersCount } from "@/lib/queries";
import {
  getSubscribedCookieOptions,
  parseSubscribedCookie,
  serializeSubscribedCookie,
  SUBSCRIBED_COOKIE_NAME,
} from "@/lib/cookies";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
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
    .where(eq(subscriptions.verifyToken, token))
    .limit(1);

  if (!row) {
    return NextResponse.redirect(new URL("/?notice=invalid_token", url.origin));
  }

  await db
    .update(subscriptions)
    .set({ verified: true, verifiedAt: new Date() })
    .where(eq(subscriptions.id, row.sub.id));

  await syncTankWatchersCount(row.sub.tankId);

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

  const response = NextResponse.redirect(target);
  response.cookies.set({
    ...getSubscribedCookieOptions(),
    value: serializeSubscribedCookie(mergedIds),
  });
  return response;
}
