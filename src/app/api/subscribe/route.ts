import crypto from "crypto";
import { and, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, isDatabaseConfigured, subscriptions, tanks } from "@/db";
import {
  getSubscribedCookieOptions,
  parseSubscribedCookie,
  serializeSubscribedCookie,
  SUBSCRIBED_COOKIE_NAME,
} from "@/lib/cookies";
import { isEmailConfigured, sendVerificationEmail } from "@/lib/email";

const SubscribeSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address").max(254),
  tankId: z.coerce.number().int().positive(),
});

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured yet." },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = SubscribeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 }
    );
  }

  const email = parsed.data.email.toLowerCase();
  const { tankId } = parsed.data;
  const db = getDb();

  const [tank] = await db
    .select()
    .from(tanks)
    .where(eq(tanks.tankId, tankId))
    .limit(1);

  if (!tank) {
    return NextResponse.json({ error: "Tank not found" }, { status: 404 });
  }

  const [existing] = await db
    .select()
    .from(subscriptions)
    .where(
      and(eq(subscriptions.email, email), eq(subscriptions.tankId, tankId))
    )
    .limit(1);

  if (existing?.verified) {
    const cookieStore = await cookies();
    const existingIds = parseSubscribedCookie(
      cookieStore.get(SUBSCRIBED_COOKIE_NAME)?.value
    );
    const merged = new Set([...existingIds, tankId]);

    const response = NextResponse.json({
      status: "already_subscribed",
      tankId,
      message: `You are already subscribed to alerts for ${tank.name}.`,
    });
    response.cookies.set({
      ...getSubscribedCookieOptions(),
      value: serializeSubscribedCookie(merged),
    });
    return response;
  }

  const verifyToken = crypto.randomBytes(24).toString("hex");
  const unsubscribeToken =
    existing?.unsubscribeToken ?? crypto.randomBytes(24).toString("hex");

  if (existing) {
    await db
      .update(subscriptions)
      .set({ verifyToken })
      .where(eq(subscriptions.id, existing.id));
  } else {
    await db.insert(subscriptions).values({
      email,
      tankId,
      verified: false,
      verifyToken,
      unsubscribeToken,
    });
  }

  if (!isEmailConfigured()) {
    return NextResponse.json({
      status: "pending_smtp",
      tankId,
      message:
        "Subscription saved, but SMTP email is not configured on this server yet.",
    });
  }

  try {
    await sendVerificationEmail({
      to: email,
      tankName: tank.name,
      tankTier: tank.tier,
      verifyToken,
      unsubscribeToken,
    });
  } catch (err) {
    console.error("Failed sending verification email:", err);
    return NextResponse.json(
      { error: "Could not send confirmation email. Please try again later." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    status: "verification_sent",
    tankId,
    message: `Confirmation email sent! Click the link in your inbox to activate alerts for ${tank.name}.`,
  });
}
