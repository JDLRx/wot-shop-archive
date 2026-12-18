import { and, desc, eq } from "drizzle-orm";
import { revalidateTag } from "next/cache";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, isDatabaseConfigured, subscriptions, tanks } from "@/db";
import {
  getSubscribedCookieOptions,
  serializeSubscribedCookie,
} from "@/lib/cookies";
import { slugifyTankName } from "@/lib/normalize";
import { CATALOG_CACHE_TAG, syncTankWatchersCount } from "@/lib/queries";
import {
  ALERT_SESSION_COOKIE_NAME,
  getAlertSessionCookieOptions,
  verifyAlertSessionToken,
} from "@/lib/session";

export const dynamic = "force-dynamic";

export interface ManagedAlertItem {
  tankId: number;
  name: string;
  tier: number;
  nation: string;
  type: string;
  bigIcon: string | null;
  slug: string;
  createdAt: string;
}

const DeleteSchema = z.union([
  z.object({ tankId: z.coerce.number().int().positive() }),
  z.object({ all: z.literal(true) }),
  z.object({ signOut: z.literal(true) }),
]);

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({
      verified: false,
      email: null,
      subscriptions: [],
    });
  }

  const cookieStore = await cookies();
  const sessionEmail = verifyAlertSessionToken(
    cookieStore.get(ALERT_SESSION_COOKIE_NAME)?.value
  );

  if (!sessionEmail) {
    return NextResponse.json(
      { verified: false, email: null, subscriptions: [] },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const db = getDb();
  const rows = await db
    .select({
      tankId: tanks.tankId,
      name: tanks.name,
      tier: tanks.tier,
      nation: tanks.nation,
      type: tanks.type,
      bigIcon: tanks.bigIcon,
      createdAt: subscriptions.createdAt,
    })
    .from(subscriptions)
    .innerJoin(tanks, eq(subscriptions.tankId, tanks.tankId))
    .where(
      and(
        eq(subscriptions.email, sessionEmail),
        eq(subscriptions.verified, true)
      )
    )
    .orderBy(desc(subscriptions.createdAt));

  const items: ManagedAlertItem[] = rows.map((r) => ({
    tankId: r.tankId,
    name: r.name,
    tier: r.tier,
    nation: r.nation,
    type: r.type,
    bigIcon: r.bigIcon,
    slug: slugifyTankName(r.name),
    createdAt: r.createdAt.toISOString(),
  }));

  const response = NextResponse.json(
    {
      verified: true,
      email: sessionEmail,
      subscriptions: items,
    },
    { headers: { "Cache-Control": "no-store" } }
  );

  // Keep the client-readable subscribed tank IDs cookie strictly synced with Neon
  response.cookies.set({
    ...getSubscribedCookieOptions(),
    value: serializeSubscribedCookie(items.map((i) => i.tankId)),
  });

  return response;
}

export async function DELETE(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured." },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = DeleteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  // Sign out clears browser session cookies without deleting any DB alerts
  if ("signOut" in parsed.data) {
    const response = NextResponse.json({ ok: true, signedOut: true });
    response.cookies.set({
      ...getAlertSessionCookieOptions(),
      maxAge: 0,
      value: "",
    });
    response.cookies.set({
      ...getSubscribedCookieOptions(),
      maxAge: 0,
      value: "",
    });
    return response;
  }

  const cookieStore = await cookies();
  const sessionEmail = verifyAlertSessionToken(
    cookieStore.get(ALERT_SESSION_COOKIE_NAME)?.value
  );

  if (!sessionEmail) {
    return NextResponse.json(
      { error: "Verify your email first to manage alerts." },
      { status: 401 }
    );
  }

  const db = getDb();

  if ("all" in parsed.data) {
    const existing = await db
      .select({ tankId: subscriptions.tankId })
      .from(subscriptions)
      .where(eq(subscriptions.email, sessionEmail));

    await db
      .delete(subscriptions)
      .where(eq(subscriptions.email, sessionEmail));

    const uniqueTankIds = Array.from(new Set(existing.map((r) => r.tankId)));
    await Promise.all(uniqueTankIds.map((id) => syncTankWatchersCount(id)));
    if (uniqueTankIds.length > 0) {
      revalidateTag(CATALOG_CACHE_TAG);
    }

    const response = NextResponse.json({
      ok: true,
      removedCount: uniqueTankIds.length,
      remainingTankIds: [],
    });
    response.cookies.set({
      ...getSubscribedCookieOptions(),
      value: "",
    });
    return response;
  }

  const { tankId } = parsed.data;
  await db
    .delete(subscriptions)
    .where(
      and(eq(subscriptions.email, sessionEmail), eq(subscriptions.tankId, tankId))
    );

  const watchersCount = await syncTankWatchersCount(tankId);
  revalidateTag(CATALOG_CACHE_TAG);

  const remaining = await db
    .select({ tankId: subscriptions.tankId })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.email, sessionEmail),
        eq(subscriptions.verified, true)
      )
    );
  const remainingIds = remaining.map((r) => r.tankId);

  const response = NextResponse.json({
    ok: true,
    tankId,
    watchersCount,
    remainingTankIds: remainingIds,
  });
  response.cookies.set({
    ...getSubscribedCookieOptions(),
    value: serializeSubscribedCookie(remainingIds),
  });
  return response;
}
