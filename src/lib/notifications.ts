import { and, asc, eq, gt, isNotNull, isNull, lte } from "drizzle-orm";
import {
  getDb,
  notificationLogs,
  sales,
  subscriptions,
  tanks,
  type NotificationType,
} from "@/db";
import {
  isEmailConfigured,
  sendSaleAlertEmail,
  sendSaleEndingSoonEmail,
} from "@/lib/email";
import { sanitizeNotificationError } from "@/lib/notification-error";
import {
  ENDING_SOON_WINDOW_MS,
  getEndingSoonWindowState,
  getSaleWindowState,
} from "@/lib/normalize";

export interface DispatchSummary {
  saleId: number;
  tankName: string;
  notificationType: NotificationType;
  attempted: number;
  sent: number;
  skippedAlreadySent: number;
  errors: number;
  deferredUpcoming?: boolean;
  deferredTooEarly?: boolean;
  suppressedExpired?: boolean;
  suppressedNotApplicable?: boolean;
}

export { sanitizeNotificationError } from "@/lib/notification-error";

function isForeignKeyViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; cause?: { code?: unknown } };
  return e.code === "23503" || e.cause?.code === "23503";
}

/**
 * Send initial "ON SALE NOW" email notifications to all verified subscribers for a given saleId.
 *
 * Concurrency & recovery guarantees:
 * - Only active sales (startsAt <= now <= effectiveEnd) dispatch "ON SALE NOW" emails.
 *   Upcoming sales stay pending (notifiedAt = null) until their start time; expired
 *   sales are suppressed and marked notifiedAt = now (and endingNotifiedAt = now).
 * - Uses an atomic insert-before-send claim on
 *   notification_logs(sale_id, subscription_id, notification_type)
 *   so concurrent workers cannot both send to the same subscriber.
 * - If SMTP fails with a caught error, the claim row is removed so the next scheduled
 *   run retries only the failed recipient(s).
 */
export async function dispatchSaleNotifications(
  saleId: number,
  now = new Date()
): Promise<DispatchSummary> {
  const db = getDb();

  const [saleRow] = await db
    .select({
      sale: sales,
      tank: tanks,
    })
    .from(sales)
    .innerJoin(tanks, eq(sales.tankId, tanks.tankId))
    .where(eq(sales.id, saleId))
    .limit(1);

  if (!saleRow) {
    throw new Error(`Sale #${saleId} not found`);
  }

  const { sale, tank } = saleRow;
  const windowState = getSaleWindowState(
    { startsAt: sale.startsAt, endsAt: sale.endsAt },
    now
  );

  // Future announcement: leave notifiedAt = null so the first run after startsAt sends it
  if (windowState === "upcoming") {
    return {
      saleId: sale.id,
      tankName: tank.name,
      notificationType: "sale_started",
      attempted: 0,
      sent: 0,
      skippedAlreadySent: 0,
      errors: 0,
      deferredUpcoming: true,
    };
  }

  // Expired sale: never send a stale "ON SALE NOW" alert
  if (windowState === "expired") {
    await db
      .update(sales)
      .set({
        notifiedAt: now,
        endingNotifiedAt: sale.endingNotifiedAt ?? now,
      })
      .where(eq(sales.id, sale.id));
    return {
      saleId: sale.id,
      tankName: tank.name,
      notificationType: "sale_started",
      attempted: 0,
      sent: 0,
      skippedAlreadySent: 0,
      errors: 0,
      suppressedExpired: true,
    };
  }

  const [subs, existingLogs] = await Promise.all([
    db
      .select()
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.tankId, sale.tankId),
          eq(subscriptions.verified, true)
        )
      ),
    db
      .select({ subscriptionId: notificationLogs.subscriptionId })
      .from(notificationLogs)
      .where(
        and(
          eq(notificationLogs.saleId, sale.id),
          eq(notificationLogs.notificationType, "sale_started")
        )
      ),
  ]);

  if (subs.length === 0) {
    await db
      .update(sales)
      .set({ notifiedAt: now })
      .where(eq(sales.id, sale.id));
    return {
      saleId: sale.id,
      tankName: tank.name,
      notificationType: "sale_started",
      attempted: 0,
      sent: 0,
      skippedAlreadySent: 0,
      errors: 0,
    };
  }

  const alreadySentIds = new Set(existingLogs.map((l) => l.subscriptionId));

  let sent = 0;
  let skippedAlreadySent = 0;
  let errors = 0;

  for (const sub of subs) {
    if (alreadySentIds.has(sub.id)) {
      skippedAlreadySent++;
      continue;
    }

    if (!isEmailConfigured()) {
      errors++;
      console.warn(
        `[notify] SMTP not configured; deferring alert for subscription #${sub.id} (sale #${sale.id}, ${tank.name})`
      );
      continue;
    }

    // Atomically claim delivery before calling SMTP so concurrent workers cannot double-send
    let claimed: Array<{ id: number }>;
    try {
      claimed = await db
        .insert(notificationLogs)
        .values({
          saleId: sale.id,
          subscriptionId: sub.id,
          notificationType: "sale_started",
          sentAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: notificationLogs.id });
    } catch (err) {
      if (isForeignKeyViolation(err)) {
        // Subscription was canceled/deleted concurrently mid-batch
        skippedAlreadySent++;
        continue;
      }
      throw err;
    }

    if (claimed.length === 0) {
      skippedAlreadySent++;
      continue;
    }

    try {
      await sendSaleAlertEmail({
        to: sub.email,
        tankName: tank.name,
        tankTier: tank.tier,
        tankNation: tank.nation,
        tankType: tank.type,
        tankId: tank.tankId,
        tankBigIcon: tank.bigIcon,
        channel: sale.channel,
        priceLabel: sale.priceLabel,
        startsAt: sale.startsAt,
        endsAt: sale.endsAt,
        sourceUrl: sale.sourceUrl,
        unsubscribeToken: sub.unsubscribeToken,
      });

      sent++;
    } catch (err) {
      errors++;
      // Release the claim so the next scheduled run retries only this failed recipient
      await db
        .delete(notificationLogs)
        .where(eq(notificationLogs.id, claimed[0].id));
      console.error(
        `[notify] Failed emailing subscription #${sub.id} for sale #${sale.id}:`,
        sanitizeNotificationError(err)
      );
    }
  }

  if (errors === 0) {
    await db
      .update(sales)
      .set({ notifiedAt: now })
      .where(eq(sales.id, sale.id));
  }

  return {
    saleId: sale.id,
    tankName: tank.name,
    notificationType: "sale_started",
    attempted: subs.length,
    sent,
    skippedAlreadySent,
    errors,
  };
}

/**
 * Send "ENDING SOON" reminder emails 24 hours before a sale ends.
 *
 * Guarantees:
 * - Only fires for active sales with an explicit endsAt, total duration > 24h,
 *   and <= 24h remaining before endsAt.
 * - Skips subscribers who already received an ending-soon email, who received
 *   the initial sale_started email inside the final 24h window (preventing
 *   back-to-back double emails on late discoveries), or whose initial
 *   sale_started email is still pending/retrying.
 * - Uses the same atomic claim-before-send + release-on-SMTP-error pattern on
 *   notification_logs(sale_id, subscription_id, 'ending_soon').
 */
export async function dispatchSaleEndingNotifications(
  saleId: number,
  now = new Date()
): Promise<DispatchSummary> {
  const db = getDb();

  const [saleRow] = await db
    .select({
      sale: sales,
      tank: tanks,
    })
    .from(sales)
    .innerJoin(tanks, eq(sales.tankId, tanks.tankId))
    .where(eq(sales.id, saleId))
    .limit(1);

  if (!saleRow) {
    throw new Error(`Sale #${saleId} not found`);
  }

  const { sale, tank } = saleRow;
  const endingState = getEndingSoonWindowState(
    { startsAt: sale.startsAt, endsAt: sale.endsAt },
    now
  );

  if (endingState === "too_early") {
    return {
      saleId: sale.id,
      tankName: tank.name,
      notificationType: "ending_soon",
      attempted: 0,
      sent: 0,
      skippedAlreadySent: 0,
      errors: 0,
      deferredTooEarly: true,
    };
  }

  if (endingState === "not_applicable") {
    await db
      .update(sales)
      .set({ endingNotifiedAt: sale.endingNotifiedAt ?? now })
      .where(eq(sales.id, sale.id));
    return {
      saleId: sale.id,
      tankName: tank.name,
      notificationType: "ending_soon",
      attempted: 0,
      sent: 0,
      skippedAlreadySent: 0,
      errors: 0,
      suppressedNotApplicable: true,
    };
  }

  if (endingState === "expired" || !sale.endsAt) {
    await db
      .update(sales)
      .set({ endingNotifiedAt: sale.endingNotifiedAt ?? now })
      .where(eq(sales.id, sale.id));
    return {
      saleId: sale.id,
      tankName: tank.name,
      notificationType: "ending_soon",
      attempted: 0,
      sent: 0,
      skippedAlreadySent: 0,
      errors: 0,
      suppressedExpired: true,
    };
  }

  const [subs, existingLogs] = await Promise.all([
    db
      .select()
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.tankId, sale.tankId),
          eq(subscriptions.verified, true)
        )
      ),
    db
      .select({
        subscriptionId: notificationLogs.subscriptionId,
        notificationType: notificationLogs.notificationType,
        sentAt: notificationLogs.sentAt,
      })
      .from(notificationLogs)
      .where(eq(notificationLogs.saleId, sale.id)),
  ]);

  if (subs.length === 0) {
    await db
      .update(sales)
      .set({ endingNotifiedAt: now })
      .where(eq(sales.id, sale.id));
    return {
      saleId: sale.id,
      tankName: tank.name,
      notificationType: "ending_soon",
      attempted: 0,
      sent: 0,
      skippedAlreadySent: 0,
      errors: 0,
    };
  }

  const alreadySentEndingIds = new Set<number>();
  const startSentAtBySubId = new Map<number, Date>();
  for (const log of existingLogs) {
    if (log.notificationType === "ending_soon") {
      alreadySentEndingIds.add(log.subscriptionId);
    } else if (log.notificationType === "sale_started") {
      startSentAtBySubId.set(log.subscriptionId, new Date(log.sentAt));
    }
  }

  const endsAt = sale.endsAt;
  const endMs = endsAt.getTime();
  let sent = 0;
  let skippedAlreadySent = 0;
  let errors = 0;

  for (const sub of subs) {
    if (alreadySentEndingIds.has(sub.id)) {
      skippedAlreadySent++;
      continue;
    }

    const startSentAt = startSentAtBySubId.get(sub.id);
    if (startSentAt && endMs - startSentAt.getTime() <= ENDING_SOON_WINDOW_MS) {
      skippedAlreadySent++;
      continue;
    }

    if (!startSentAt && sale.notifiedAt === null) {
      skippedAlreadySent++;
      continue;
    }

    if (!isEmailConfigured()) {
      errors++;
      console.warn(
        `[notify] SMTP not configured; deferring ending-soon reminder for subscription #${sub.id} (sale #${sale.id}, ${tank.name})`
      );
      continue;
    }

    let claimed: Array<{ id: number }>;
    try {
      claimed = await db
        .insert(notificationLogs)
        .values({
          saleId: sale.id,
          subscriptionId: sub.id,
          notificationType: "ending_soon",
          sentAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: notificationLogs.id });
    } catch (err) {
      if (isForeignKeyViolation(err)) {
        // Subscription was canceled/deleted concurrently mid-batch
        skippedAlreadySent++;
        continue;
      }
      throw err;
    }

    if (claimed.length === 0) {
      skippedAlreadySent++;
      continue;
    }

    try {
      await sendSaleEndingSoonEmail({
        to: sub.email,
        tankName: tank.name,
        tankTier: tank.tier,
        tankNation: tank.nation,
        tankType: tank.type,
        tankId: tank.tankId,
        tankBigIcon: tank.bigIcon,
        channel: sale.channel,
        priceLabel: sale.priceLabel,
        startsAt: sale.startsAt,
        endsAt,
        sourceUrl: sale.sourceUrl,
        unsubscribeToken: sub.unsubscribeToken,
        now,
      });

      sent++;
    } catch (err) {
      errors++;
      await db
        .delete(notificationLogs)
        .where(eq(notificationLogs.id, claimed[0].id));
      console.error(
        `[notify] Failed emailing ending-soon reminder to subscription #${sub.id} for sale #${sale.id}:`,
        sanitizeNotificationError(err)
      );
    }
  }

  if (errors === 0) {
    await db
      .update(sales)
      .set({ endingNotifiedAt: now })
      .where(eq(sales.id, sale.id));
  }

  return {
    saleId: sale.id,
    tankName: tank.name,
    notificationType: "ending_soon",
    attempted: subs.length,
    sent,
    skippedAlreadySent,
    errors,
  };
}

/**
 * Process all sales with pending notifications:
 * 1. Pending initial start notifications (notified_at IS NULL), including
 *    previously failed partial deliveries and newly started upcoming offers.
 * 2. Due 24-hour ending-soon reminders (ending_notified_at IS NULL with an
 *    active sale ending within 24 hours).
 * Runs independently of RSS results so failed emails and reminders always recover automatically.
 */
export async function dispatchPendingSaleNotifications(
  now = new Date()
): Promise<DispatchSummary[]> {
  const db = getDb();
  const pendingSales = await db
    .select({ id: sales.id })
    .from(sales)
    .where(isNull(sales.notifiedAt))
    .orderBy(asc(sales.startsAt), asc(sales.id));

  const results: DispatchSummary[] = [];
  for (const row of pendingSales) {
    results.push(await dispatchSaleNotifications(row.id, now));
  }

  const endingSoonCutoff = new Date(now.getTime() + ENDING_SOON_WINDOW_MS);
  const pendingEndingSales = await db
    .select({ id: sales.id })
    .from(sales)
    .where(
      and(
        isNull(sales.endingNotifiedAt),
        isNotNull(sales.endsAt),
        lte(sales.startsAt, now),
        gt(sales.endsAt, now),
        lte(sales.endsAt, endingSoonCutoff)
      )
    )
    .orderBy(asc(sales.endsAt), asc(sales.id));

  for (const row of pendingEndingSales) {
    results.push(await dispatchSaleEndingNotifications(row.id, now));
  }

  return results;
}
