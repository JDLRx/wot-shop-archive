import crypto from "crypto";
import { and, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getDb, isDatabaseConfigured, subscriptions, tanks } from "@/db";
import { syncTankWatchersCount } from "@/lib/queries";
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

  // Reject stale unverified confirmation tokens older than 7 days
  const now = new Date();
  const PENDING_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const tokenIssuedAt = row.sub.lastVerificationSentAt ?? row.sub.createdAt;
  if (
    !row.sub.verified &&
    now.getTime() - tokenIssuedAt.getTime() > PENDING_TOKEN_TTL_MS
  ) {
    await db.delete(subscriptions).where(eq(subscriptions.id, row.sub.id));
    return NextResponse.redirect(new URL("/?notice=invalid_token", url.origin));
  }

  // Confirm ALL pending unverified subscriptions for this email in one click
  // so users who queued multiple tanks before checking their inbox don't have
  // to click multiple emails. Rotate every verifyToken so old links cannot replay.
  const pendingForEmail = await db
    .select({
      id: subscriptions.id,
      tankId: subscriptions.tankId,
    })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.email, row.sub.email),
        eq(subscriptions.verified, false)
      )
    );

  const rowsToConfirm =
    pendingForEmail.length > 0
      ? pendingForEmail
      : [{ id: row.sub.id, tankId: row.sub.tankId }];

  const confirmedTankIds = new Set<number>();
  for (const pending of rowsToConfirm) {
    const rotatedVerifyToken = crypto.randomBytes(24).toString("hex");
    await db
      .update(subscriptions)
      .set({
        verified: true,
        verifiedAt: now,
        verifyToken: rotatedVerifyToken,
      })
      .where(eq(subscriptions.id, pending.id));
    confirmedTankIds.add(pending.tankId);
  }

  for (const confirmedTankId of confirmedTankIds) {
    await syncTankWatchersCount(confirmedTankId);
  }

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
  if (confirmedTankIds.size > 1) {
    target.searchParams.set("count", String(confirmedTankIds.size));
  }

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
