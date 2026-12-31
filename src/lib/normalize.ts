/**
 * Normalize a tank name for resilient cross-matching between Wargaming API
 * and news article HTML (handles diacritics like Škoda, Bat.-Châtillon,
 * dashes, and irregular whitespace).
 */
export function normalizeTankName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[–—−]/g, "-")
    .replace(/['’`]/g, "")
    .replace(/[^a-zA-Z0-9\s.-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const NON_DECOMPOSING_CHARS: Record<string, string> = {
  ł: "l",
  ø: "o",
  ß: "ss",
  æ: "ae",
  œ: "oe",
  đ: "d",
  ı: "i",
};

/**
 * Fold a string for user-facing search: lowercase, strip accents
 * (Škoda → skoda, Châtillon → chatillon) and map letters that Unicode
 * does not decompose (ł, ø, ß, æ, œ).
 */
export function foldSearchText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[łøßæœđı]/g, (ch) => NON_DECOMPOSING_CHARS[ch] ?? ch);
}

/** Folded text with every non-alphanumeric character removed (XM-57 → xm57). */
export function compactSearchText(text: string): string {
  return foldSearchText(text).replace(/[^a-z0-9]+/g, "");
}

/**
 * Accent-, case- and punctuation-insensitive substring match.
 * `haystack` / `query` may be pre-folded with `foldSearchText`.
 */
export function matchesSearch(haystack: string, query: string): boolean {
  const q = foldSearchText(query).trim();
  if (!q) return true;
  const h = foldSearchText(haystack);
  if (h.includes(q)) return true;
  const qc = compactSearchText(q);
  return qc.length > 0 && compactSearchText(h).includes(qc);
}

export function normalizeHttpsUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  return url.replace(/^http:\/\//i, "https://");
}

/**
 * Strictly permit only http:// or https:// URLs (blocks javascript:, data:, etc.).
 * Safe to use in both browser and server code.
 */
export function sanitizeHttpUrl(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export const TIER_ROMAN: Record<number, string> = {
  1: "I",
  2: "II",
  3: "III",
  4: "IV",
  5: "V",
  6: "VI",
  7: "VII",
  8: "VIII",
  9: "IX",
  10: "X",
  11: "XI",
};

export const NATION_LABELS: Record<string, string> = {
  ussr: "USSR",
  germany: "Germany",
  usa: "USA",
  france: "France",
  uk: "UK",
  china: "China",
  japan: "Japan",
  czech: "Czechoslovakia",
  sweden: "Sweden",
  poland: "Poland",
  italy: "Italy",
};

export const TYPE_LABELS: Record<string, string> = {
  heavyTank: "Heavy",
  mediumTank: "Medium",
  lightTank: "Light",
  "AT-SPG": "Tank Destroyer",
  SPG: "SPG",
};

export const CHANNEL_LABELS: Record<string, string> = {
  premium_shop: "Premium Shop",
  ingame_gold: "In-Game Gold",
  auction: "Auction",
  trade_in: "Trade-In",
  battle_pass: "Battle Pass",
  loot_boxes: "Loot Boxes",
  event: "Special Event",
  other: "Other",
};

/**
 * Tier IX vehicles obtained permanently via the in-game Battle Pass Token Store
 * rather than direct Premium Shop or Gold sales.
 */
export const BATTLE_PASS_TOKEN_TANK_IDS = new Set<number>([
  61729, // AE Phase I
  10289, // BZ-58-2
  60481, // Char Futur 4
  60497, // Cobra
  32833, // ERAC 105 Proto
  32769, // K-91-PT
  25873, // KPz 3 Projekt 07 HK
  46353, // Kunze Panzer
  43073, // Lorraine 50 t
  66305, // Object 265T
  44545, // Object 777 Version II
  33569, // TS-60
  60785, // TT-130M
]);

export function isBattlePassTokenTank(tankId: number): boolean {
  return BATTLE_PASS_TOKEN_TANK_IDS.has(tankId);
}

/**
 * Tanks that cannot be obtained or permanently unlocked on WoT EU in any way
 * (tester exclusives, retired regional/referral promos, past one-time login gifts).
 * Frontline ("FL") and similar mode rental clones are additionally matched by name.
 */
export const UNACHIEVABLE_TANK_IDS = new Set<number>([
  51201, // KV-220-2 Beta Test
  54033, // Pz.Kpfw. V/IV Alpha
  38401, // T-44-100 Igrovoy (regional ISP rental)
  53793, // T95E2 (retired Referral Program 1.0 exclusive)
  50465, // Patton the Tank (one-time Holiday Ops 2024 gift)
  21585, // GSOR the TANK (one-time Holiday Ops 2025 gift)
  34817, // Object 283 (one-time Holiday Ops 2023 token dispenser exclusive)
]);

const MODE_RENTAL_SUFFIX_RE = /\s+(?:FL|7x7|IGR|CL)$/i;
const TESTER_EXCLUSIVE_RE = /\b(?:alpha|beta test)\b/i;

/**
 * Returns true if a vehicle is a mode-only rental clone or permanently
 * unachievable exclusive that should be excluded from the public catalog.
 */
export function isUnachievableTank(tankId: number, name: string): boolean {
  if (UNACHIEVABLE_TANK_IDS.has(tankId)) return true;
  const trimmed = name.trim();
  if (MODE_RENTAL_SUFFIX_RE.test(trimmed)) return true;
  if (TESTER_EXCLUSIVE_RE.test(trimmed)) return true;
  return false;
}

export type AcquisitionSourceKey =
  | "battle_pass_tokens"
  | "personal_missions"
  | "bond_store"
  | "onslaught_shop"
  | "onslaught_annual"
  | "clan_wars"
  | "well_deserved"
  | "wot_plus";

export interface TankAcquisitionInfo {
  source: AcquisitionSourceKey;
  /** Compact uppercase badge in the Last Sold / Availability column */
  badgeLabel: string;
  /** Short subtitle under the badge */
  badgeSublabel: string;
  /** Short currency/requirement label in the Price column */
  costLabel: string;
  /** Short location label under cost */
  locationLabel: string;
  /** Plain-English guide shown on the tank page and How to Get modal */
  howToGet: string;
  /** Tooltip / short explanation for why shop restock alerts are disabled */
  disabledReason: string;
  /** Visual accent tone for badges */
  tone: "amber" | "indigo" | "sky" | "violet" | "teal";
  /** True when the vehicle is permanently obtained in-game (shop alerts disabled) */
  disableAlerts: boolean;
}

const ACQUISITION_TEMPLATES: Record<
  | "bp_tokens"
  | "pm_c1"
  | "pm_c2"
  | "pm_c3"
  | "bond_store"
  | "onslaught_shop"
  | "onslaught_annual"
  | "clan_wars"
  | "well_deserved"
  | "wot_plus",
  TankAcquisitionInfo
> = {
  bp_tokens: {
    source: "battle_pass_tokens",
    badgeLabel: "BP TOKENS",
    badgeSublabel: "Token Store",
    costLabel: "BP Tokens",
    locationLabel: "Battle Pass Store",
    howToGet:
      "Permanently available in-game in the Battle Pass Token Store. Earn Battle Pass Tokens during seasonal chapters and exchange them under Store → Battle Pass.",
    disabledReason:
      "Not sold in the Premium Shop — permanently available in the Battle Pass Token Store.",
    tone: "amber",
    disableAlerts: true,
  },
  pm_c1: {
    source: "personal_missions",
    badgeLabel: "MISSIONS",
    badgeSublabel: "Campaign 1",
    costLabel: "Free Reward",
    locationLabel: "Personal Missions",
    howToGet:
      "Permanently earnable in-game by completing Campaign 1 ('The Long-Awaited Backup') in the Campaigns tab. It is never sold in the Premium Shop.",
    disabledReason:
      "Not sold in the shop — earned permanently through Personal Missions (Campaign 1).",
    tone: "indigo",
    disableAlerts: true,
  },
  pm_c2: {
    source: "personal_missions",
    badgeLabel: "MISSIONS",
    badgeSublabel: "Campaign 2",
    costLabel: "Free Reward",
    locationLabel: "Personal Missions",
    howToGet:
      "Permanently earnable in-game by completing Campaign 2 ('The Second Front') in the Campaigns tab. It is never sold in the Premium Shop.",
    disabledReason:
      "Not sold in the shop — earned permanently through Personal Missions (Campaign 2).",
    tone: "indigo",
    disableAlerts: true,
  },
  pm_c3: {
    source: "personal_missions",
    badgeLabel: "MISSIONS",
    badgeSublabel: "Campaign 3",
    costLabel: "Free Reward",
    locationLabel: "Personal Missions",
    howToGet:
      "Permanently earnable in-game by completing Personal Missions 3.0 ('Sector 3') in the Campaigns tab. It is never sold in the Premium Shop.",
    disabledReason:
      "Not sold in the shop — earned permanently through Personal Missions 3.0 (Sector 3).",
    tone: "indigo",
    disableAlerts: true,
  },
  bond_store: {
    source: "bond_store",
    badgeLabel: "BOND STORE",
    badgeSublabel: "Always Available",
    costLabel: "Bonds",
    locationLabel: "In-Game Bond Store",
    howToGet:
      "Permanently available in-game in the Bond Store (Store → Items for Bonds). Save up Bonds from battles, Battle Pass, and events to buy it directly.",
    disabledReason:
      "Always available in-game for Bonds — no shop restock alert needed.",
    tone: "sky",
    disableAlerts: true,
  },
  onslaught_shop: {
    source: "onslaught_shop",
    badgeLabel: "ONSLAUGHT",
    badgeSublabel: "Bond Shop",
    costLabel: "Bonds",
    locationLabel: "Onslaught Store",
    howToGet:
      "Available in the in-game Onslaught Store for Bonds once you reach the required division during an Onslaught season. Not sold in the Premium Shop.",
    disabledReason:
      "Not sold in the Premium Shop — unlocked for Bonds through Onslaught mode.",
    tone: "violet",
    disableAlerts: true,
  },
  onslaught_annual: {
    source: "onslaught_annual",
    badgeLabel: "ONSLAUGHT",
    badgeSublabel: "Annual Reward",
    costLabel: "Onslaught Colors",
    locationLabel: "Annual Progression",
    howToGet:
      "Earned as an Onslaught Annual Reward by collecting seasonal Onslaught Colors across the competitive year. Not sold in the Premium Shop.",
    disabledReason:
      "Not sold in the shop — earned through annual Onslaught competitive progression.",
    tone: "violet",
    disableAlerts: true,
  },
  clan_wars: {
    source: "clan_wars",
    badgeLabel: "CLAN WARS",
    badgeSublabel: "Maneuvers Reward",
    costLabel: "Fame / Bonds",
    locationLabel: "Clan Wars Events",
    howToGet:
      "Earned exclusively through Clan Wars / Maneuvers events via Fame Points or the Clan Wars Bond Auction. Not sold in the regular Premium Shop.",
    disabledReason:
      "Not sold in the Premium Shop — earned through Clan Wars / Maneuvers events.",
    tone: "violet",
    disableAlerts: true,
  },
  well_deserved: {
    source: "well_deserved",
    badgeLabel: "LOYALTY",
    badgeSublabel: "Well-Deserved",
    costLabel: "Free / Tokens",
    locationLabel: "Well-Deserved Reward",
    howToGet:
      "Claimed in-game through the annual Well-Deserved Reward loyalty program for veteran accounts (automatic reward or token exchange). Not sold in the Premium Shop.",
    disabledReason:
      "Not sold in the shop — veteran account reward via Well-Deserved Reward.",
    tone: "teal",
    disableAlerts: true,
  },
  wot_plus: {
    source: "wot_plus",
    badgeLabel: "WOT PLUS",
    badgeSublabel: "Subscription",
    costLabel: "WoT Plus",
    locationLabel: "Monthly Subscription",
    howToGet:
      "Included exclusively while you have an active WoT Plus monthly subscription. It stays in your garage for as long as WoT Plus is active and is not sold individually.",
    disabledReason:
      "Not sold individually — included exclusively with a WoT Plus subscription.",
    tone: "teal",
    disableAlerts: true,
  },
};

const PERMANENT_ACQUISITION_MAP = new Map<number, TankAcquisitionInfo>([
  // Battle Pass Token Store (13)
  ...[...BATTLE_PASS_TOKEN_TANK_IDS].map(
    (id) => [id, ACQUISITION_TEMPLATES.bp_tokens] as const
  ),

  // Personal Missions — Campaign 1 (4)
  [60689, ACQUISITION_TEMPLATES.pm_c1], // StuG IV
  [56609, ACQUISITION_TEMPLATES.pm_c1], // T28 Concept
  [60945, ACQUISITION_TEMPLATES.pm_c1], // T 55A
  [58369, ACQUISITION_TEMPLATES.pm_c1], // Object 260

  // Personal Missions — Campaign 2 (3)
  [57681, ACQUISITION_TEMPLATES.pm_c2], // Excalibur
  [57425, ACQUISITION_TEMPLATES.pm_c2], // Chimera
  [46849, ACQUISITION_TEMPLATES.pm_c2], // Object 279 early

  // Personal Missions — Campaign 3 / Sector 3 (3)
  [30993, ACQUISITION_TEMPLATES.pm_c3], // Windhund
  [7281, ACQUISITION_TEMPLATES.pm_c3], // Vz. 60S Dravec
  [67361, ACQUISITION_TEMPLATES.pm_c3], // Black Rock

  // Permanent In-Game Bond Store (non-shop vehicles) (7)
  [63537, ACQUISITION_TEMPLATES.bond_store], // 121B
  [15905, ACQUISITION_TEMPLATES.bond_store], // M60
  [6225, ACQUISITION_TEMPLATES.bond_store], // FV215b
  [9297, ACQUISITION_TEMPLATES.bond_store], // FV215b (183)
  [50689, ACQUISITION_TEMPLATES.bond_store], // Object 268 Version V
  [58881, ACQUISITION_TEMPLATES.bond_store], // IS-5 (Object 730)
  [63233, ACQUISITION_TEMPLATES.bond_store], // KV-4 Kreslavskiy

  // Onslaught Bond Shop (4)
  [60977, ACQUISITION_TEMPLATES.onslaught_shop], // 114 SP2
  [62753, ACQUISITION_TEMPLATES.onslaught_shop], // Concept 1B
  [47121, ACQUISITION_TEMPLATES.onslaught_shop], // Kampfpanzer 50 t
  [52049, ACQUISITION_TEMPLATES.onslaught_shop], // Charlemagne

  // Onslaught Annual Rewards (3)
  [52625, ACQUISITION_TEMPLATES.onslaught_annual], // Hurricane
  [65569, ACQUISITION_TEMPLATES.onslaught_annual], // Stinger
  [53393, ACQUISITION_TEMPLATES.onslaught_annual], // Ashbringer

  // Clan Wars / Global Map / Maneuvers Rewards (9)
  [57937, ACQUISITION_TEMPLATES.clan_wars], // T95/FV4201 Chieftain
  [15617, ACQUISITION_TEMPLATES.clan_wars], // Object 907
  [58641, ACQUISITION_TEMPLATES.clan_wars], // VK 72.01 (K)
  [50849, ACQUISITION_TEMPLATES.clan_wars], // Carro da Combattimento 45 t
  [59441, ACQUISITION_TEMPLATES.clan_wars], // 116-F3
  [55841, ACQUISITION_TEMPLATES.clan_wars], // T95E6
  [35329, ACQUISITION_TEMPLATES.clan_wars], // ST-62 Version 2
  [15441, ACQUISITION_TEMPLATES.clan_wars], // Chieftain/T95
  [11809, ACQUISITION_TEMPLATES.clan_wars], // T23E3

  // Well-Deserved Reward (Veteran Loyalty) (8)
  [45313, ACQUISITION_TEMPLATES.well_deserved], // T-50-2
  [62497, ACQUISITION_TEMPLATES.well_deserved], // Super Hellcat
  [50977, ACQUISITION_TEMPLATES.well_deserved], // M24E2 Super Chaffee
  [25617, ACQUISITION_TEMPLATES.well_deserved], // VK 28.01 mit 10,5 cm L/28
  [37889, ACQUISITION_TEMPLATES.well_deserved], // KV-1SA
  [21073, ACQUISITION_TEMPLATES.well_deserved], // Gabler's Destroyer
  [25169, ACQUISITION_TEMPLATES.well_deserved], // Black Prince II
  [67105, ACQUISITION_TEMPLATES.well_deserved], // Chaffee Camouflaged

  // WoT Plus Monthly Subscription (1)
  [34849, ACQUISITION_TEMPLATES.wot_plus], // TS-54
]);

/**
 * Returns permanent in-game acquisition details for tanks that are NOT sold
 * in the Premium Shop (missions, bond store, Battle Pass tokens, Clan Wars,
 * Onslaught, Well-Deserved Reward, WoT Plus), or null for normal shop tanks.
 */
export function getTankAcquisitionInfo(
  tankId: number
): TankAcquisitionInfo | null {
  return PERMANENT_ACQUISITION_MAP.get(tankId) ?? null;
}

const LOOT_BOX_SIGNAL_RE =
  /\b(large box(?:es)?|loot box(?:es)?|emerald box(?:es)?|emerald chests?|serpentine box(?:es)?|shamrock box(?:es)?|raumfalte|engineer'?s? crates?|footlockers?|holiday ops.*box(?:es)?)\b/i;

/**
 * Normalize sale channel while cleanly classifying historical Battle Pass
 * Special Chapters and Loot Box events even if originally stored as
 * `premium_shop` or `event`.
 */
export function resolveSaleChannel(
  channel: string,
  sourceUrl?: string | null,
  sourceTitle?: string | null
): string {
  if (channel === "loot_boxes") return "loot_boxes";
  if (channel === "battle_pass") return "battle_pass";
  const url = (sourceUrl ?? "").toLowerCase();
  const title = (sourceTitle ?? "").toLowerCase();
  const combined = `${url.replace(/[-_/]+/g, " ")} ${title}`;
  if (LOOT_BOX_SIGNAL_RE.test(combined)) {
    return "loot_boxes";
  }
  if (url.includes("battle-pass") || /\bbattle pass\b/.test(title)) {
    return "battle_pass";
  }
  return channel;
}

export function formatNation(nation: string): string {
  return NATION_LABELS[nation] ?? nation.toUpperCase();
}

export function formatTankType(type: string): string {
  return TYPE_LABELS[type] ?? type;
}

export function formatChannel(channel: string): string {
  return CHANNEL_LABELS[channel] ?? channel;
}

/** Assumed sale duration when an offer article does not specify an end date. */
export const UNKNOWN_SALE_END_MS = 7 * 24 * 60 * 60 * 1000;

/** Lead time before a sale ends when the "ending soon" reminder becomes due. */
export const ENDING_SOON_WINDOW_MS = 24 * 60 * 60 * 1000;

export type SaleWindowState = "upcoming" | "active" | "expired";

export type EndingSoonWindowState =
  | "not_applicable"
  | "too_early"
  | "due"
  | "expired";

/**
 * Shared rule used by catalog, detail pages, and email alert delivery to
 * determine whether an offer is upcoming, currently active, or expired.
 */
export function getSaleWindowState(
  sale: { startsAt: Date | string; endsAt?: Date | string | null },
  now = new Date()
): SaleWindowState {
  const nowMs = now.getTime();
  const startMs = new Date(sale.startsAt).getTime();
  if (Number.isNaN(startMs)) return "expired";
  if (startMs > nowMs) return "upcoming";

  const parsedEndMs = sale.endsAt ? new Date(sale.endsAt).getTime() : Number.NaN;
  const effectiveEndMs =
    !Number.isNaN(parsedEndMs) && parsedEndMs >= startMs
      ? parsedEndMs
      : startMs + UNKNOWN_SALE_END_MS;

  return nowMs <= effectiveEndMs ? "active" : "expired";
}

/**
 * Determine whether a sale is eligible for its 24-hour "ending soon" reminder.
 * Requires an explicit endsAt and a total duration longer than 24 hours so
 * unknown-end offers and <=24h flash sales do not send misleading or redundant reminders.
 */
export function getEndingSoonWindowState(
  sale: { startsAt: Date | string; endsAt?: Date | string | null },
  now = new Date()
): EndingSoonWindowState {
  if (!sale.endsAt) return "not_applicable";
  const startMs = new Date(sale.startsAt).getTime();
  const endMs = new Date(sale.endsAt).getTime();
  const nowMs = now.getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
    return "not_applicable";
  }
  if (endMs - startMs <= ENDING_SOON_WINDOW_MS) {
    return "not_applicable";
  }
  if (nowMs >= endMs) return "expired";
  if (startMs > nowMs) return "too_early";
  if (endMs - nowMs <= ENDING_SOON_WINDOW_MS) return "due";
  return "too_early";
}

/**
 * Choose the best offer to display for a tank when multiple sales exist:
 * 1. Currently active sale (most recent start first)
 * 2. Most recent already-started (expired) sale
 * 3. Upcoming sale (earliest start first)
 * Prevents a future announcement from hijacking an active badge, price, or link.
 */
export function selectDisplaySale<
  T extends { id?: number; startsAt: Date | string; endsAt?: Date | string | null }
>(salesList: T[], now = new Date()): T | null {
  if (salesList.length === 0) return null;

  const rank = (s: T): number => {
    const state = getSaleWindowState(s, now);
    if (state === "active") return 0;
    if (state === "expired") return 1;
    return 2;
  };

  return [...salesList].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;

    const sa = new Date(a.startsAt).getTime();
    const sb = new Date(b.startsAt).getTime();
    // For upcoming sales, show the soonest one; for active/expired, show the most recent one
    if (ra === 2) {
      if (sa !== sb) return sa - sb;
    } else if (sa !== sb) {
      return sb - sa;
    }
    return (b.id ?? 0) - (a.id ?? 0);
  })[0];
}

export function getEffectiveLastSoldDate(
  sale: {
    startsAt: Date | string;
    endsAt?: Date | string | null;
    isActiveNow?: boolean;
  },
  now = new Date()
): Date {
  const start = new Date(sale.startsAt);
  if (sale.isActiveNow || !sale.endsAt) return start;

  const end = new Date(sale.endsAt);
  return end >= start && end <= now ? end : start;
}

export function formatRelativeDays(date: Date | string | null | undefined): string {
  if (!date) return "Never recorded";
  const d = typeof date === "string" ? new Date(date) : date;
  const diffMs = Date.now() - d.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return `In ${Math.abs(diffDays)}d`;
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "1 day ago";
  if (diffDays < 30) return `${diffDays} days ago`;
  const months = Math.floor(diffDays / 30);
  if (months < 12) return `${months} mo ago`;
  const years = (diffDays / 365).toFixed(1).replace(/\.0$/, "");
  return `${years} yr ago`;
}

export function formatRelativeTime(date: Date | string | null | undefined): string {
  if (!date) return "Never";
  const d = typeof date === "string" ? new Date(date) : date;
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return "yesterday";
  return `${diffDays}d ago`;
}

export function slugifyTankName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function buildTankSlugMap<
  T extends { tankId: number; name: string; nation: string }
>(tankList: T[]): Map<number, string> {
  const baseCounts = new Map<string, number>();
  for (const t of tankList) {
    const base = slugifyTankName(t.name) || `tank-${t.tankId}`;
    baseCounts.set(base, (baseCounts.get(base) ?? 0) + 1);
  }

  const usedSlugs = new Set<string>();
  const result = new Map<number, string>();

  for (const t of tankList) {
    const base = slugifyTankName(t.name) || `tank-${t.tankId}`;
    let candidate =
      (baseCounts.get(base) ?? 0) === 1
        ? base
        : `${base}-${slugifyTankName(t.nation) || "eu"}`;

    if (usedSlugs.has(candidate)) {
      candidate = `${candidate}-${t.tankId}`;
    }

    usedSlugs.add(candidate);
    result.set(t.tankId, candidate);
  }

  return result;
}

export function getSiteBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL ||
    "https://wotalerts.com"
  ).replace(/\/+$/, "");
}

/** Use the current website origin for locally hosted images, including previews. */
export function getTankImagePath(url: string): string {
  return url.replace(/^https?:\/\/[^/]+(?=\/api\/tank-images\/)/, "");
}
