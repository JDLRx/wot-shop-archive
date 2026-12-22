import { sanitizeNotificationError } from "@/lib/notification-error";
import crypto from "crypto";
import { and, count, eq } from "drizzle-orm";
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
import { getTankAcquisitionInfo, isUnachievableTank } from "@/lib/normalize";
import { syncTankWatchersCount } from "@/lib/queries";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  canonicalizeEmailForRateLimit,
  getClientIp,
  hashIdentifier,
} from "@/lib/security";
import {
  ALERT_SESSION_COOKIE_NAME,
  verifyAlertSessionToken,
} from "@/lib/session";

const SubscribeSchema = z.object({
  email: z
    .string()
    .trim()
    .email("Please enter a valid email address")
    .max(254)
    .optional(),
  tankId: z.coerce.number().int().positive(),
});

const RESEND_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_PER_EMAIL = 15;
const MAX_VERIFIED_PER_EMAIL = 60;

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

  const cookieStore = await cookies();
  const sessionEmail = verifyAlertSessionToken(
    cookieStore.get(ALERT_SESSION_COOKIE_NAME)?.value
  );

  const requestedEmail = parsed.data.email?.toLowerCase() ?? null;
  const isInstantSessionMode = Boolean(
    sessionEmail && (!requestedEmail || requestedEmail === sessionEmail)
  );
  const email = isInstantSessionMode ? sessionEmail! : requestedEmail;

  if (!email) {
    return NextResponse.json(
      { error: "Please enter a valid email address" },
      { status: 400 }
    );
  }

  if (!isInstantSessionMode && !isEmailConfigured()) {
    return NextResponse.json(
      { error: "Email delivery is not configured on this server." },
      { status: 503 }
    );
  }

  // Per-IP rate limit (higher burst allowed for verified 1-click toggles)
  const ipKey = hashIdentifier(
    isInstantSessionMode ? "sub:instant:ip" : "sub:ip",
    getClientIp(request)
  );
  const ipLimit = await checkRateLimit({
    key: ipKey,
    maxRequests: isInstantSessionMode ? 60 : 15,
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

  const { tankId } = parsed.data;
  const db = getDb();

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

  // Instant 1-click subscription for already-verified browser sessions (no second email needed!)
  if (isInstantSessionMode) {
    const now = new Date();
    if (!existing) {
      const [verifiedRow] = await db
        .select({ total: count() })
        .from(subscriptions)
        .where(
          and(eq(subscriptions.email, email), eq(subscriptions.verified, true))
        );
      if (Number(verifiedRow?.total ?? 0) >= MAX_VERIFIED_PER_EMAIL) {
        return NextResponse.json(
          {
            error: `You can watch up to ${MAX_VERIFIED_PER_EMAIL} tanks at once. Remove an older alert in Manage Alerts first.`,
          },
          { status: 400 }
        );
      }

      await db.insert(subscriptions).values({
        email,
        tankId,
        verified: true,
        verifiedAt: now,
        verifyToken: crypto.randomBytes(24).toString("hex"),
        unsubscribeToken: crypto.randomBytes(24).toString("hex"),
      });
    } else if (!existing.verified) {
      await db
        .update(subscriptions)
        .set({
          verified: true,
          verifiedAt: now,
          verifyToken: crypto.randomBytes(24).toString("hex"),
        })
        .where(eq(subscriptions.id, existing.id));
    }

    const watchersCount = await syncTankWatchersCount(tankId);

    const existingIds = parseSubscribedCookie(
      cookieStore.get(SUBSCRIBED_COOKIE_NAME)?.value
    );
    const mergedIds = new Set<number>([...existingIds, tankId]);

    const response = NextResponse.json({
      status: "subscribed_instant",
      tankId,
      tankName: tank.name,
      email,
      watchersCount,
      message: `Alert active for ${tank.name} (${email}).`,
    });
    response.cookies.set({
      ...getSubscribedCookieOptions(),
      value: serializeSubscribedCookie(mergedIds),
    });
    return response;
  }

  // Per-email rate limit (5 attempts per hour) canonicalized to block Gmail +alias/dot flooding
  const emailKey = hashIdentifier(
    "sub:email",
    canonicalizeEmailForRateLimit(email)
  );
  const emailLimit = await checkRateLimit({
    key: emailKey,
    maxRequests: 5,
    windowSeconds: 3600,
  });
  if (!emailLimit.allowed) {
    return NextResponse.json(
      {
        error:
          "Too many confirmation emails sent to this address. Please wait a bit.",
      },
      {
        status: 429,
        headers: { "Retry-After": String(emailLimit.retryAfterSeconds) },
      }
    );
  }

  // Uniform response to prevent email subscription enumeration
  const uniformResponse = NextResponse.json({
    status: "verification_sent",
    tankId,
    message: `If you aren't already subscribed, we've sent a confirmation link to your inbox for ${tank.name}.`,
  });

  if (existing?.verified) {
    return uniformResponse;
  }

  // Block sending additional confirmation emails while any confirmation for this email is still pending
  const pendingRows = await db
    .select({ lastVerificationSentAt: subscriptions.lastVerificationSentAt })
    .from(subscriptions)
    .where(
      and(eq(subscriptions.email, email), eq(subscriptions.verified, false))
    );

  const recentPending = pendingRows.find(
    (row) =>
      row.lastVerificationSentAt &&
      Date.now() - row.lastVerificationSentAt.getTime() < RESEND_COOLDOWN_MS
  );
  if (recentPending) {
    return NextResponse.json({
      status: "confirmation_pending",
      tankId,
      message:
        "Please confirm your email in your inbox first before activating more tanks.",
    });
  }

  // Cap total unverified pending subscriptions per email
  if (!existing && pendingRows.length >= MAX_PENDING_PER_EMAIL) {
    return NextResponse.json(
      {
        error:
          "Too many unconfirmed alerts for this email. Please confirm an existing email first.",
      },
      { status: 429 }
    );
  }

  const verifyToken = crypto.randomBytes(24).toString("hex");
  const unsubscribeToken =
    existing?.unsubscribeToken ?? crypto.randomBytes(24).toString("hex");
  const now = new Date();
  let insertedRowId: number | null = null;

  if (existing) {
    const [reserved] = await db
      .update(subscriptions)
      .set({ verifyToken, lastVerificationSentAt: now })
      .where(
        and(
          eq(subscriptions.id, existing.id),
          eq(subscriptions.verified, false),
          eq(subscriptions.verifyToken, existing.verifyToken)
        )
      )
      .returning({ id: subscriptions.id });
    if (!reserved) return uniformResponse;
  } else {
    const [inserted] = await db
      .insert(subscriptions)
      .values({
        email,
        tankId,
        verified: false,
        verifyToken,
        unsubscribeToken,
        lastVerificationSentAt: now,
      })
      .returning({ id: subscriptions.id });
    insertedRowId = inserted?.id ?? null;
  }

  try {
    await sendVerificationEmail({
      to: email,
      tankName: tank.name,
      tankTier: tank.tier,
      tankNation: tank.nation,
      tankType: tank.type,
      tankId: tank.tankId,
      tankBigIcon: tank.bigIcon,
      verifyToken,
      unsubscribeToken,
    });
  } catch (err) {
    // Roll back cooldown / token rotation on SMTP failure so the user can retry immediately
    // and any previously delivered confirmation link remains valid.
    try {
      const attemptId = existing?.id ?? insertedRowId;
      if (attemptId !== null) {
        const stillPending = and(
          eq(subscriptions.id, attemptId),
          eq(subscriptions.verified, false),
          eq(subscriptions.verifyToken, verifyToken)
        );
        if (existing) {
          await db.update(subscriptions).set({
            verifyToken: existing.verifyToken,
            lastVerificationSentAt: existing.lastVerificationSentAt,
          }).where(stillPending);
        } else {
          await db.delete(subscriptions).where(stillPending);
        }
      }
    } catch (rollbackErr) {
      console.error(
        "Failed rolling back pending subscription after SMTP error:",
        sanitizeNotificationError(rollbackErr)
      );
    }

    console.error(
      "Failed sending verification email:",
      sanitizeNotificationError(err)
    );
    return NextResponse.json(
      { error: "Could not send confirmation email. Please try again later." },
      { status: 500 }
    );
  }

  return uniformResponse;
}
