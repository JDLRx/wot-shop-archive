import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, isDatabaseConfigured, sales, tanks } from "@/db";
import { dispatchSaleNotifications } from "@/lib/notifications";
import { invalidateTankSales } from "@/lib/catalog-cache";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  getClientIp,
  hashIdentifier,
  sanitizeHttpUrl,
  verifyAdminSecret,
} from "@/lib/security";

const SafeHttpUrlSchema = z
  .string()
  .trim()
  .refine((val) => val === "" || sanitizeHttpUrl(val) !== null, {
    message: "Link must be a valid http:// or https:// URL",
  })
  .nullable()
  .optional();

const ManualSaleSchema = z.object({
  tankId: z.coerce.number().int().positive(),
  channel: z.enum([
    "premium_shop",
    "ingame_gold",
    "auction",
    "trade_in",
    "battle_pass",
    "loot_boxes",
    "event",
    "other",
  ]),
  priceAmount: z.coerce.number().positive().nullable().optional(),
  currency: z.enum(["EUR", "GOLD", "BONDS"]).nullable().optional(),
  priceLabel: z.string().trim().max(120).nullable().optional(),
  startsAt: z.string().min(1),
  endsAt: z.string().nullable().optional(),
  sourceUrl: SafeHttpUrlSchema,
  sourceTitle: z.string().trim().max(160).nullable().optional(),
  notes: z.string().trim().max(300).nullable().optional(),
  notifySubscribers: z.boolean().default(true),
});

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured." },
      { status: 503 }
    );
  }

  const ipKey = hashIdentifier("admin:sales", getClientIp(request));
  const limit = await checkRateLimit({
    key: ipKey,
    maxRequests: 30,
    windowSeconds: 900,
  });
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again later." },
      {
        status: 429,
        headers: { "Retry-After": String(limit.retryAfterSeconds) },
      }
    );
  }

  if (!verifyAdminSecret(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = ManualSaleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid sale payload" },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const startsAt = new Date(data.startsAt);
  const endsAt = data.endsAt ? new Date(data.endsAt) : null;

  if (Number.isNaN(startsAt.getTime())) {
    return NextResponse.json(
      { error: "Invalid startsAt date" },
      { status: 400 }
    );
  }
  if (endsAt && Number.isNaN(endsAt.getTime())) {
    return NextResponse.json({ error: "Invalid endsAt date" }, { status: 400 });
  }

  if (endsAt && endsAt < startsAt) {
    return NextResponse.json({ error: "End date cannot precede start date." }, { status: 400 });
  }

  const db = getDb();
  const [tank] = await db
    .select()
    .from(tanks)
    .where(eq(tanks.tankId, data.tankId))
    .limit(1);

  if (!tank) {
    return NextResponse.json({ error: "Tank not found" }, { status: 404 });
  }

  const computedPriceLabel =
    data.priceLabel ||
    (data.priceAmount && data.currency
      ? data.currency === "EUR"
        ? `€${data.priceAmount.toFixed(2)}`
        : `${data.priceAmount.toLocaleString("en-US")} ${data.currency}`
      : null);

  const safeSourceUrl = sanitizeHttpUrl(data.sourceUrl);

  const suppressedAt = data.notifySubscribers ? null : new Date();

  const [created] = await db
    .insert(sales)
    .values({
      tankId: data.tankId,
      channel: data.channel,
      priceAmount: data.priceAmount != null ? String(data.priceAmount) : null,
      currency: data.currency ?? null,
      priceLabel: computedPriceLabel,
      startsAt,
      endsAt,
      sourceType: "manual_admin",
      notifiedAt: suppressedAt,
      endingNotifiedAt: suppressedAt,
      sourceTitle: data.sourceTitle || `Manual offer (${tank.name})`,
      sourceUrl: safeSourceUrl,
      notes: data.notes || null,
    })
    .returning();

  let notifications = null;
  try {
    if (data.notifySubscribers && created) {
      notifications = await dispatchSaleNotifications(created.id);
    }
  } finally {
    if (created) invalidateTankSales([data.tankId]);
  }

  return NextResponse.json({
    sale: created,
    notifications,
  });
}
