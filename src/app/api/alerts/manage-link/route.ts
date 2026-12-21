import { sanitizeNotificationError } from "@/lib/notification-error";
import { count, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, isDatabaseConfigured, subscriptions } from "@/db";
import { isEmailConfigured, sendManageAlertsEmail } from "@/lib/email";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  canonicalizeEmailForRateLimit,
  getClientIp,
  hashIdentifier,
} from "@/lib/security";
import { createManageToken } from "@/lib/session";

const ManageLinkSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address").max(254),
});

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured yet." },
      { status: 503 }
    );
  }

  const ipKey = hashIdentifier("manage:ip", getClientIp(request));
  const ipLimit = await checkRateLimit({
    key: ipKey,
    maxRequests: 10,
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

  const parsed = ManageLinkSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid email address" },
      { status: 400 }
    );
  }

  const email = parsed.data.email.toLowerCase();

  const canonicalEmail = canonicalizeEmailForRateLimit(email);

  // Enforce a 10-minute cooldown per email so callers cannot spam multiple links in seconds
  const cooldownKey = hashIdentifier("manage:cooldown", canonicalEmail);
  const cooldownLimit = await checkRateLimit({
    key: cooldownKey,
    maxRequests: 1,
    windowSeconds: 600,
  });
  if (!cooldownLimit.allowed) {
    return NextResponse.json({
      ok: true,
      status: "cooldown",
      message:
        "A management link was already sent recently. Please check your inbox (including spam) before requesting another.",
    });
  }

  const emailKey = hashIdentifier("manage:email", canonicalEmail);
  const emailLimit = await checkRateLimit({
    key: emailKey,
    maxRequests: 3,
    windowSeconds: 3600,
  });
  if (!emailLimit.allowed) {
    return NextResponse.json(
      { error: "Too many management emails sent to this address. Please wait a bit." },
      {
        status: 429,
        headers: { "Retry-After": String(emailLimit.retryAfterSeconds) },
      }
    );
  }

  // Always return a uniform message so callers cannot probe which emails are registered
  const uniformResponse = NextResponse.json({
    ok: true,
    message:
      "If this email has any alerts on WoTAlerts, we've sent a secure Manage & Unsubscribe All link to your inbox.",
  });

  const db = getDb();
  const [row] = await db
    .select({ total: count() })
    .from(subscriptions)
    .where(eq(subscriptions.email, email));

  const activeCount = Number(row?.total ?? 0);
  if (activeCount === 0) {
    return uniformResponse;
  }

  if (!isEmailConfigured()) {
    return NextResponse.json(
      { error: "Email delivery is not configured on this server." },
      { status: 503 }
    );
  }

  const manageToken = createManageToken(email, "manage");
  const unsubscribeAllToken = createManageToken(email, "unsubscribe_all");
  if (!manageToken || !unsubscribeAllToken) {
    return NextResponse.json(
      { error: "Could not create management link." },
      { status: 500 }
    );
  }

  try {
    await sendManageAlertsEmail({
      to: email,
      activeCount,
      manageToken,
      unsubscribeAllToken,
    });
  } catch (err) {
    console.error("Failed sending manage alerts email:", sanitizeNotificationError(err));
    return NextResponse.json(
      { error: "Could not send email. Please try again later." },
      { status: 500 }
    );
  }

  return uniformResponse;
}
