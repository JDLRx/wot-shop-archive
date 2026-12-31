import {
  pgTable,
  serial,
  integer,
  text,
  boolean,
  timestamp,
  numeric,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const tanks = pgTable(
  "tanks",
  {
    tankId: integer("tank_id").primaryKey(),
    name: text("name").notNull(),
    shortName: text("short_name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    tier: integer("tier").notNull(),
    nation: text("nation").notNull(),
    type: text("type").notNull(),
    isPremium: boolean("is_premium").notNull().default(false),
    isGift: boolean("is_gift").notNull().default(false),
    priceGold: integer("price_gold"),
    bigIcon: text("big_icon"),
    contourIcon: text("contour_icon"),
    watchersCount: integer("watchers_count").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("tanks_normalized_name_idx").on(table.normalizedName),
    index("tanks_is_premium_idx").on(table.isPremium),
    index("tanks_tier_idx").on(table.tier),
    index("tanks_nation_idx").on(table.nation),
    index("tanks_watchers_count_idx").on(table.watchersCount),
  ]
);

export const sales = pgTable(
  "sales",
  {
    id: serial("id").primaryKey(),
    tankId: integer("tank_id")
      .notNull()
      .references(() => tanks.tankId, { onDelete: "cascade" }),
    channel: text("channel").notNull().default("premium_shop"),
    priceAmount: numeric("price_amount", { precision: 10, scale: 2 }),
    currency: text("currency"),
    priceLabel: text("price_label"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    sourceType: text("source_type").notNull().default("rss_auto"),
    sourceTitle: text("source_title"),
    sourceUrl: text("source_url"),
    notes: text("notes"),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    endingNotifiedAt: timestamp("ending_notified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("sales_tank_starts_idx").on(table.tankId, table.startsAt),
    index("sales_ending_notified_ends_idx").on(
      table.endingNotifiedAt,
      table.endsAt
    ),
    uniqueIndex("sales_tank_source_url_uidx").on(table.tankId, table.sourceUrl),
  ]
);

export const processedArticles = pgTable("processed_articles", {
  url: text("url").notNull().primaryKey(),
  title: text("title").notNull(),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  status: text("status").notNull(),
  matchedTankCount: integer("matched_tank_count").notNull().default(0),
  extractor: text("extractor").notNull(),
  rawSummary: text("raw_summary"),
  processedAt: timestamp("processed_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: serial("id").primaryKey(),
    email: text("email").notNull(),
    tankId: integer("tank_id")
      .notNull()
      .references(() => tanks.tankId, { onDelete: "cascade" }),
    verified: boolean("verified").notNull().default(false),
    verifyToken: text("verify_token").notNull().unique(),
    unsubscribeToken: text("unsubscribe_token").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    lastVerificationSentAt: timestamp("last_verification_sent_at", {
      withTimezone: true,
    }),
  },
  (table) => [
    uniqueIndex("subscriptions_email_tank_uidx").on(table.email, table.tankId),
    index("subscriptions_tank_verified_idx").on(table.tankId, table.verified),
  ]
);

export const NOTIFICATION_TYPES = ["sale_started", "ending_soon"] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const notificationLogs = pgTable(
  "notification_logs",
  {
    id: serial("id").primaryKey(),
    saleId: integer("sale_id")
      .notNull()
      .references(() => sales.id, { onDelete: "cascade" }),
    subscriptionId: integer("subscription_id")
      .notNull()
      .references(() => subscriptions.id, { onDelete: "cascade" }),
    notificationType: text("notification_type")
      .notNull()
      .default("sale_started"),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("notification_logs_sale_sub_type_uidx").on(
      table.saleId,
      table.subscriptionId,
      table.notificationType
    ),
  ]
);

export const rateLimits = pgTable("rate_limits", {
  key: text("key").notNull().primaryKey(),
  count: integer("count").notNull().default(1),
  windowStart: timestamp("window_start", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const syncStatus = pgTable("sync_status", {
  key: text("key").notNull().primaryKey(),
  lastRunAt: timestamp("last_run_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  summary: text("summary"),
});

export type Tank = typeof tanks.$inferSelect;
export type NewTank = typeof tanks.$inferInsert;
export type Sale = typeof sales.$inferSelect;
export type NewSale = typeof sales.$inferInsert;
export type Subscription = typeof subscriptions.$inferSelect;
export type ProcessedArticle = typeof processedArticles.$inferSelect;
