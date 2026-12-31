import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pg-proxy";
import {
  ENDING_SOON_WINDOW_MS,
  getEndingSoonWindowState,
} from "@/lib/normalize";
import {
  dispatchPendingSaleNotifications,
  dispatchSaleEndingNotifications,
  dispatchSaleNotifications,
} from "@/lib/notifications";
import { sendSaleEndingSoonEmail } from "@/lib/email";

const mocks = vi.hoisted(() => ({
  db: vi.fn(),
  sendMail: vi.fn(),
}));

vi.mock("@/db", async () => ({
  ...(await import("@/db/schema")),
  isDatabaseConfigured: () => true,
  getDb: mocks.db,
}));

vi.mock("nodemailer", () => ({
  default: {
    createTransport: () => ({ sendMail: mocks.sendMail }),
  },
}));

interface FakeSale {
  id: number;
  tankId: number;
  channel: string;
  priceAmount: string | null;
  currency: string | null;
  priceLabel: string | null;
  startsAt: Date;
  endsAt: Date | null;
  sourceType: string;
  sourceTitle: string | null;
  sourceUrl: string | null;
  notes: string | null;
  notifiedAt: Date | null;
  endingNotifiedAt: Date | null;
  createdAt: Date;
}

interface FakeSub {
  id: number;
  email: string;
  tankId: number;
  verified: boolean;
  verifyToken: string;
  unsubscribeToken: string;
  createdAt: Date;
  verifiedAt: Date | null;
  lastVerificationSentAt: Date | null;
}

interface FakeLog {
  id: number;
  saleId: number;
  subscriptionId: number;
  notificationType: string;
  sentAt: Date;
}

const TANK_ROW = [
  1,
  "Lowe",
  "Lowe",
  "lowe",
  8,
  "germany",
  "heavyTank",
  true,
  false,
  11200,
  null,
  null,
  2,
  "2026-12-01T00:00:00.000Z",
];

function saleToRow(s: FakeSale): unknown[] {
  return [
    s.id,
    s.tankId,
    s.channel,
    s.priceAmount,
    s.currency,
    s.priceLabel,
    s.startsAt.toISOString(),
    s.endsAt ? s.endsAt.toISOString() : null,
    s.sourceType,
    s.sourceTitle,
    s.sourceUrl,
    s.notes,
    s.notifiedAt ? s.notifiedAt.toISOString() : null,
    s.endingNotifiedAt ? s.endingNotifiedAt.toISOString() : null,
    s.createdAt.toISOString(),
  ];
}

function subToRow(s: FakeSub): unknown[] {
  return [
    s.id,
    s.email,
    s.tankId,
    s.verified,
    s.verifyToken,
    s.unsubscribeToken,
    s.createdAt.toISOString(),
    s.verifiedAt ? s.verifiedAt.toISOString() : null,
    s.lastVerificationSentAt ? s.lastVerificationSentAt.toISOString() : null,
  ];
}

/**
 * Stateful in-memory Drizzle pg-proxy harness for notifications.ts queries.
 * Enforces unique (sale_id, subscription_id, notification_type) claims and
 * tracks sales.notified_at / sales.ending_notified_at mutations.
 */
function createFakeNotificationDb(initial: {
  sales: FakeSale[];
  subs: FakeSub[];
  logs?: FakeLog[];
  simulateConflictFor?: (saleId: number, subId: number, type: string) => boolean;
}) {
  const salesStore = initial.sales.map((s) => ({ ...s }));
  const subsStore = initial.subs.map((s) => ({ ...s }));
  const logsStore: FakeLog[] = (initial.logs ?? []).map((l) => ({ ...l }));
  let nextLogId = Math.max(0, ...logsStore.map((l) => l.id)) + 1;

  const db = drizzle(async (sql, args) => {
    // 1. Pending start notifications: select id from sales where notified_at is null
    if (
      sql.startsWith('select "id" from "sales"') &&
      sql.includes('"notified_at" is null')
    ) {
      const pending = salesStore
        .filter((s) => s.notifiedAt === null)
        .sort(
          (a, b) =>
            a.startsAt.getTime() - b.startsAt.getTime() || a.id - b.id
        );
      return { rows: pending.map((s) => [s.id]) };
    }

    // 2. Pending ending-soon notifications:
    // select id from sales where ending_notified_at is null and ends_at is not null and starts_at <= $1 and ends_at > $2 and ends_at <= $3
    if (
      sql.startsWith('select "id" from "sales"') &&
      sql.includes('"ending_notified_at" is null')
    ) {
      const nowMs = new Date(args[0] as string).getTime();
      const gtMs = new Date(args[1] as string).getTime();
      const cutoffMs = new Date(args[2] as string).getTime();
      const pending = salesStore
        .filter(
          (s) =>
            s.endingNotifiedAt === null &&
            s.endsAt !== null &&
            s.startsAt.getTime() <= nowMs &&
            s.endsAt.getTime() > gtMs &&
            s.endsAt.getTime() <= cutoffMs
        )
        .sort(
          (a, b) =>
            a.endsAt!.getTime() - b.endsAt!.getTime() || a.id - b.id
        );
      return { rows: pending.map((s) => [s.id]) };
    }

    // 3. Join sale + tank by sale.id
    if (sql.includes('from "sales" inner join "tanks"')) {
      const saleId = args[0] as number;
      const sale = salesStore.find((s) => s.id === saleId);
      if (!sale) return { rows: [] };
      return { rows: [[...saleToRow(sale), ...TANK_ROW]] };
    }

    // 4. Verified subscriptions for tank
    if (sql.includes('from "subscriptions"')) {
      const tankId = args[0] as number;
      const verified = args[1] as boolean;
      return {
        rows: subsStore
          .filter((s) => s.tankId === tankId && s.verified === verified)
          .map(subToRow),
      };
    }

    // 5. Existing notification_logs
    if (sql.startsWith("select ") && sql.includes('from "notification_logs"')) {
      const saleId = args[0] as number;
      if (sql.includes('"notification_type" =')) {
        const type = args[1] as string;
        return {
          rows: logsStore
            .filter(
              (l) => l.saleId === saleId && l.notificationType === type
            )
            .map((l) => [l.subscriptionId]),
        };
      }
      return {
        rows: logsStore
          .filter((l) => l.saleId === saleId)
          .map((l) => [
            l.subscriptionId,
            l.notificationType,
            l.sentAt.toISOString(),
          ]),
      };
    }

    // 6. Atomic claim insert into notification_logs
    if (sql.startsWith('insert into "notification_logs"')) {
      const [saleId, subscriptionId, notificationType, sentAtRaw] = args as [
        number,
        number,
        string,
        string,
      ];
      if (
        initial.simulateConflictFor?.(saleId, subscriptionId, notificationType)
      ) {
        return { rows: [] };
      }
      const exists = logsStore.some(
        (l) =>
          l.saleId === saleId &&
          l.subscriptionId === subscriptionId &&
          l.notificationType === notificationType
      );
      if (exists) return { rows: [] };
      const id = nextLogId++;
      logsStore.push({
        id,
        saleId,
        subscriptionId,
        notificationType,
        sentAt: new Date(sentAtRaw),
      });
      return { rows: [[id]] };
    }

    // 7. Release failed claim from notification_logs
    if (sql.startsWith('delete from "notification_logs"')) {
      const id = args[0] as number;
      const idx = logsStore.findIndex((l) => l.id === id);
      if (idx !== -1) logsStore.splice(idx, 1);
      return { rows: [] };
    }

    // 8. Update sales.notified_at / sales.ending_notified_at
    if (sql.startsWith('update "sales" set')) {
      const saleId = args.at(-1) as number;
      const sale = salesStore.find((s) => s.id === saleId);
      if (sale) {
        const setPart = sql.slice(
          sql.indexOf(" set ") + 5,
          sql.indexOf(" where ")
        );
        const assignments = setPart.split(",").map((part) => part.trim());
        assignments.forEach((assign, idx) => {
          const val = args[idx] ? new Date(args[idx] as string) : null;
          if (assign.startsWith('"notified_at"')) sale.notifiedAt = val;
          if (assign.startsWith('"ending_notified_at"')) {
            sale.endingNotifiedAt = val;
          }
        });
      }
      return { rows: [] };
    }

    throw new Error(`Unhandled SQL in fake notification DB: ${sql}`);
  });

  return { db, salesStore, subsStore, logsStore };
}

function makeSale(overrides: Partial<FakeSale> = {}): FakeSale {
  return {
    id: 10,
    tankId: 1,
    channel: "premium_shop",
    priceAmount: "34.99",
    currency: "EUR",
    priceLabel: "€34.99",
    startsAt: new Date("2026-12-20T06:00:00Z"),
    endsAt: new Date("2026-12-27T06:00:00Z"),
    sourceType: "rss_auto",
    sourceTitle: "Lowe offer",
    sourceUrl: "https://worldoftanks.eu/en/news/specials/lowe/",
    notes: null,
    notifiedAt: null,
    endingNotifiedAt: null,
    createdAt: new Date("2026-12-20T06:00:00Z"),
    ...overrides,
  };
}

function makeSub(id: number, email: string): FakeSub {
  return {
    id,
    email,
    tankId: 1,
    verified: true,
    verifyToken: `verify-${id}`,
    unsubscribeToken: `unsub-${id}`,
    createdAt: new Date("2026-12-01T00:00:00Z"),
    verifiedAt: new Date("2026-12-01T00:05:00Z"),
    lastVerificationSentAt: new Date("2026-12-01T00:00:00Z"),
  };
}

beforeEach(() => {
  vi.stubEnv("SMTP_USER", "alerts@wotalerts.com");
  vi.stubEnv("SMTP_PASS", "app-password");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://wotalerts.com");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  mocks.sendMail.mockResolvedValue({});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

describe("getEndingSoonWindowState", () => {
  const start = "2026-12-20T06:00:00Z";
  const end = "2026-12-27T06:00:00Z";

  it("classifies unknown-end, short, upcoming, too-early, due, and expired sales", () => {
    expect(
      getEndingSoonWindowState(
        { startsAt: start, endsAt: null },
        new Date("2026-12-26T12:00:00Z")
      )
    ).toBe("not_applicable");

    // 24-hour flash sale is not eligible for a separate 24h ending reminder
    expect(
      getEndingSoonWindowState(
        { startsAt: start, endsAt: "2026-12-21T06:00:00Z" },
        new Date("2026-12-20T12:00:00Z")
      )
    ).toBe("not_applicable");

    // Upcoming sale (>24h total)
    expect(
      getEndingSoonWindowState(
        { startsAt: start, endsAt: end },
        new Date("2026-12-19T06:00:00Z")
      )
    ).toBe("too_early");

    // 24h + 1ms before end
    expect(
      getEndingSoonWindowState(
        { startsAt: start, endsAt: end },
        new Date(new Date(end).getTime() - ENDING_SOON_WINDOW_MS - 1)
      )
    ).toBe("too_early");

    // Exactly 24h before end
    expect(
      getEndingSoonWindowState(
        { startsAt: start, endsAt: end },
        new Date("2026-12-26T06:00:00Z")
      )
    ).toBe("due");

    // 2 hours before end
    expect(
      getEndingSoonWindowState(
        { startsAt: start, endsAt: end },
        new Date("2026-12-27T04:00:00Z")
      )
    ).toBe("due");

    // At exact end time -> expired
    expect(
      getEndingSoonWindowState(
        { startsAt: start, endsAt: end },
        new Date(end)
      )
    ).toBe("expired");
  });
});

describe("sendSaleEndingSoonEmail", () => {
  it("renders urgent ending-soon copy, accurate remaining time, headers, and safe links", async () => {
    await sendSaleEndingSoonEmail({
      to: "commander@example.org",
      tankName: "Lowe <Test>",
      tankTier: 8,
      tankNation: "germany",
      tankType: "heavyTank",
      tankId: 1,
      tankBigIcon: null,
      channel: "premium_shop",
      priceLabel: "€34.99",
      startsAt: new Date("2026-12-20T06:00:00Z"),
      endsAt: new Date("2026-12-27T06:00:00Z"),
      sourceUrl: "javascript:alert(1)",
      unsubscribeToken: "unsub-token-123",
      now: new Date("2026-12-26T06:17:00Z"),
    });

    expect(mocks.sendMail).toHaveBeenCalledOnce();
    const msg = mocks.sendMail.mock.calls[0][0];
    expect(msg.subject).toBe(
      "Ending soon: Tier VIII Lowe <Test> (~24h left, WoT EU) — WoTAlerts"
    );
    expect(msg.text).toContain("about 24 hours");
    expect(msg.text).toContain("Details: https://wotalerts.com");
    expect(msg.html).toContain("ENDING SOON");
    expect(msg.html).toContain("Lowe &lt;Test&gt;");
    expect(msg.html).not.toContain("javascript:alert");
    expect(msg.headers).toMatchObject({
      "List-Unsubscribe":
        "<https://wotalerts.com/api/unsubscribe?token=unsub-token-123>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      "Auto-Submitted": "auto-generated",
    });
  });

  it("formats loot boxes and sub-hour remaining time cleanly", async () => {
    await sendSaleEndingSoonEmail({
      to: "commander@example.org",
      tankName: "BZ-176",
      tankTier: 8,
      tankId: 2,
      channel: "loot_boxes",
      priceLabel: null,
      startsAt: new Date("2026-12-20T06:00:00Z"),
      endsAt: new Date("2026-12-27T06:00:00Z"),
      sourceUrl: "https://worldoftanks.eu/en/news/specials/boxes/",
      unsubscribeToken: "tok",
      now: new Date("2026-12-27T05:25:00Z"),
    });

    const msg = mocks.sendMail.mock.calls[0][0];
    expect(msg.subject).toContain("Loot Boxes ending soon:");
    expect(msg.subject).toContain("< 1h left");
    expect(msg.text).toContain("less than 1 hour");
  });
});

describe("sale_started and ending_soon delivery guarantees", () => {
  it("sends initial sale email on start and a second ending-soon email 24h before end", async () => {
    const fake = createFakeNotificationDb({
      sales: [makeSale()],
      subs: [makeSub(1, "alice@example.org")],
    });
    mocks.db.mockReturnValue(fake.db);

    // Day 1 (start): sends sale_started only
    const day1 = new Date("2026-12-20T06:17:00Z");
    const run1 = await dispatchPendingSaleNotifications(day1);
    expect(run1).toHaveLength(1);
    expect(run1[0]).toMatchObject({
      saleId: 10,
      notificationType: "sale_started",
      sent: 1,
      errors: 0,
    });
    expect(fake.salesStore[0].notifiedAt).toEqual(day1);
    expect(fake.salesStore[0].endingNotifiedAt).toBeNull();
    expect(mocks.sendMail.mock.calls[0][0].subject).toContain("On sale now:");

    // Day 5 (48h left): nothing pending
    const day5 = new Date("2026-12-25T06:17:00Z");
    const run2 = await dispatchPendingSaleNotifications(day5);
    expect(run2).toHaveLength(0);
    expect(mocks.sendMail).toHaveBeenCalledTimes(1);

    // Day 6 (23h 43m left): sends ending_soon
    const day6 = new Date("2026-12-26T06:17:00Z");
    const run3 = await dispatchPendingSaleNotifications(day6);
    expect(run3).toHaveLength(1);
    expect(run3[0]).toMatchObject({
      saleId: 10,
      notificationType: "ending_soon",
      sent: 1,
      errors: 0,
    });
    expect(fake.salesStore[0].endingNotifiedAt).toEqual(day6);
    expect(mocks.sendMail).toHaveBeenCalledTimes(2);
    expect(mocks.sendMail.mock.calls[1][0].subject).toContain("Ending soon:");

    // Day 6 + 2h: already notified for both, nothing sent
    const run4 = await dispatchPendingSaleNotifications(
      new Date("2026-12-26T08:17:00Z")
    );
    expect(run4).toHaveLength(0);
    expect(mocks.sendMail).toHaveBeenCalledTimes(2);
    expect(fake.logsStore.map((l) => l.notificationType)).toEqual([
      "sale_started",
      "ending_soon",
    ]);
  });

  it("recovers partial SMTP failure on ending_soon without duplicating succeeded recipients", async () => {
    const startSent = new Date("2026-12-20T06:17:00Z");
    const fake = createFakeNotificationDb({
      sales: [makeSale({ notifiedAt: startSent })],
      subs: [makeSub(1, "ok@example.org"), makeSub(2, "retry@example.org")],
      logs: [
        {
          id: 1,
          saleId: 10,
          subscriptionId: 1,
          notificationType: "sale_started",
          sentAt: startSent,
        },
        {
          id: 2,
          saleId: 10,
          subscriptionId: 2,
          notificationType: "sale_started",
          sentAt: startSent,
        },
      ],
    });
    mocks.db.mockReturnValue(fake.db);

    mocks.sendMail
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error("421 temporary failure for retry@example.org"))
      .mockResolvedValueOnce({});

    // First run at 23h 43m left: recipient 1 succeeds, recipient 2 fails
    const attempt1Time = new Date("2026-12-26T06:17:00Z");
    const run1 = await dispatchPendingSaleNotifications(attempt1Time);
    expect(run1).toHaveLength(1);
    expect(run1[0]).toMatchObject({
      notificationType: "ending_soon",
      attempted: 2,
      sent: 1,
      skippedAlreadySent: 0,
      errors: 1,
    });
    expect(fake.salesStore[0].endingNotifiedAt).toBeNull();
    expect(
      fake.logsStore.filter((l) => l.notificationType === "ending_soon")
    ).toHaveLength(1);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      "retry@example.org"
    );

    // Next scheduled run 2 hours later (no new articles): skips recipient 1, retries only recipient 2
    const attempt2Time = new Date("2026-12-26T08:17:00Z");
    const run2 = await dispatchPendingSaleNotifications(attempt2Time);
    expect(run2).toHaveLength(1);
    expect(run2[0]).toMatchObject({
      notificationType: "ending_soon",
      attempted: 2,
      sent: 1,
      skippedAlreadySent: 1,
      errors: 0,
    });
    expect(fake.salesStore[0].endingNotifiedAt).toEqual(attempt2Time);
    expect(mocks.sendMail).toHaveBeenCalledTimes(3);
    expect(mocks.sendMail.mock.calls[2][0].to).toBe("retry@example.org");
  });

  it("skips sending when a concurrent worker wins the ending_soon claim", async () => {
    const startSent = new Date("2026-12-20T06:17:00Z");
    const fake = createFakeNotificationDb({
      sales: [makeSale({ notifiedAt: startSent })],
      subs: [makeSub(1, "alice@example.org")],
      logs: [
        {
          id: 1,
          saleId: 10,
          subscriptionId: 1,
          notificationType: "sale_started",
          sentAt: startSent,
        },
      ],
      simulateConflictFor: (_saleId, _subId, type) => type === "ending_soon",
    });
    mocks.db.mockReturnValue(fake.db);

    const res = await dispatchSaleEndingNotifications(
      10,
      new Date("2026-12-26T06:17:00Z")
    );
    expect(res).toMatchObject({
      notificationType: "ending_soon",
      attempted: 1,
      sent: 0,
      skippedAlreadySent: 1,
      errors: 0,
    });
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("does not double-email when a sale is first discovered within 24 hours of ending", async () => {
    const fake = createFakeNotificationDb({
      sales: [makeSale()],
      subs: [makeSub(1, "alice@example.org")],
    });
    mocks.db.mockReturnValue(fake.db);

    // Discovered late: only 18 hours before end
    const lateNow = new Date("2026-12-26T12:00:00Z");
    const runs = await dispatchPendingSaleNotifications(lateNow);
    expect(runs).toHaveLength(2);
    expect(runs[0]).toMatchObject({
      notificationType: "sale_started",
      sent: 1,
      errors: 0,
    });
    expect(runs[1]).toMatchObject({
      notificationType: "ending_soon",
      sent: 0,
      skippedAlreadySent: 1,
      errors: 0,
    });
    expect(mocks.sendMail).toHaveBeenCalledTimes(1);
    expect(fake.salesStore[0].notifiedAt).toEqual(lateNow);
    expect(fake.salesStore[0].endingNotifiedAt).toEqual(lateNow);
  });

  it("suppresses ending_soon for <=24h flash sales and unknown-end sales", async () => {
    const flash = makeSale({
      id: 11,
      startsAt: new Date("2026-12-26T06:00:00Z"),
      endsAt: new Date("2026-12-27T06:00:00Z"),
      notifiedAt: new Date("2026-12-26T06:17:00Z"),
    });
    const unknownEnd = makeSale({
      id: 12,
      endsAt: null,
      notifiedAt: new Date("2026-12-20T06:17:00Z"),
    });
    const fake = createFakeNotificationDb({
      sales: [flash, unknownEnd],
      subs: [makeSub(1, "alice@example.org")],
    });
    mocks.db.mockReturnValue(fake.db);

    const now = new Date("2026-12-26T10:00:00Z");
    const pendingRuns = await dispatchPendingSaleNotifications(now);
    // Unknown-end sale is filtered out in SQL; flash sale is suppressed and closed
    expect(pendingRuns).toHaveLength(1);
    expect(pendingRuns[0]).toMatchObject({
      saleId: 11,
      notificationType: "ending_soon",
      sent: 0,
      suppressedNotApplicable: true,
    });
    expect(fake.salesStore[0].endingNotifiedAt).toEqual(now);

    const directUnknown = await dispatchSaleEndingNotifications(12, now);
    expect(directUnknown.suppressedNotApplicable).toBe(true);
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("still emails valid subscribers even if another subscriber is stuck retrying sale_started", async () => {
    const day1 = new Date("2026-12-20T06:17:00Z");
    const fake = createFakeNotificationDb({
      // notifiedAt is still null because sub 2 kept failing SMTP on sale_started
      sales: [makeSale({ notifiedAt: null })],
      subs: [makeSub(1, "good@example.org"), makeSub(2, "bouncing@example.org")],
      logs: [
        {
          id: 1,
          saleId: 10,
          subscriptionId: 1,
          notificationType: "sale_started",
          sentAt: day1,
        },
      ],
    });
    mocks.db.mockReturnValue(fake.db);

    const day6 = new Date("2026-12-26T06:17:00Z");
    const res = await dispatchSaleEndingNotifications(10, day6);
    expect(res).toMatchObject({
      notificationType: "ending_soon",
      attempted: 2,
      sent: 1,
      skippedAlreadySent: 1,
      errors: 0,
    });
    expect(mocks.sendMail).toHaveBeenCalledOnce();
    expect(mocks.sendMail.mock.calls[0][0].to).toBe("good@example.org");
  });

  it("sends ending_soon to a subscriber who subscribed mid-sale after initial dispatch", async () => {
    const day1 = new Date("2026-12-20T06:17:00Z");
    const fake = createFakeNotificationDb({
      sales: [makeSale({ notifiedAt: day1 })],
      subs: [
        makeSub(1, "early@example.org"),
        makeSub(2, "mid-sale@example.org"),
      ],
      logs: [
        {
          id: 1,
          saleId: 10,
          subscriptionId: 1,
          notificationType: "sale_started",
          sentAt: day1,
        },
      ],
    });
    mocks.db.mockReturnValue(fake.db);

    const day6 = new Date("2026-12-26T06:17:00Z");
    const res = await dispatchSaleEndingNotifications(10, day6);
    expect(res).toMatchObject({
      notificationType: "ending_soon",
      attempted: 2,
      sent: 2,
      skippedAlreadySent: 0,
      errors: 0,
    });
    expect(mocks.sendMail.mock.calls.map((c) => c[0].to)).toEqual([
      "early@example.org",
      "mid-sale@example.org",
    ]);
  });

  it("does not send ending_soon if the user unsubscribed after receiving the initial sale email", async () => {
    const fake = createFakeNotificationDb({
      sales: [makeSale()],
      subs: [makeSub(1, "stays@example.org"), makeSub(2, "cancels@example.org")],
    });
    mocks.db.mockReturnValue(fake.db);

    // Day 1: both subscribers receive Email #1 (sale_started)
    const day1 = new Date("2026-12-20T06:17:00Z");
    const run1 = await dispatchPendingSaleNotifications(day1);
    expect(run1[0]).toMatchObject({
      notificationType: "sale_started",
      sent: 2,
      errors: 0,
    });

    // User 2 unsubscribes before the 24h window (subscription row + cascade logs deleted)
    fake.subsStore.splice(
      fake.subsStore.findIndex((s) => s.id === 2),
      1
    );
    for (let i = fake.logsStore.length - 1; i >= 0; i--) {
      if (fake.logsStore[i].subscriptionId === 2) fake.logsStore.splice(i, 1);
    }

    // Day 6 (24h before end): only User 1 receives Email #2 (ending_soon)
    const day6 = new Date("2026-12-26T06:17:00Z");
    const run2 = await dispatchPendingSaleNotifications(day6);
    expect(run2).toHaveLength(1);
    expect(run2[0]).toMatchObject({
      notificationType: "ending_soon",
      attempted: 1,
      sent: 1,
      errors: 0,
    });
    expect(mocks.sendMail).toHaveBeenCalledTimes(3);
    expect(mocks.sendMail.mock.calls[2][0].to).toBe("stays@example.org");
    expect(fake.salesStore[0].endingNotifiedAt).toEqual(day6);
  });

  it("skips cleanly if a subscriber unsubscribes mid-batch before the ending_soon claim", async () => {
    const day1 = new Date("2026-12-20T06:17:00Z");
    const fake = createFakeNotificationDb({
      sales: [makeSale({ notifiedAt: day1 })],
      subs: [makeSub(1, "cancels-mid-run@example.org"), makeSub(2, "stays@example.org")],
      logs: [
        {
          id: 1,
          saleId: 10,
          subscriptionId: 1,
          notificationType: "sale_started",
          sentAt: day1,
        },
        {
          id: 2,
          saleId: 10,
          subscriptionId: 2,
          notificationType: "sale_started",
          sentAt: day1,
        },
      ],
      simulateConflictFor: (_saleId, subId, type) => {
        if (type === "ending_soon" && subId === 1) {
          throw Object.assign(new Error("insert or update violates foreign key"), {
            code: "23503",
          });
        }
        return false;
      },
    });
    mocks.db.mockReturnValue(fake.db);

    const day6 = new Date("2026-12-26T06:17:00Z");
    const res = await dispatchSaleEndingNotifications(10, day6);
    expect(res).toMatchObject({
      notificationType: "ending_soon",
      attempted: 2,
      sent: 1,
      skippedAlreadySent: 1,
      errors: 0,
    });
    expect(mocks.sendMail).toHaveBeenCalledOnce();
    expect(mocks.sendMail.mock.calls[0][0].to).toBe("stays@example.org");
    expect(fake.salesStore[0].endingNotifiedAt).toEqual(day6);
  });

  it("ignores already-expired historical sales in pending dispatch and suppresses direct expired calls", async () => {
    const expired = makeSale({
      id: 20,
      startsAt: new Date("2026-11-01T06:00:00Z"),
      endsAt: new Date("2026-11-08T06:00:00Z"),
      notifiedAt: new Date("2026-11-01T06:17:00Z"),
      endingNotifiedAt: null,
    });
    const fake = createFakeNotificationDb({
      sales: [expired],
      subs: [makeSub(1, "alice@example.org")],
    });
    mocks.db.mockReturnValue(fake.db);

    const now = new Date("2026-12-26T06:17:00Z");
    // Pending sweep filters ends_at > now so expired historical rows are untouched
    expect(await dispatchPendingSaleNotifications(now)).toEqual([]);
    expect(mocks.sendMail).not.toHaveBeenCalled();

    // Direct call suppresses expired sales cleanly
    const direct = await dispatchSaleEndingNotifications(20, now);
    expect(direct.suppressedExpired).toBe(true);
    expect(fake.salesStore[0].endingNotifiedAt).toEqual(now);

    // Direct start dispatch on an expired unnotified sale marks both columns
    const expiredUnnotified = makeSale({
      id: 21,
      startsAt: new Date("2026-11-01T06:00:00Z"),
      endsAt: new Date("2026-11-08T06:00:00Z"),
      notifiedAt: null,
      endingNotifiedAt: null,
    });
    fake.salesStore.push(expiredUnnotified);
    const startExpired = await dispatchSaleNotifications(21, now);
    expect(startExpired.suppressedExpired).toBe(true);
    expect(fake.salesStore[1].notifiedAt).toEqual(now);
    expect(fake.salesStore[1].endingNotifiedAt).toEqual(now);
  });
});
