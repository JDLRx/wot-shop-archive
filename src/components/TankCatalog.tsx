"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  Search,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
} from "@/components/ui/card";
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
  initialSubscribedTankIds: number[];
  freshness: DataFreshness;
  notice?: string | null;
  noticeTank?: string | null;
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

function getPriceDisplay(tank: TankWithSaleSummary): {
  primary: string | null;
  unit: string | null;
  sublabel: string;
  isBaseEstimate: boolean;
} {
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
    // Only show actual currency prices in the Price column (not discount/bundle blurbs)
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
      sublabel: channelLabel ? `${channelLabel} · base gold` : "Base gold value",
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
      // Normalize EUR roughly to gold scale only if mixed with gold, or keep numeric value
      if (sale.currency === "EUR") return num * 250;
      return num;
    }
  }
  if (tank.priceGold && tank.priceGold > 0) {
    return tank.priceGold;
  }
  return null;
}

type SortField = "lastSold" | "price" | "watchers" | "tier" | "name";
type SortDir = "asc" | "desc";

export function TankCatalog({
  configured,
  initialTanks,
  initialSubscribedTankIds,
  freshness,
  notice,
  noticeTank,
}: TankCatalogProps) {
  const [search, setSearch] = useState("");
  const [tierFilter, setTierFilter] = useState<string>("all");
  const [nationFilter, setNationFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [onlyOnSale, setOnlyOnSale] = useState(false);
  const [onlyWithHistory, setOnlyWithHistory] = useState(false);
  const [onlySubscribed, setOnlySubscribed] = useState(false);
  const [sortField, setSortField] = useState<SortField>("lastSold");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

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

  // Track subscribed (confirmed via cookie) & pending (awaiting inbox click) tank IDs
  const [subscribedIds, setSubscribedIds] = useState<Set<number>>(
    () => new Set(initialSubscribedTankIds)
  );
  const [pendingIds, setPendingIds] = useState<Set<number>>(() => new Set());

  // Subscribe dialog state
  const [subscribeTank, setSubscribeTank] =
    useState<TankWithSaleSummary | null>(null);
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [subFeedback, setSubFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Sale history dialog state
  const [historyTank, setHistoryTank] = useState<TankWithSaleSummary | null>(
    null
  );
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyRows, setHistoryRows] = useState<TankHistoryEntry[]>([]);

  const filteredTanks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = initialTanks.filter((t) => {
      if (
        q &&
        !t.name.toLowerCase().includes(q) &&
        !t.shortName.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (tierFilter !== "all" && t.tier !== Number(tierFilter)) return false;
      if (nationFilter !== "all" && t.nation !== nationFilter) return false;
      if (typeFilter !== "all" && t.type !== typeFilter) return false;
      if (onlyOnSale && !t.isOnSaleNow) return false;
      if (onlyWithHistory && t.saleCount === 0) return false;
      if (onlySubscribed && !subscribedIds.has(t.tankId)) return false;
      return true;
    });

    const sorted = [...list];
    const dir = sortDir === "desc" ? -1 : 1;

    sorted.sort((a, b) => {
      if (sortField === "name") {
        return a.name.localeCompare(b.name) * dir;
      }

      if (sortField === "tier") {
        if (a.tier !== b.tier) return (a.tier - b.tier) * dir;
        return a.name.localeCompare(b.name);
      }

      if (sortField === "watchers") {
        if (a.watchersCount !== b.watchersCount) {
          return (a.watchersCount - b.watchersCount) * dir;
        }
        return b.tier - a.tier || a.name.localeCompare(b.name);
      }

      if (sortField === "price") {
        const aPrice = getComparablePrice(a);
        const bPrice = getComparablePrice(b);
        // Always keep unknown prices at the bottom regardless of asc/desc
        if (aPrice === null && bPrice === null) {
          return b.tier - a.tier || a.name.localeCompare(b.name);
        }
        if (aPrice === null) return 1;
        if (bPrice === null) return -1;
        if (aPrice !== bPrice) return (aPrice - bPrice) * dir;
        return b.tier - a.tier || a.name.localeCompare(b.name);
      }

      // sortField === "lastSold"
      const aTime = a.lastSale ? new Date(a.lastSale.startsAt).getTime() : null;
      const bTime = b.lastSale ? new Date(b.lastSale.startsAt).getTime() : null;
      // Always keep "Not recorded yet" tanks at the bottom
      if (aTime === null && bTime === null) {
        return b.tier - a.tier || a.name.localeCompare(b.name);
      }
      if (aTime === null) return 1;
      if (bTime === null) return -1;
      if (sortDir === "desc" && a.isOnSaleNow !== b.isOnSaleNow) {
        return a.isOnSaleNow ? -1 : 1;
      }
      if (aTime !== bTime) return (aTime - bTime) * dir;
      return b.tier - a.tier || a.name.localeCompare(b.name);
    });
    return sorted;
  }, [
    initialTanks,
    search,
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

  async function openHistory(tank: TankWithSaleSummary) {
    setHistoryTank(tank);
    setHistoryRows([]);
    setHistoryLoading(true);
    try {
      const res = await fetch(`/api/tanks/${tank.tankId}`);
      if (res.ok) {
        const data = await res.json();
        setHistoryRows(data.sales ?? []);
      }
    } finally {
      setHistoryLoading(false);
    }
  }

  async function handleSubscribe(e: React.FormEvent) {
    e.preventDefault();
    if (!subscribeTank) return;
    setSubmitting(true);
    setSubFeedback(null);

    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, tankId: subscribeTank.tankId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSubFeedback({
          type: "error",
          text: data.error || "Could not create alert subscription.",
        });
      } else {
        setSubFeedback({
          type: "success",
          text: data.message || "Check your inbox to confirm your alert!",
        });
        if (data.status === "already_subscribed") {
          setSubscribedIds((prev) => new Set([...prev, subscribeTank.tankId]));
        } else if (data.status === "verification_sent") {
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

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border bg-card px-3.5 py-2 text-xs text-muted-foreground">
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
              {new Date(freshness.lastTankSyncAt).toLocaleDateString("en-GB", {
                day: "2-digit",
                month: "short",
              })}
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
                  className="text-xs font-normal text-muted-foreground cursor-pointer"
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
                  className="text-xs font-normal text-muted-foreground cursor-pointer"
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
                    className="text-xs font-normal text-muted-foreground cursor-pointer"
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
                  <span className={sortField === "name" ? "text-foreground font-semibold" : ""}>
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
                  <span className={sortField === "tier" ? "text-foreground font-semibold" : ""}>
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
                  <span className={sortField === "lastSold" ? "text-foreground font-semibold" : ""}>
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
                  <span className={sortField === "price" ? "text-foreground font-semibold" : ""}>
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
                  <span className={sortField === "watchers" ? "text-foreground font-semibold" : ""}>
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
              filteredTanks.map((tank) => {
                const price = getPriceDisplay(tank);
                const isSubscribed = subscribedIds.has(tank.tankId);
                const isPending = !isSubscribed && pendingIds.has(tank.tankId);

                return (
                  <TableRow key={tank.tankId}>
                    <TableCell className="whitespace-normal min-w-[210px]">
                      <div className="flex items-center gap-3">
                        <Link
                          href={`/tank/${tank.slug}`}
                          className="shrink-0"
                          aria-label={`View ${tank.name} sale history`}
                        >
                          {tank.bigIcon ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={tank.bigIcon}
                              alt={tank.name}
                              width={72}
                              height={45}
                              loading="lazy"
                              className="h-10 w-16 rounded-md border bg-muted/50 object-contain p-0.5 transition hover:border-foreground/40"
                            />
                          ) : (
                            <div className="h-10 w-16 rounded-md border bg-muted/50" />
                          )}
                        </Link>
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-medium leading-snug text-foreground">
                            <Link
                              href={`/tank/${tank.slug}`}
                              className="hover:underline underline-offset-4"
                            >
                              {tank.name}
                            </Link>
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {formatTankType(tank.type)}
                          </div>
                        </div>
                      </div>
                    </TableCell>

                    <TableCell className="whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <Badge variant="secondary" className="font-mono">
                          {TIER_ROMAN[tank.tier] ?? tank.tier}
                        </Badge>
                        <span className="text-muted-foreground">
                          {formatNation(tank.nation)}
                        </span>
                      </div>
                    </TableCell>

                    <TableCell className="whitespace-nowrap">
                      {tank.isOnSaleNow && tank.lastSale ? (
                        <div className="space-y-1">
                          <Badge
                            variant="default"
                            className="px-1.5 py-0 text-[10px] leading-4"
                          >
                            ON SALE
                          </Badge>
                          <div className="text-xs text-muted-foreground">
                            {tank.lastSale.endsAt
                              ? `Until ${new Date(
                                  tank.lastSale.endsAt
                                ).toLocaleDateString("en-GB", {
                                  day: "2-digit",
                                  month: "short",
                                })}`
                              : `Since ${new Date(
                                  tank.lastSale.startsAt
                                ).toLocaleDateString("en-GB", {
                                  day: "2-digit",
                                  month: "short",
                                })}`}
                          </div>
                        </div>
                      ) : tank.lastSale ? (
                        <div>
                          <div className="font-medium text-foreground">
                            {formatRelativeDays(tank.lastSale.startsAt)}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {new Date(tank.lastSale.startsAt).toLocaleDateString(
                              "en-GB",
                              {
                                day: "2-digit",
                                month: "short",
                                year: "numeric",
                              }
                            )}
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          Not recorded yet
                        </span>
                      )}
                    </TableCell>

                    <TableCell className="max-w-[200px]">
                      <div className="space-y-0.5 overflow-hidden">
                        {price.primary ? (
                          <div className="flex items-baseline gap-1.5 min-w-0">
                            <span
                              title={price.primary}
                              className={
                                price.isBaseEstimate
                                  ? "truncate text-base font-semibold tracking-tight tabular-nums text-foreground/85"
                                  : "truncate text-lg font-bold tracking-tight tabular-nums text-foreground"
                              }
                            >
                              {price.primary}
                            </span>
                            {price.unit && (
                              <span className="shrink-0 text-xs font-medium text-muted-foreground">
                                {price.unit}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-sm font-medium text-muted-foreground">
                            —
                          </span>
                        )}
                        <div
                          title={price.sublabel}
                          className="truncate text-xs text-muted-foreground"
                        >
                          {price.sublabel}
                        </div>
                      </div>
                    </TableCell>

                    <TableCell className="whitespace-nowrap">
                      <span
                        className={
                          tank.watchersCount > 0
                            ? "inline-flex items-center gap-1.5 text-sm font-semibold tabular-nums text-foreground"
                            : "inline-flex items-center gap-1.5 text-sm tabular-nums text-muted-foreground/60"
                        }
                        title={`${tank.watchersCount} active alert subscriber(s)`}
                      >
                        <Bell className="h-3.5 w-3.5" />
                        {tank.watchersCount}
                      </span>
                    </TableCell>

                    <TableCell className="text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {sanitizeHttpUrl(tank.lastSale?.sourceUrl) && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="px-2"
                            asChild
                          >
                            <a
                              href={sanitizeHttpUrl(tank.lastSale?.sourceUrl)!}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Open official WoT EU offer"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              <span className="hidden xl:inline">Offer</span>
                            </a>
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="px-2.5"
                          onClick={() => openHistory(tank)}
                        >
                          <History className="h-3.5 w-3.5" />
                          History
                          {tank.saleCount > 0 ? ` (${tank.saleCount})` : ""}
                        </Button>
                        {isSubscribed ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="px-2.5"
                            onClick={() => {
                              setSubscribeTank(tank);
                              setSubFeedback(null);
                            }}
                          >
                            <Check className="h-3.5 w-3.5" />
                            Subscribed
                          </Button>
                        ) : isPending ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="px-2.5"
                            onClick={() => {
                              setSubscribeTank(tank);
                              setSubFeedback(null);
                            }}
                          >
                            <Clock className="h-3.5 w-3.5" />
                            Pending
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            className="px-2.5"
                            onClick={() => {
                              setSubscribeTank(tank);
                              setSubFeedback(null);
                            }}
                          >
                            <Bell className="h-3.5 w-3.5" />
                            Notify Me
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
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
          if (!open) setSubscribeTank(null);
        }}
      >
        <DialogContent>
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
                      Tier {TIER_ROMAN[subscribeTank.tier]} {subscribeTank.name}
                    </strong>
                    . Use the unsubscribe link in any alert email to cancel, or
                    add another email address below.
                  </>
                ) : (
                  <>
                    Notify me when{" "}
                    <strong className="text-foreground">
                      Tier {TIER_ROMAN[subscribeTank.tier]} {subscribeTank.name}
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
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </div>

            {subFeedback && (
              <Alert
                variant={
                  subFeedback.type === "error" ? "destructive" : "default"
                }
              >
                <AlertDescription>{subFeedback.text}</AlertDescription>
              </Alert>
            )}

            <Button type="submit" disabled={submitting} className="w-full">
              {submitting ? "Sending confirmation..." : "Subscribe to Alerts"}
            </Button>
          </form>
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
                      {new Date(row.startsAt).toLocaleDateString("en-GB", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                      })}
                      {row.endsAt
                        ? ` – ${new Date(row.endsAt).toLocaleDateString("en-GB", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                          })}`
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
