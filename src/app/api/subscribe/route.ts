import crypto from "crypto";
import { and, count, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, isDatabaseConfigured, subscriptions, tanks } from "@/db";
import { isEmailConfigured, sendVerificationEmail } from "@/lib/email";
import { getTankAcquisitionInfo, isUnachievableTank } from "@/lib/normalize";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  canonicalizeEmailForRateLimit,
  getClientIp,
  hashIdentifier,
} from "@/lib/security";

const SubscribeSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address").max(254),
  tankId: z.coerce.number().int().positive(),
});

const RESEND_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_PER_EMAIL = 15;

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured yet." },
      { status: 503 }
    );
  }

  // Per-IP rate limit (15 subscription attempts per hour)
  const ipKey = hashIdentifier("sub:ip", getClientIp(request));
  const ipLimit = await checkRateLimit({
    key: ipKey,
    maxRequests: 15,
    windowSeconds: 3600,
  });
  if (!ipLimit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again later." },
      {
        status: 429,
        headers: { "Retry-After": String(ipLimit.retryAfterSeconds) },
      }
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

  // Per-email rate limit (10 attempts per hour) canonicalized to block Gmail +alias/dot flooding
  const emailKey = hashIdentifier(
    "sub:email",
    canonicalizeEmailForRateLimit(email)
  );
  const emailLimit = await checkRateLimit({
    key: emailKey,
    maxRequests: 10,
    windowSeconds: 3600,
  });
  if (!emailLimit.allowed) {
    return NextResponse.json(
      { error: "Too many confirmation emails sent to this address. Please wait a bit." },
      {
        status: 429,
        headers: { "Retry-After": String(emailLimit.retryAfterSeconds) },
      }
    );
  }

  const [tank] = await db
    .select()
    .from(tanks)
    .where(eq(tanks.tankId, tankId))
    .limit(1);

  if (!tank || isUnachievableTank(tank.tankId, tank.name)) {
    return NextResponse.json({ error: "Tank not found" }, { status: 404 });
  }

  const acquisition = getTankAcquisitionInfo(tank.tankId);
  if (acquisition?.disableAlerts) {
    return NextResponse.json(
      { error: acquisition.disabledReason },
      { status: 400 }
    );
  }

  const [existing] = await db
    .select()
    .from(subscriptions)
    .where(
      and(eq(subscriptions.email, email), eq(subscriptions.tankId, tankId))
    )
    .limit(1);

  // Uniform response to prevent email subscription enumeration
  const uniformResponse = NextResponse.json({
    status: "verification_sent",
    tankId,
    message: `If you aren't already subscribed, we've sent a confirmation link to your inbox for ${tank.name}.`,
  });

  if (existing?.verified) {
    return uniformResponse;
  }

  // Enforce 10-minute resend cooldown for an already-pending (email, tankId)
  if (
    existing?.lastVerificationSentAt &&
    Date.now() - existing.lastVerificationSentAt.getTime() < RESEND_COOLDOWN_MS
  ) {
    return uniformResponse;
  }

  // Cap total unverified pending subscriptions per email
  if (!existing) {
    const [pendingRow] = await db
      .select({ total: count() })
      .from(subscriptions)
      .where(
        and(eq(subscriptions.email, email), eq(subscriptions.verified, false))
      );
    if (Number(pendingRow?.total ?? 0) >= MAX_PENDING_PER_EMAIL) {
      return NextResponse.json(
        {
          error:
            "Too many unconfirmed alerts for this email. Please confirm an existing email first.",
        },
        { status: 429 }
      );
    }
  }

  const verifyToken = crypto.randomBytes(24).toString("hex");
  const unsubscribeToken =
    existing?.unsubscribeToken ?? crypto.randomBytes(24).toString("hex");
  const now = new Date();

  if (existing) {
    await db
      .update(subscriptions)
      .set({ verifyToken, lastVerificationSentAt: now })
      .where(eq(subscriptions.id, existing.id));
  } else {
    await db.insert(subscriptions).values({
      email,
      tankId,
      verified: false,
      verifyToken,
      unsubscribeToken,
      lastVerificationSentAt: now,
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
      tankNation: tank.nation,
      tankType: tank.type,
      tankBigIcon: tank.bigIcon,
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

  return uniformResponse;
}
