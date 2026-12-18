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
  event: "Special Event",
  other: "Other",
};

export function formatNation(nation: string): string {
  return NATION_LABELS[nation] ?? nation.toUpperCase();
}

export function formatTankType(type: string): string {
  return TYPE_LABELS[type] ?? type;
}

export function formatChannel(channel: string): string {
  return CHANNEL_LABELS[channel] ?? channel;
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
    "https://wotalerts.vercel.app"
  ).replace(/\/+$/, "");
}
