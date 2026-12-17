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
  Calendar,
  Check,
  CheckCircle2,
  ExternalLink,
  Loader2,
  MailCheck,
  Search,
} from "lucide-react";
import {
  TankRow,
  type IndexedTank,
  type TankPriceDisplay,
} from "@/components/TankRow";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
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
  const [tierFilter, setTierFilter] = useState<string>("all");
  const [nationFilter, setNationFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [onlyOnSale, setOnlyOnSale] = useState(false);
  const [onlyWithHistory, setOnlyWithHistory] = useState(false);
  const [onlySubscribed, setOnlySubscribed] = useState(false);
  const [sortField, setSortField] = useState<SortField>("lastSold");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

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
    const tierNum = tierFilter === "all" ? null : Number(tierFilter);

    const list = indexedTanks.filter((item) => {
      const t = item.tank;
      if (q && !item.searchKey.includes(q)) return false;
      if (tierNum !== null && t.tier !== tierNum) return false;
      if (nationFilter !== "all" && t.nation !== nationFilter) return false;
      if (typeFilter !== "all" && t.type !== typeFilter) return false;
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
    tierFilter,
    nationFilter,
    typeFilter,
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

      {/* Filter bar */}
      <Card className="py-4 gap-4">
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative lg:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search tank name (e.g. Bourrasque, Tornvagn, ELC)..."
                className="pl-9"
              />
            </div>

            <Select value={tierFilter} onValueChange={setTierFilter}>
              <SelectTrigger aria-label="Filter by tier">
                <SelectValue placeholder="All Tiers" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Tiers</SelectItem>
                {[10, 9, 8, 7, 6, 5, 4, 3, 2].map((t) => (
                  <SelectItem key={t} value={String(t)}>
                    Tier {TIER_ROMAN[t]} ({t})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={nationFilter} onValueChange={setNationFilter}>
              <SelectTrigger aria-label="Filter by nation">
                <SelectValue placeholder="All Nations" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Nations</SelectItem>
                {Object.entries(NATION_LABELS).map(([key, label]) => (
                  <SelectItem key={key} value={key}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger aria-label="Filter by tank class">
                <SelectValue placeholder="All Classes" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Classes</SelectItem>
                {Object.entries(TYPE_LABELS).map(([key, label]) => (
                  <SelectItem key={key} value={key}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t pt-3">
            <div className="flex flex-wrap items-center gap-5">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="only-on-sale"
                  checked={onlyOnSale}
                  onCheckedChange={(v) => setOnlyOnSale(Boolean(v))}
                />
                <Label
                  htmlFor="only-on-sale"
                  className="text-xs font-medium text-foreground/80 cursor-pointer"
                >
                  On sale right now only
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="only-with-history"
                  checked={onlyWithHistory}
                  onCheckedChange={(v) => setOnlyWithHistory(Boolean(v))}
                />
                <Label
                  htmlFor="only-with-history"
                  className="text-xs font-medium text-foreground/80 cursor-pointer"
                >
                  Has recorded sale history
                </Label>
              </div>
              {subscribedIds.size > 0 && (
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="only-subscribed"
                    checked={onlySubscribed}
                    onCheckedChange={(v) => setOnlySubscribed(Boolean(v))}
                  />
                  <Label
                    htmlFor="only-subscribed"
                    className="text-xs font-medium text-foreground/80 cursor-pointer"
                  >
                    My alerts ({subscribedIds.size})
                  </Label>
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span>
                Showing{" "}
                <strong className="text-foreground">
                  {filteredTanks.length}
                </strong>{" "}
                tanks
              </span>
              <Select
                value={`${sortField}:${sortDir}`}
                onValueChange={(v) => {
                  const [f, d] = v.split(":") as [SortField, SortDir];
                  setSortField(f);
                  setSortDir(d);
                }}
              >
                <SelectTrigger className="h-8 w-[210px] text-xs">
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
