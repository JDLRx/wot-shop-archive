import { and, asc, eq, isNull } from "drizzle-orm";
import {
  getDb,
  notificationLogs,
  sales,
  subscriptions,
  tanks,
} from "@/db";
import {
  getEmailDeliveryMode,
  getEmailRedirectTo,
  isEmailConfigured,
  sendSaleAlertEmail,
} from "@/lib/email";
import { sanitizeNotificationError } from "@/lib/notification-error";
import { getSaleWindowState } from "@/lib/normalize";

export interface DispatchSummary {
  saleId: number;
  tankName: string;
  attempted: number;
  sent: number;
  skippedAlreadySent: number;
  errors: number;
  deferredUpcoming?: boolean;
  suppressedExpired?: boolean;
  suppressedDisabled?: boolean;
}

export { sanitizeNotificationError } from "@/lib/notification-error";

/**
 * Send email notifications to all verified subscribers for a given saleId.
 *
 * Concurrency & recovery guarantees:
 * - Only active sales (startsAt <= now <= effectiveEnd) dispatch "ON SALE NOW" emails.
 *   Upcoming sales stay pending (notifiedAt = null) until their start time; expired
 *   sales are suppressed and marked notifiedAt = now.
 * - Uses an atomic insert-before-send claim on notification_logs(sale_id, subscription_id)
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
      .set({ notifiedAt: now })
      .where(eq(sales.id, sale.id));
    return {
      saleId: sale.id,
      tankName: tank.name,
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
      .where(eq(notificationLogs.saleId, sale.id)),
  ]);

  if (subs.length === 0) {
    await db
      .update(sales)
      .set({ notifiedAt: now })
      .where(eq(sales.id, sale.id));
    return {
      saleId: sale.id,
      tankName: tank.name,
      attempted: 0,
      sent: 0,
      skippedAlreadySent: 0,
      errors: 0,
    };
  }

  const alreadySentIds = new Set(existingLogs.map((l) => l.subscriptionId));
  const deliveryMode = getEmailDeliveryMode();

  if (deliveryMode === "disabled") {
    console.warn(
      `[notify] EMAIL_DELIVERY_MODE=disabled; suppressing ${subs.length} alert(s) for sale #${sale.id} (${tank.name})`
    );
    return {
      saleId: sale.id,
      tankName: tank.name,
      attempted: 0,
      sent: 0,
      skippedAlreadySent: alreadySentIds.size,
      errors: 0,
      suppressedDisabled: true,
    };
  }

  if (deliveryMode === "redirect" && !getEmailRedirectTo()) {
    console.error(
      `[notify] EMAIL_DELIVERY_MODE=redirect requires a valid EMAIL_REDIRECT_TO; refusing to dispatch sale #${sale.id} (${tank.name})`
    );
    return {
      saleId: sale.id,
      tankName: tank.name,
      attempted: subs.length,
      sent: 0,
      skippedAlreadySent: alreadySentIds.size,
      errors: subs.length,
    };
  }

  let sent = 0;
  let skippedAlreadySent = 0;
  let errors = 0;

  for (const sub of subs) {
    if (alreadySentIds.has(sub.id)) {
      skippedAlreadySent++;
      continue;
    }

    // In shadow redirect mode, send at most 1 sample alert per sale to the test inbox
    // so a cloned production DB with many subscribers does not flood the inbox or SMTP quota.
    if (deliveryMode === "redirect" && sent >= 1) {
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
    const claimed = await db
      .insert(notificationLogs)
      .values({
        saleId: sale.id,
        subscriptionId: sub.id,
      })
      .onConflictDoNothing()
      .returning({ id: notificationLogs.id });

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
    attempted: subs.length,
    sent,
    skippedAlreadySent,
    errors,
  };
}

/**
 * Process all sales with pending notifications (notified_at IS NULL), including
 * previously failed partial deliveries and newly started upcoming offers.
 * Runs independently of RSS results so failed emails always recover automatically.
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
  return results;
}
