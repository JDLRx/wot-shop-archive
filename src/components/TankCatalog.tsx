"use client";

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  ExternalLink,
  History,
  Loader2,
  MailCheck,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import {
  TankRow,
  type IndexedTank,
  type TankPriceDisplay,
} from "@/components/TankRow";
import {
  NationFlag,
  TankClassIcon,
  WOT_CLASS_ORDER,
  WOT_NATION_ORDER,
} from "@/components/WotIcons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  parseSubscribedCookie,
  SUBSCRIBED_COOKIE_NAME,
} from "@/lib/cookies";
import {
  formatChannel,
  formatNation,
  formatRelativeDays,
  formatRelativeTime,
  formatTankType,
  NATION_LABELS,
  sanitizeHttpUrl,
  TIER_ROMAN,
  TYPE_LABELS,
} from "@/lib/normalize";
import type { DataFreshness, TankWithSaleSummary } from "@/lib/queries";

interface TankCatalogProps {
  configured: boolean;
  initialTanks: TankWithSaleSummary[];
  freshness: DataFreshness;
}

interface TankHistoryEntry {
  id: number;
  channel: string;
  priceLabel: string | null;
  startsAt: string;
  endsAt: string | null;
  sourceUrl: string | null;
  sourceTitle: string | null;
  sourceType: string;
  notes: string | null;
}

type SortField = "lastSold" | "price" | "watchers" | "tier" | "name";
type SortDir = "asc" | "desc";

const DATE_LONG_FMT = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});

const DATE_SHORT_FMT = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
});

function getPriceDisplay(tank: TankWithSaleSummary): TankPriceDisplay {
  const sale = tank.lastSale;
  const channelLabel = sale ? formatChannel(sale.channel) : null;

  if (sale?.priceAmount && sale.currency) {
    const num = Number(sale.priceAmount);
    if (!Number.isNaN(num) && num > 0) {
      if (sale.currency === "EUR") {
        return {
          primary: `€${num.toFixed(2)}`,
          unit: null,
          sublabel: channelLabel ?? "Premium Shop",
          isBaseEstimate: false,
        };
      }
      if (sale.currency === "GOLD") {
        const isBase = Boolean(
          sale.priceLabel?.toLowerCase().includes("base")
        );
        return {
          primary: Math.round(num).toLocaleString("en-US"),
          unit: "Gold",
          sublabel: isBase
            ? `${channelLabel ?? "In-Game Gold"} · base price`
            : channelLabel ?? "In-Game Gold",
          isBaseEstimate: isBase,
        };
      }
      if (sale.currency === "BONDS") {
        return {
          primary: Math.round(num).toLocaleString("en-US"),
          unit: "Bonds",
          sublabel: channelLabel ?? "Special Event",
          isBaseEstimate: false,
        };
      }
    }
  }

  if (sale?.priceLabel) {
    const trimmed = sale.priceLabel.trim();
    if (
      trimmed.length <= 26 &&
      /\d/.test(trimmed) &&
      /(€|\bEUR\b|\bGold\b|\bBonds\b)/i.test(trimmed)
    ) {
      return {
        primary: trimmed,
        unit: null,
        sublabel: channelLabel ?? "Offer",
        isBaseEstimate: false,
      };
    }
  }

  if (tank.priceGold) {
    return {
      primary: tank.priceGold.toLocaleString("en-US"),
      unit: "Gold",
      sublabel: channelLabel
        ? `${channelLabel} · base gold`
        : "Base gold value",
      isBaseEstimate: true,
    };
  }

  return {
    primary: null,
    unit: null,
    sublabel: channelLabel ?? "—",
    isBaseEstimate: false,
  };
}

function getComparablePrice(tank: TankWithSaleSummary): number | null {
  const sale = tank.lastSale;
  if (sale?.priceAmount && sale.currency) {
    const num = Number(sale.priceAmount);
    if (!Number.isNaN(num) && num > 0) {
      if (sale.currency === "EUR") return num * 250;
      return num;
    }
  }
  if (tank.priceGold && tank.priceGold > 0) {
    return tank.priceGold;
  }
  return null;
}

function readSubscribedFromBrowser(): number[] {
  if (typeof document === "undefined") return [];
  const prefix = `${SUBSCRIBED_COOKIE_NAME}=`;
  const part = document.cookie
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(prefix));
  if (!part) return [];
  return parseSubscribedCookie(decodeURIComponent(part.slice(prefix.length)));
}

export function TankCatalog({
  configured,
  initialTanks,
  freshness,
}: TankCatalogProps) {
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [selectedTiers, setSelectedTiers] = useState<Set<number>>(
    () => new Set()
  );
  const [selectedNations, setSelectedNations] = useState<Set<string>>(
    () => new Set()
  );
  const [selectedTypes, setSelectedTypes] = useState<Set<string>>(
    () => new Set()
  );
  const [onlyOnSale, setOnlyOnSale] = useState(false);
  const [onlyWithHistory, setOnlyWithHistory] = useState(false);
  const [onlySubscribed, setOnlySubscribed] = useState(false);
  const [sortField, setSortField] = useState<SortField>("lastSold");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  const availableTiers = useMemo(() => {
    const tierSet = new Set<number>([2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (const t of initialTanks) {
      if (t.tier >= 1) tierSet.add(t.tier);
    }
    return Array.from(tierSet).sort((a, b) => a - b);
  }, [initialTanks]);

  function toggleTier(tier: number) {
    setSelectedTiers((prev) => {
      const next = new Set(prev);
      if (next.has(tier)) next.delete(tier);
      else next.add(tier);
      return next;
    });
  }

  function toggleNation(nation: string) {
    setSelectedNations((prev) => {
      const next = new Set(prev);
      if (next.has(nation)) next.delete(nation);
      else next.add(nation);
      return next;
    });
  }

  function toggleType(type: string) {
    setSelectedTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  }

  const hasActiveFilters =
    search.trim().length > 0 ||
    selectedTiers.size > 0 ||
    selectedNations.size > 0 ||
    selectedTypes.size > 0 ||
    onlyOnSale ||
    onlyWithHistory ||
    onlySubscribed;

  function resetAllFilters() {
    setSearch("");
    setSelectedTiers(new Set());
    setSelectedNations(new Set());
    setSelectedTypes(new Set());
    setOnlyOnSale(false);
    setOnlyWithHistory(false);
    setOnlySubscribed(false);
  }

  // Client-hydrated notice (from /api/confirm or /api/unsubscribe redirect) & subscribed cookie
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeTank, setNoticeTank] = useState<string | null>(null);
  const [subscribedIds, setSubscribedIds] = useState<Set<number>>(
    () => new Set()
  );
  const [pendingIds, setPendingIds] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    const ids = readSubscribedFromBrowser();
    if (ids.length > 0) {
      setSubscribedIds(new Set(ids));
    }
    const params = new URLSearchParams(window.location.search);
    const n = params.get("notice");
    const t = params.get("tank");
    if (n) setNotice(n);
    if (t) setNoticeTank(t);
  }, []);

  // Precompute normalized search strings, numeric timestamps, prices, and formatted labels once
  const indexedTanks = useMemo<IndexedTank[]>(() => {
    return initialTanks.map((tank) => {
      const startDate = tank.lastSale ? new Date(tank.lastSale.startsAt) : null;
      const endDate = tank.lastSale?.endsAt
        ? new Date(tank.lastSale.endsAt)
        : null;

      return {
        tank,
        searchKey: `${tank.name} ${tank.shortName}`.toLowerCase(),
        lastSoldMs: startDate ? startDate.getTime() : null,
        comparablePrice: getComparablePrice(tank),
        price: getPriceDisplay(tank),
        safeOfferUrl: sanitizeHttpUrl(tank.lastSale?.sourceUrl),
        lastSoldRelative: startDate ? formatRelativeDays(startDate) : "",
        lastSoldDateStr: startDate ? DATE_LONG_FMT.format(startDate) : null,
        activeUntilStr: endDate
          ? `Until ${DATE_SHORT_FMT.format(endDate)}`
          : startDate
            ? `Since ${DATE_SHORT_FMT.format(startDate)}`
            : null,
      };
    });
  }, [initialTanks]);

  // Subscribe dialog state
  const [subscribeTank, setSubscribeTank] =
    useState<TankWithSaleSummary | null>(null);
  const [email, setEmail] = useState("");
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [subFeedback, setSubFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Sale history dialog state + client cache so re-opening a tank is instant
  const historyCacheRef = useRef<Map<number, TankHistoryEntry[]>>(new Map());
  const [historyTank, setHistoryTank] = useState<TankWithSaleSummary | null>(
    null
  );
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyRows, setHistoryRows] = useState<TankHistoryEntry[]>([]);

  function toggleSort(field: SortField, defaultDir: SortDir) {
    if (sortField === field) {
      setSortDir((prev) => (prev === "desc" ? "asc" : "desc"));
    } else {
      setSortField(field);
      setSortDir(defaultDir);
    }
  }

  function renderSortIcon(field: SortField) {
    if (sortField !== field) {
      return <ArrowUpDown className="h-3.5 w-3.5 opacity-45" />;
    }
    return sortDir === "desc" ? (
      <ArrowDown className="h-3.5 w-3.5 text-foreground" />
    ) : (
      <ArrowUp className="h-3.5 w-3.5 text-foreground" />
    );
  }

  const filteredTanks = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();

    const list = indexedTanks.filter((item) => {
      const t = item.tank;
      if (q && !item.searchKey.includes(q)) return false;
      if (selectedTiers.size > 0 && !selectedTiers.has(t.tier)) return false;
      if (selectedNations.size > 0 && !selectedNations.has(t.nation))
        return false;
      if (selectedTypes.size > 0 && !selectedTypes.has(t.type)) return false;
      if (onlyOnSale && !t.isOnSaleNow) return false;
      if (onlyWithHistory && t.saleCount === 0) return false;
      if (onlySubscribed && !subscribedIds.has(t.tankId)) return false;
      return true;
    });

    // Skip sorting if already in default server-sorted order
    if (sortField === "lastSold" && sortDir === "desc") {
      return list;
    }

    const sorted = [...list];
    const dir = sortDir === "desc" ? -1 : 1;

    sorted.sort((a, b) => {
      if (sortField === "name") {
        return a.tank.name.localeCompare(b.tank.name) * dir;
      }

      if (sortField === "tier") {
        if (a.tank.tier !== b.tank.tier) {
          return (a.tank.tier - b.tank.tier) * dir;
        }
        return a.tank.name.localeCompare(b.tank.name);
      }

      if (sortField === "watchers") {
        if (a.tank.watchersCount !== b.tank.watchersCount) {
          return (a.tank.watchersCount - b.tank.watchersCount) * dir;
        }
        return (
          b.tank.tier - a.tank.tier || a.tank.name.localeCompare(b.tank.name)
        );
      }

      if (sortField === "price") {
        const aPrice = a.comparablePrice;
        const bPrice = b.comparablePrice;
        if (aPrice === null && bPrice === null) {
          return (
            b.tank.tier - a.tank.tier || a.tank.name.localeCompare(b.tank.name)
          );
        }
        if (aPrice === null) return 1;
        if (bPrice === null) return -1;
        if (aPrice !== bPrice) return (aPrice - bPrice) * dir;
        return (
          b.tank.tier - a.tank.tier || a.tank.name.localeCompare(b.tank.name)
        );
      }

      // sortField === "lastSold" && sortDir === "asc"
      const aTime = a.lastSoldMs;
      const bTime = b.lastSoldMs;
      if (aTime === null && bTime === null) {
        return (
          b.tank.tier - a.tank.tier || a.tank.name.localeCompare(b.tank.name)
        );
      }
      if (aTime === null) return 1;
      if (bTime === null) return -1;
      if (aTime !== bTime) return (aTime - bTime) * dir;
      return (
        b.tank.tier - a.tank.tier || a.tank.name.localeCompare(b.tank.name)
      );
    });
    return sorted;
  }, [
    indexedTanks,
    deferredSearch,
    selectedTiers,
    selectedNations,
    selectedTypes,
    onlyOnSale,
    onlyWithHistory,
    onlySubscribed,
    subscribedIds,
    sortField,
    sortDir,
  ]);

  const handleOpenHistory = useCallback(async (tank: TankWithSaleSummary) => {
    setHistoryTank(tank);
    const cached = historyCacheRef.current.get(tank.tankId);
    if (cached) {
      setHistoryRows(cached);
      setHistoryLoading(false);
      return;
    }

    setHistoryRows([]);
    setHistoryLoading(true);
    try {
      const res = await fetch(`/api/tanks/${tank.tankId}`);
      if (res.ok) {
        const data = await res.json();
        const rows: TankHistoryEntry[] = data.sales ?? [];
        historyCacheRef.current.set(tank.tankId, rows);
        setHistoryRows(rows);
      }
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const handleOpenSubscribe = useCallback((tank: TankWithSaleSummary) => {
    setSubscribeTank(tank);
    setSubFeedback(null);
    setSubmittedEmail(null);
  }, []);

  async function handleSubscribe(e: React.FormEvent) {
    e.preventDefault();
    if (!subscribeTank) return;
    const trimmedEmail = email.trim();
    setSubmitting(true);
    setSubFeedback(null);

    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmedEmail, tankId: subscribeTank.tankId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSubFeedback({
          type: "error",
          text: data.error || "Could not create alert subscription.",
        });
      } else {
        setSubmittedEmail(trimmedEmail);
        setSubFeedback({
          type: "success",
          text: data.message || "Confirmation email sent!",
        });
        if (data.status === "verification_sent") {
          setPendingIds((prev) => new Set([...prev, subscribeTank.tankId]));
        }
        setEmail("");
      }
    } catch {
      setSubFeedback({
        type: "error",
        text: "Network error. Please try again.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Redirect notices from confirm / unsubscribe */}
      {notice === "confirmed" && (
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertTitle>Subscription confirmed</AlertTitle>
          <AlertDescription>
            Email alerts are now active
            {noticeTank ? ` for ${noticeTank}` : ""}. You will be notified
            automatically when it goes on sale.
          </AlertDescription>
        </Alert>
      )}
      {notice === "unsubscribed" && (
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertTitle>Unsubscribed</AlertTitle>
          <AlertDescription>
            You will no longer receive alerts
            {noticeTank ? ` for ${noticeTank}` : ""}.
          </AlertDescription>
        </Alert>
      )}
      {notice === "invalid_token" && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Invalid link</AlertTitle>
          <AlertDescription>
            That confirmation or unsubscribe link is invalid or already used.
          </AlertDescription>
        </Alert>
      )}

      {/* Header + live data freshness */}
      <section className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            WoT EU Tank Sales
          </h1>
          <p className="text-sm text-muted-foreground">
            EU premium tank sale history and email alerts when a tank comes back
            to the shop.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border bg-card px-3.5 py-2 text-xs text-muted-foreground shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:shadow-none">
          <div
            className="inline-flex items-center gap-2"
            title={
              freshness.lastCheckedAt
                ? `Last checked: ${new Date(freshness.lastCheckedAt).toUTCString()}`
                : undefined
            }
          >
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            <span>
              Last refreshed{" "}
              <strong className="font-medium text-foreground">
                {freshness.lastCheckedAt
                  ? formatRelativeTime(freshness.lastCheckedAt)
                  : "not yet"}
              </strong>
              {freshness.lastCheckedAt && (
                <span className="hidden sm:inline">
                  {" "}
                  (
                  {new Date(freshness.lastCheckedAt).toLocaleString("en-GB", {
                    day: "2-digit",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone: "UTC",
                  })}{" "}
                  UTC)
                </span>
              )}
            </span>
          </div>
          {freshness.lastTankSyncAt && (
            <span className="hidden md:inline text-muted-foreground/80">
              · Catalog{" "}
              {DATE_SHORT_FMT.format(new Date(freshness.lastTankSyncAt))}
            </span>
          )}
        </div>
      </section>

      {/* Setup guide when DB is not connected or empty */}
      {(!configured || initialTanks.length === 0) && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>
            {!configured
              ? "Database not connected yet"
              : "Database connected — waiting for initial sync"}
          </AlertTitle>
          <AlertDescription className="w-full space-y-2">
            <p>
              {!configured
                ? "Add DATABASE_URL and WG_APPLICATION_ID to .env.local (see .env.example), then run:"
                : "Run these commands once to populate the catalog and scan the latest WoT EU offers:"}
            </p>
            <pre className="w-full overflow-x-auto rounded-md border bg-muted px-3 py-2 text-xs text-foreground">
{`npm run db:push
npm run sync:tanks
npm run check:offers`}
            </pre>
          </AlertDescription>
        </Alert>
      )}

      {/* WoT-style garage filter bar (inspired by Tomato.gg & Skill4ltu.eu) */}
      <Card className="py-3 gap-0">
        <CardContent className="px-4 space-y-2.5">
          {/* Row 1: Search + Nation Flags + Tank Class Icons + Roman Tiers */}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2.5">
            {/* Search input */}
            <div className="relative w-full sm:w-[210px] shrink-0">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search vehicles..."
                className="h-8 pl-8 pr-7 text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="hidden xl:block h-5 w-px bg-border shrink-0" />

            {/* Nation flag multi-select strip */}
            <div
              role="group"
              aria-label="Filter by nation"
              className="flex flex-wrap items-center gap-0.5 rounded-md border border-border/80 bg-background/55 dark:bg-input/20 p-0.5"
            >
              {WOT_NATION_ORDER.map((nation) => {
                const active = selectedNations.has(nation);
                const dimmed = selectedNations.size > 0 && !active;
                const label = NATION_LABELS[nation] ?? nation;
                return (
                  <button
                    key={nation}
                    type="button"
                    onClick={() => toggleNation(nation)}
                    aria-pressed={active}
                    title={label}
                    className={`inline-flex h-7 w-8 items-center justify-center rounded-[4px] transition cursor-pointer ${
                      active
                        ? "bg-accent ring-1 ring-foreground/45 shadow-xs"
                        : "hover:bg-accent/70"
                    } ${dimmed ? "opacity-35 hover:opacity-80" : "opacity-100"}`}
                  >
                    <NationFlag nation={nation} />
                  </button>
                );
              })}
            </div>

            <div className="hidden xl:block h-5 w-px bg-border shrink-0" />

            {/* Tank class geometric icons multi-select strip */}
            <div
              role="group"
              aria-label="Filter by vehicle class"
              className="flex items-center gap-0.5 rounded-md border border-border/80 bg-background/55 dark:bg-input/20 p-0.5"
            >
              {WOT_CLASS_ORDER.map((type) => {
                const active = selectedTypes.has(type);
                const label = TYPE_LABELS[type] ?? type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => toggleType(type)}
                    aria-pressed={active}
                    title={label}
                    className={`inline-flex h-7 w-7 items-center justify-center rounded-[4px] transition cursor-pointer ${
                      active
                        ? "bg-primary text-primary-foreground shadow-xs"
                        : "text-muted-foreground hover:bg-accent hover:text-foreground"
                    }`}
                  >
                    <TankClassIcon type={type} className="h-3.5 w-3.5" />
                  </button>
                );
              })}
            </div>

            <div className="hidden xl:block h-5 w-px bg-border shrink-0" />

            {/* Roman numeral tier multi-select strip */}
            <div
              role="group"
              aria-label="Filter by tier"
              className="flex flex-wrap items-center gap-0.5 rounded-md border border-border/80 bg-background/55 dark:bg-input/20 p-0.5"
            >
              {availableTiers.map((tier) => {
                const active = selectedTiers.has(tier);
                const roman = TIER_ROMAN[tier] ?? String(tier);
                return (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => toggleTier(tier)}
                    aria-pressed={active}
                    title={`Tier ${roman} (${tier})`}
                    className={`inline-flex h-7 min-w-[28px] items-center justify-center rounded-[4px] px-1.5 font-mono text-xs transition cursor-pointer ${
                      active
                        ? "bg-primary text-primary-foreground font-semibold shadow-xs"
                        : "text-muted-foreground hover:bg-accent hover:text-foreground"
                    }`}
                  >
                    {roman}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Row 2: Quick Status Toggles + Result Count + Reset + Sort */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setOnlyOnSale((v) => !v)}
                aria-pressed={onlyOnSale}
                className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition cursor-pointer ${
                  onlyOnSale
                    ? "border-emerald-700/35 bg-emerald-700/12 text-emerald-800 dark:border-emerald-400/40 dark:bg-emerald-400/15 dark:text-emerald-300"
                    : "border-border bg-background/55 text-muted-foreground hover:bg-accent hover:text-foreground dark:bg-input/20"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    onlyOnSale
                      ? "bg-emerald-600 dark:bg-emerald-400"
                      : "bg-emerald-500/70"
                  }`}
                />
                On Sale Now
              </button>

              <button
                type="button"
                onClick={() => setOnlyWithHistory((v) => !v)}
                aria-pressed={onlyWithHistory}
                className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition cursor-pointer ${
                  onlyWithHistory
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background/55 text-muted-foreground hover:bg-accent hover:text-foreground dark:bg-input/20"
                }`}
              >
                <History className="h-3.5 w-3.5" />
                Has Sale History
              </button>

              {subscribedIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => setOnlySubscribed((v) => !v)}
                  aria-pressed={onlySubscribed}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition cursor-pointer ${
                    onlySubscribed
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background/55 text-muted-foreground hover:bg-accent hover:text-foreground dark:bg-input/20"
                  }`}
                >
                  <Bell className="h-3.5 w-3.5" />
                  My Alerts ({subscribedIds.size})
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 text-xs text-muted-foreground">
              <span className="tabular-nums">
                Showing{" "}
                <strong className="text-foreground">
                  {filteredTanks.length}
                </strong>
                {hasActiveFilters && (
                  <span> / {initialTanks.length}</span>
                )}
              </span>

              <Button
                type="button"
                variant={hasActiveFilters ? "secondary" : "outline"}
                size="sm"
                onClick={resetAllFilters}
                disabled={!hasActiveFilters}
                className="h-7 px-2.5 text-xs gap-1.5"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </Button>

              <Select
                value={`${sortField}:${sortDir}`}
                onValueChange={(v) => {
                  const [f, d] = v.split(":") as [SortField, SortDir];
                  setSortField(f);
                  setSortDir(d);
                }}
              >
                <SelectTrigger className="h-7 w-[200px] text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="lastSold:desc">
                    Last Sold: Most Recent
                  </SelectItem>
                  <SelectItem value="lastSold:asc">
                    Last Sold: Most Days Ago
                  </SelectItem>
                  <SelectItem value="price:desc">
                    Price: Highest → Lowest
                  </SelectItem>
                  <SelectItem value="price:asc">
                    Price: Lowest → Highest
                  </SelectItem>
                  <SelectItem value="watchers:desc">
                    Alerts: Most Watched
                  </SelectItem>
                  <SelectItem value="watchers:asc">
                    Alerts: Least Watched
                  </SelectItem>
                  <SelectItem value="tier:desc">Tier: High → Low</SelectItem>
                  <SelectItem value="tier:asc">Tier: Low → High</SelectItem>
                  <SelectItem value="name:asc">Name: A → Z</SelectItem>
                  <SelectItem value="name:desc">Name: Z → A</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Catalog table */}
      <Card className="py-0 overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="min-w-[210px]">
                <button
                  type="button"
                  onClick={() => toggleSort("name", "asc")}
                  className="inline-flex items-center gap-1.5 hover:text-foreground text-muted-foreground transition cursor-pointer"
                >
                  <span
                    className={
                      sortField === "name"
                        ? "text-foreground font-semibold"
                        : ""
                    }
                  >
                    Tank
                  </span>
                  {renderSortIcon("name")}
                </button>
              </TableHead>
              <TableHead>
                <button
                  type="button"
                  onClick={() => toggleSort("tier", "desc")}
                  className="inline-flex items-center gap-1.5 hover:text-foreground text-muted-foreground transition cursor-pointer"
                >
                  <span
                    className={
                      sortField === "tier"
                        ? "text-foreground font-semibold"
                        : ""
                    }
                  >
                    Tier &amp; Nation
                  </span>
                  {renderSortIcon("tier")}
                </button>
              </TableHead>
              <TableHead>
                <button
                  type="button"
                  onClick={() => toggleSort("lastSold", "desc")}
                  className="inline-flex items-center gap-1.5 hover:text-foreground text-muted-foreground transition cursor-pointer"
                >
                  <span
                    className={
                      sortField === "lastSold"
                        ? "text-foreground font-semibold"
                        : ""
                    }
                  >
                    Last Sold
                  </span>
                  {renderSortIcon("lastSold")}
                </button>
              </TableHead>
              <TableHead>
                <button
                  type="button"
                  onClick={() => toggleSort("price", "desc")}
                  className="inline-flex items-center gap-1.5 hover:text-foreground text-muted-foreground transition cursor-pointer"
                >
                  <span
                    className={
                      sortField === "price"
                        ? "text-foreground font-semibold"
                        : ""
                    }
                  >
                    Price &amp; Channel
                  </span>
                  {renderSortIcon("price")}
                </button>
              </TableHead>
              <TableHead>
                <button
                  type="button"
                  onClick={() => toggleSort("watchers", "desc")}
                  className="inline-flex items-center gap-1.5 hover:text-foreground text-muted-foreground transition cursor-pointer"
                >
                  <span
                    className={
                      sortField === "watchers"
                        ? "text-foreground font-semibold"
                        : ""
                    }
                  >
                    Alerts
                  </span>
                  {renderSortIcon("watchers")}
                </button>
              </TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredTanks.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={6}
                  className="py-12 text-center text-muted-foreground"
                >
                  No tanks match your current filters.
                </TableCell>
              </TableRow>
            ) : (
              filteredTanks.map((item) => {
                const isSubscribed = subscribedIds.has(item.tank.tankId);
                const isPending =
                  !isSubscribed && pendingIds.has(item.tank.tankId);

                return (
                  <TankRow
                    key={item.tank.tankId}
                    item={item}
                    isSubscribed={isSubscribed}
                    isPending={isPending}
                    onOpenHistory={handleOpenHistory}
                    onOpenSubscribe={handleOpenSubscribe}
                  />
                );
              })
            )}
          </TableBody>
        </Table>
      </Card>

      {/* Subscribe Dialog */}
      <Dialog
        open={Boolean(subscribeTank)}
        onOpenChange={(open) => {
          if (!open) {
            setSubscribeTank(null);
            setSubmittedEmail(null);
            setSubFeedback(null);
          }
        }}
      >
        <DialogContent>
          {submittedEmail && subFeedback?.type === "success" && subscribeTank ? (
            <div className="space-y-5 py-2 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-emerald-500/40 bg-emerald-500/15 text-emerald-500 animate-pop-in">
                <MailCheck className="h-7 w-7" />
              </div>

              <DialogHeader className="sm:text-center">
                <DialogTitle className="text-xl">Check your inbox!</DialogTitle>
                <DialogDescription className="text-sm leading-relaxed">
                  We sent a confirmation link to{" "}
                  <strong className="font-semibold text-foreground break-all">
                    {submittedEmail}
                  </strong>{" "}
                  for{" "}
                  <strong className="font-semibold text-foreground">
                    Tier {TIER_ROMAN[subscribeTank.tier]} {subscribeTank.name}
                  </strong>
                  .
                </DialogDescription>
              </DialogHeader>

              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs leading-relaxed text-emerald-700 dark:text-emerald-300">
                Click the link in your email to activate your alert. If you
                already confirmed this tank earlier, you&apos;re all set — check
                your spam folder if nothing arrives within a minute.
              </div>

              <div className="space-y-2 pt-1">
                <Button
                  type="button"
                  onClick={() => {
                    setSubscribeTank(null);
                    setSubmittedEmail(null);
                    setSubFeedback(null);
                  }}
                  className="w-full bg-emerald-600 text-white hover:bg-emerald-500 dark:bg-emerald-600 dark:hover:bg-emerald-500 animate-pop-in"
                >
                  <Check className="h-4 w-4" strokeWidth={2.5} />
                  Email Sent — Done
                </Button>
                <button
                  type="button"
                  onClick={() => {
                    setSubmittedEmail(null);
                    setSubFeedback(null);
                  }}
                  className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground cursor-pointer"
                >
                  Typed the wrong email? Try another address
                </button>
              </div>
            </div>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>
                  {subscribeTank && subscribedIds.has(subscribeTank.tankId)
                    ? "Alert Already Active"
                    : "Get Sale Alerts"}
                </DialogTitle>
                <DialogDescription>
                  {subscribeTank ? (
                    subscribedIds.has(subscribeTank.tankId) ? (
                      <>
                        You are already subscribed to email alerts for{" "}
                        <strong className="text-foreground">
                          Tier {TIER_ROMAN[subscribeTank.tier]}{" "}
                          {subscribeTank.name}
                        </strong>
                        . Use the unsubscribe link in any alert email to cancel,
                        or add another email address below.
                      </>
                    ) : (
                      <>
                        Notify me when{" "}
                        <strong className="text-foreground">
                          Tier {TIER_ROMAN[subscribeTank.tier]}{" "}
                          {subscribeTank.name}
                        </strong>{" "}
                        goes on sale on WoT EU. Double opt-in &amp; one-click
                        unsubscribe included.
                      </>
                    )
                  ) : null}
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={handleSubscribe} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="subscribe-email">Email address</Label>
                  <Input
                    id="subscribe-email"
                    type="email"
                    required
                    autoFocus
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                  />
                </div>

                {subFeedback?.type === "error" && (
                  <Alert variant="destructive">
                    <AlertDescription>{subFeedback.text}</AlertDescription>
                  </Alert>
                )}

                <Button type="submit" disabled={submitting} className="w-full">
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Sending confirmation...
                    </>
                  ) : (
                    "Subscribe to Alerts"
                  )}
                </Button>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Sale History Dialog */}
      <Dialog
        open={Boolean(historyTank)}
        onOpenChange={(open) => {
          if (!open) setHistoryTank(null);
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {historyTank
                ? `Tier ${TIER_ROMAN[historyTank.tier]} ${historyTank.name}`
                : "Sale History"}
            </DialogTitle>
            <DialogDescription>
              {historyTank
                ? `${formatNation(historyTank.nation)} · ${formatTankType(historyTank.type)}${
                    historyTank.priceGold
                      ? ` · Base ${historyTank.priceGold.toLocaleString("en-US")} Gold`
                      : ""
                  }`
                : null}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 pt-1">
            {historyLoading ? (
              <div className="py-8 text-center text-sm text-muted-foreground">
                Loading sale history...
              </div>
            ) : historyRows.length === 0 ? (
              <div className="rounded-lg border bg-muted/40 p-5 text-center text-sm text-muted-foreground">
                No sales recorded for this tank yet. Subscribe to be alerted the
                next time it appears.
              </div>
            ) : (
              historyRows.map((row) => (
                <div
                  key={row.id}
                  className="rounded-lg border bg-card p-4 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="secondary">
                        {formatChannel(row.channel)}
                      </Badge>
                      {row.priceLabel && (
                        <span className="text-sm font-semibold tabular-nums text-foreground">
                          {row.priceLabel}
                        </span>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <Calendar className="h-3.5 w-3.5" />
                      {DATE_LONG_FMT.format(new Date(row.startsAt))}
                      {row.endsAt
                        ? ` – ${DATE_LONG_FMT.format(new Date(row.endsAt))}`
                        : ""}
                    </span>
                  </div>
                  {row.sourceTitle && (
                    <div className="text-sm font-medium text-foreground">
                      {row.sourceTitle}
                    </div>
                  )}
                  {row.notes && (
                    <div className="text-xs text-muted-foreground">
                      {row.notes}
                    </div>
                  )}
                  {sanitizeHttpUrl(row.sourceUrl) && (
                    <a
                      href={sanitizeHttpUrl(row.sourceUrl)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 pt-1 text-xs font-medium text-foreground underline underline-offset-4 hover:text-muted-foreground"
                    >
                      Official announcement{" "}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
