import { and, eq } from "drizzle-orm";
import {
  getDb,
  notificationLogs,
  sales,
  subscriptions,
  tanks,
} from "@/db";
import { isEmailConfigured, sendSaleAlertEmail } from "@/lib/email";

export interface DispatchSummary {
  saleId: number;
  tankName: string;
  attempted: number;
  sent: number;
  skippedAlreadySent: number;
  errors: number;
}

/**
 * Send email notifications to all verified subscribers for a given saleId.
 * Uses notification_logs unique index (sale_id, subscription_id) to guarantee
 * no subscriber ever receives a duplicate alert for the same sale.
 */
export async function dispatchSaleNotifications(
  saleId: number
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

  // Fetch subscribers and existing delivery logs in parallel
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
      .set({ notifiedAt: new Date() })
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

  let sent = 0;
  let skippedAlreadySent = 0;
  let errors = 0;

  for (const sub of subs) {
    if (alreadySentIds.has(sub.id)) {
      skippedAlreadySent++;
      continue;
    }

    if (!isEmailConfigured()) {
      console.warn(
        `[notify] SMTP not configured; skipping alert to ${sub.email} for ${tank.name}`
      );
      continue;
    }

    try {
      await sendSaleAlertEmail({
        to: sub.email,
        tankName: tank.name,
        tankTier: tank.tier,
        tankNation: tank.nation,
        tankType: tank.type,
        tankBigIcon: tank.bigIcon,
        channel: sale.channel,
        priceLabel: sale.priceLabel,
        startsAt: sale.startsAt,
        endsAt: sale.endsAt,
        sourceUrl: sale.sourceUrl,
        unsubscribeToken: sub.unsubscribeToken,
      });

      await db
        .insert(notificationLogs)
        .values({
          saleId: sale.id,
          subscriptionId: sub.id,
        })
        .onConflictDoNothing();

      sent++;
    } catch (err) {
      errors++;
      console.error(
        `[notify] Failed emailing ${sub.email} for sale #${sale.id}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  if (errors === 0 && (sent > 0 || subs.length === 0)) {
    await db
      .update(sales)
      .set({ notifiedAt: new Date() })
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
