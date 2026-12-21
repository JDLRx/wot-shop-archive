"use client";

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bell,
  BellOff,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  ExternalLink,
  History,
  Info,
  Loader2,
  Mail,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import {
  notifyAlertsChanged,
  openManageAlertsModal,
} from "@/components/ManageAlertsButton";
import {
  TankMobileCard,
  TankRow,
  type IndexedTank,
  type TankPriceDisplay,
} from "@/components/TankRow";
import {
  NationFlag,
  TankClassIcon,
  WotIconSprite,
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
  compactSearchText,
  foldSearchText,
  formatChannel,
  formatNation,
  formatRelativeDays,
  getEffectiveLastSoldDate,
  formatRelativeTime,
  formatTankType,
  getTankAcquisitionInfo,
  isBattlePassTokenTank,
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
  priceAmount: string | null;
  currency: string | null;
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
type SourceFilter =
  | "all"
  | "shop"
  | "battle_pass"
  | "loot_boxes"
  | "event"
  | "rewards";

const VALID_SOURCE_FILTERS = new Set<SourceFilter>([
  "all",
  "shop",
  "battle_pass",
  "loot_boxes",
  "event",
  "rewards",
]);

function getTankSourceGroup(
  tank: TankWithSaleSummary
): Exclude<SourceFilter, "all"> {
  const acquisition = getTankAcquisitionInfo(tank.tankId);
  if (acquisition) {
    return acquisition.source === "battle_pass_tokens"
      ? "battle_pass"
      : "rewards";
  }
  const ch = tank.lastSale?.channel;
  if (ch === "loot_boxes") return "loot_boxes";
  if (ch === "battle_pass") return "battle_pass";
  if (ch === "event") return "event";
  if (!tank.lastSale && isBattlePassTokenTank(tank.tankId)) {
    return "battle_pass";
  }
  return "shop";
}

const PAGE_SIZE = 50;
const LAST_EMAIL_STORAGE_KEY = "wotalerts_last_email";
const VALID_SORT_FIELDS = new Set<SortField>([
  "lastSold",
  "price",
  "watchers",
  "tier",
  "name",
]);
const VALID_NATIONS = new Set<string>(WOT_NATION_ORDER);
const VALID_CLASSES = new Set<string>(WOT_CLASS_ORDER);

function readStoredEmail(): string {
  try {
    return window.localStorage.getItem(LAST_EMAIL_STORAGE_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

function saveStoredEmail(value: string) {
  try {
    if (value) window.localStorage.setItem(LAST_EMAIL_STORAGE_KEY, value);
    else window.localStorage.removeItem(LAST_EMAIL_STORAGE_KEY);
  } catch {
    // Ignore storage errors in private/restricted browsers
  }
}

function formatHistoryPrice(row: TankHistoryEntry): string | null {
  if (row.priceAmount && row.currency) {
    const num = Number(row.priceAmount);
    if (!Number.isNaN(num) && num > 0) {
      if (row.currency === "EUR") return `€${num.toFixed(2)}`;
      if (row.currency === "GOLD") {
        return `${Math.round(num).toLocaleString("en-US")} Gold`;
      }
      if (row.currency === "BONDS") {
        return `${Math.round(num).toLocaleString("en-US")} Bonds`;
      }
    }
  }
  if (row.priceLabel) {
    const trimmed = row.priceLabel.trim();
    if (
      trimmed.length <= 26 &&
      /\d/.test(trimmed) &&
      /(€|\bEUR\b|\bGold\b|\bBonds\b)/i.test(trimmed)
    ) {
      return trimmed;
    }
  }
  return null;
}

function buildPaginationRange(
  current: number,
  total: number
): (number | "ellipsis")[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: (number | "ellipsis")[] = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) pages.push("ellipsis");
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < total - 1) pages.push("ellipsis");
  pages.push(total);
  return pages;
}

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
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterCount = selectedNations.size + selectedTypes.size + selectedTiers.size;
  const [onlyOnSale, setOnlyOnSale] = useState(false);
  const [onlyWithHistory, setOnlyWithHistory] = useState(false);
  const [onlySubscribed, setOnlySubscribed] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const sourceBarRef = useRef<HTMLDivElement>(null);
  const activeSourceRef = useRef<HTMLButtonElement>(null);

  // Reveal the selected pill on shared links and after resetting filters.
  useEffect(() => {
    const pill = activeSourceRef.current;
    const bar = sourceBarRef.current;
    if (pill && bar && bar.scrollWidth > bar.clientWidth) {
      bar.scrollLeft = pill.offsetLeft - (bar.clientWidth - pill.offsetWidth) / 2;
    }
  }, [sourceFilter]);

  const [sortField, setSortField] = useState<SortField>("lastSold");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [currentPage, setCurrentPage] = useState(1);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const urlHydratedRef = useRef(false);
  const catalogTopRef = useRef<HTMLDivElement | null>(null);

  const searchBarRef = useRef<HTMLDivElement>(null);

  // The navbar changes height at sm. Keep pagination jumps below both sticky rows.
  useEffect(() => {
    const navbar = document.querySelector("body > header");
    const searchBar = searchBarRef.current;
    const results = catalogTopRef.current;
    if (!navbar || !searchBar || !results) return;

    const measure = () => {
      const top = navbar.getBoundingClientRect().height;
      searchBar.style.setProperty("--navbar-height", `${top}px`);
      results.style.setProperty("--catalog-offset", `${top + searchBar.offsetHeight + 12}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(navbar);
    observer.observe(searchBar);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const bar = sourceBarRef.current;
    if (!bar) return;

    // Mask the strip so both themes show the card beneath it and taps pass through.
    const updateEdges = () => {
      const remaining = bar.scrollWidth - bar.clientWidth - bar.scrollLeft;
      bar.style.setProperty("--fade-left", bar.scrollLeft > 1 ? "1.5rem" : "0px");
      bar.style.setProperty("--fade-right", remaining > 1 ? "1.5rem" : "0px");
    };
    const observer = new ResizeObserver(updateEdges);
    observer.observe(bar);
    for (const pill of bar.children) observer.observe(pill);
    bar.addEventListener("scroll", updateEdges, { passive: true });
    updateEdges();
    return () => {
      bar.removeEventListener("scroll", updateEdges);
      observer.disconnect();
    };
  }, []);

  const { onSaleCount, battlePassCount, lootBoxesCount, eventCount, rewardsCount } =
    useMemo(() => {
      let onSale = 0;
      let bp = 0;
      let boxes = 0;
      let ev = 0;
      let rewards = 0;
      for (const t of initialTanks) {
        if (t.isOnSaleNow) onSale++;
        const group = getTankSourceGroup(t);
        if (group === "battle_pass") bp++;
        else if (group === "loot_boxes") boxes++;
        else if (group === "event") ev++;
        else if (group === "rewards") rewards++;
      }
      return {
        onSaleCount: onSale,
        battlePassCount: bp,
        lootBoxesCount: boxes,
        eventCount: ev,
        rewardsCount: rewards,
      };
    }, [initialTanks]);

  const availableTiers = useMemo(() => {
    const tierSet = new Set<number>([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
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
    setCurrentPage(1);
  }

  function toggleNation(nation: string) {
    setSelectedNations((prev) => {
      const next = new Set(prev);
      if (next.has(nation)) next.delete(nation);
      else next.add(nation);
      return next;
    });
    setCurrentPage(1);
  }

  function toggleType(type: string) {
    setSelectedTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
    setCurrentPage(1);
  }

  const activeChips = [
    ...Array.from(selectedNations, (nation) => ({
      key: `nation-${nation}`,
      label: formatNation(nation),
      remove: () => toggleNation(nation),
    })),
    ...Array.from(selectedTypes, (type) => ({
      key: `class-${type}`,
      label: formatTankType(type),
      remove: () => toggleType(type),
    })),
    ...Array.from(selectedTiers, (tier) => ({
      key: `tier-${tier}`,
      label: `Tier ${TIER_ROMAN[tier] ?? tier}`,
      remove: () => toggleTier(tier),
    })),
  ];

  const hasActiveFilters =
    search.trim().length > 0 ||
    filterCount > 0 ||
    onlyOnSale ||
    onlyWithHistory ||
    onlySubscribed ||
    sourceFilter !== "all";

  function resetAllFilters() {
    setSearch("");
    setSelectedTiers(new Set());
    setSelectedNations(new Set());
    setSelectedTypes(new Set());
    setOnlyOnSale(false);
    setOnlyWithHistory(false);
    setOnlySubscribed(false);
    setSourceFilter("all");
    setCurrentPage(1);
  }

  // Client-hydrated notice (from /api/confirm or /api/unsubscribe redirect), verified 1-click session,
  // subscribed cookie, remembered email, and shareable URL query filters
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeTank, setNoticeTank] = useState<string | null>(null);
  const [noticeTankTier, setNoticeTankTier] = useState<number | null>(null);
  const [noticeCount, setNoticeCount] = useState<number | null>(null);
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(null);
  const [subscribedIds, setSubscribedIds] = useState<Set<number>>(
    () => new Set()
  );
  const [pendingIds, setPendingIds] = useState<Set<number>>(() => new Set());
  const [busyTankIds, setBusyTankIds] = useState<Set<number>>(() => new Set());
  const [justActivatedId, setJustActivatedId] = useState<number | null>(null);
  const [watchersOverrides, setWatchersOverrides] = useState<
    Record<number, number>
  >({});
  const [instantToast, setInstantToast] = useState<{
    tankId: number;
    tankName: string;
    kind: "added" | "removed";
  } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [removingActiveAlert, setRemovingActiveAlert] = useState(false);

  const showInstantToast = useCallback(
    (tankId: number, tankName: string, kind: "added" | "removed") => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setInstantToast({ tankId, tankName, kind });
      toastTimerRef.current = setTimeout(() => {
        setInstantToast(null);
      }, 4500);
    },
    []
  );

  const refreshVerifiedSession = useCallback(async () => {
    try {
      const res = await fetch("/api/alerts/me", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (data.verified && data.email) {
        setVerifiedEmail(data.email);
        const ids = Array.isArray(data.subscriptions)
          ? data.subscriptions.map((s: { tankId: number }) => s.tankId)
          : [];
        setSubscribedIds(new Set(ids));
      } else {
        setVerifiedEmail(null);
        setSubscribedIds(new Set(readSubscribedFromBrowser()));
      }
    } catch {
      // Fall back silently to cookie state
    }
  }, []);

  useEffect(() => {
    const ids = readSubscribedFromBrowser();
    if (ids.length > 0) {
      setSubscribedIds(new Set(ids));
    }

    const savedEmail = readStoredEmail();
    if (savedEmail) {
      setEmail(savedEmail);
    }

    refreshVerifiedSession();

    const params = new URLSearchParams(window.location.search);
    const n = params.get("notice");
    const t = params.get("tank");
    const tt = Number(params.get("tankTier"));
    const cnt = params.get("count");
    if (n) setNotice(n);
    if (t) setNoticeTank(t);
    if (Number.isInteger(tt) && tt > 0) setNoticeTankTier(tt);
    if (cnt !== null && !Number.isNaN(Number(cnt))) setNoticeCount(Number(cnt));

    const qParam = params.get("q");
    if (qParam) setSearch(qParam);

    const tierParam = params.get("tier");
    if (tierParam) {
      const parsedTiers = tierParam
        .split(",")
        .map((v) => Number(v.trim()))
        .filter((v) => Number.isInteger(v) && v >= 1 && v <= 15);
      if (parsedTiers.length > 0) setSelectedTiers(new Set(parsedTiers));
    }

    const nationParam = params.get("nation");
    if (nationParam) {
      const parsedNations = nationParam
        .split(",")
        .map((v) => v.trim().toLowerCase())
        .filter((v) => VALID_NATIONS.has(v));
      if (parsedNations.length > 0) setSelectedNations(new Set(parsedNations));
    }

    const classParam = params.get("class");
    if (classParam) {
      const parsedClasses = classParam
        .split(",")
        .map((v) => v.trim())
        .filter((v) => VALID_CLASSES.has(v));
      if (parsedClasses.length > 0) setSelectedTypes(new Set(parsedClasses));
    }

    if (params.get("sale") === "1") setOnlyOnSale(true);
    if (params.get("history") === "1") setOnlyWithHistory(true);
    if (params.get("alerts") === "1" && ids.length > 0) setOnlySubscribed(true);

    const sourceParam = params.get("source") as SourceFilter | null;
    if (sourceParam && VALID_SOURCE_FILTERS.has(sourceParam)) {
      setSourceFilter(sourceParam);
    }

    const sortParam = params.get("sort");
    if (sortParam && sortParam.includes(":")) {
      const [f, d] = sortParam.split(":");
      if (
        VALID_SORT_FIELDS.has(f as SortField) &&
        (d === "asc" || d === "desc")
      ) {
        setSortField(f as SortField);
        setSortDir(d);
      }
    }

    const pageParam = Number(params.get("page"));
    if (Number.isInteger(pageParam) && pageParam > 1) {
      setCurrentPage(pageParam);
    }

    urlHydratedRef.current = true;

    const onAlertsChanged = () => {
      refreshVerifiedSession();
    };
    window.addEventListener("wotalerts:alerts-changed", onAlertsChanged);
    return () => {
      window.removeEventListener("wotalerts:alerts-changed", onAlertsChanged);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, [refreshVerifiedSession]);

  function dismissNoticeModal() {
    setNotice(null);
    setNoticeTank(null);
    setNoticeTankTier(null);
    setNoticeCount(null);
  }

  // Keep active filters & page shareable in the browser URL without triggering navigation
  useEffect(() => {
    if (!urlHydratedRef.current) return;
    const params = new URLSearchParams();
    if (notice) params.set("notice", notice);
    if (noticeTank) params.set("tank", noticeTank);
    if (noticeTankTier) params.set("tankTier", String(noticeTankTier));
    if (noticeCount !== null) params.set("count", String(noticeCount));
    if (deferredSearch.trim()) params.set("q", deferredSearch.trim());
    if (selectedTiers.size > 0) {
      params.set(
        "tier",
        Array.from(selectedTiers)
          .sort((a, b) => a - b)
          .join(",")
      );
    }
    if (selectedNations.size > 0) {
      params.set("nation", Array.from(selectedNations).join(","));
    }
    if (selectedTypes.size > 0) {
      params.set("class", Array.from(selectedTypes).join(","));
    }
    if (onlyOnSale) params.set("sale", "1");
    if (onlyWithHistory) params.set("history", "1");
    if (onlySubscribed) params.set("alerts", "1");
    if (sourceFilter !== "all") params.set("source", sourceFilter);
    if (!(sortField === "lastSold" && sortDir === "desc")) {
      params.set("sort", `${sortField}:${sortDir}`);
    }
    if (currentPage > 1) params.set("page", String(currentPage));

    const qs = params.toString();
    const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.replaceState(null, "", nextUrl);
  }, [
    notice,
    noticeTank,
    noticeTankTier,
    noticeCount,
    deferredSearch,
    selectedTiers,
    selectedNations,
    selectedTypes,
    onlyOnSale,
    onlyWithHistory,
    onlySubscribed,
    sourceFilter,
    sortField,
    sortDir,
    currentPage,
  ]);

  // Precompute normalized search strings, numeric timestamps, prices, and formatted labels once
  const indexedTanks = useMemo<IndexedTank[]>(() => {
    const now = new Date();
    return initialTanks.map((tank) => {
      const lastSoldDate = tank.lastSale
        ? getEffectiveLastSoldDate(
            { ...tank.lastSale, isActiveNow: tank.isOnSaleNow },
            now
          )
        : null;
      const endDate = tank.lastSale?.endsAt
        ? new Date(tank.lastSale.endsAt)
        : null;

      return {
        tank,
        searchKey: foldSearchText(`${tank.name} ${tank.shortName}`),
        searchKeyCompact: compactSearchText(`${tank.name} ${tank.shortName}`),
        lastSoldMs: lastSoldDate?.getTime() ?? null,
        comparablePrice: getComparablePrice(tank),
        price: getPriceDisplay(tank),
        safeOfferUrl: sanitizeHttpUrl(tank.lastSale?.sourceUrl),
        lastSoldRelative: lastSoldDate ? formatRelativeDays(lastSoldDate) : "",
        lastSoldDateStr: lastSoldDate ? DATE_LONG_FMT.format(lastSoldDate) : null,
        activeUntilStr: endDate && Number.isFinite(endDate.getTime())
          ? `Until ${DATE_SHORT_FMT.format(endDate)}`
          : lastSoldDate
            ? `Since ${DATE_SHORT_FMT.format(lastSoldDate)}`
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
    type: "success" | "pending" | "error";
    text: string;
    pendingTankName?: string;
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
    setCurrentPage(1);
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
    const q = foldSearchText(deferredSearch).trim();
    const qCompact = compactSearchText(q);

    const list = indexedTanks.filter((item) => {
      const t = item.tank;
      if (
        q &&
        !item.searchKey.includes(q) &&
        !(qCompact && item.searchKeyCompact.includes(qCompact))
      )
        return false;
      if (selectedTiers.size > 0 && !selectedTiers.has(t.tier)) return false;
      if (selectedNations.size > 0 && !selectedNations.has(t.nation))
        return false;
      if (selectedTypes.size > 0 && !selectedTypes.has(t.type)) return false;
      if (onlyOnSale && !t.isOnSaleNow) return false;
      if (onlyWithHistory && t.saleCount === 0) return false;
      if (onlySubscribed && !subscribedIds.has(t.tankId)) return false;
      if (sourceFilter !== "all" && getTankSourceGroup(t) !== sourceFilter)
        return false;
      return true;
    });

    const dir = sortDir === "desc" ? -1 : 1;

    list.sort((a, b) => {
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

      if (sortDir === "desc" && a.tank.isOnSaleNow !== b.tank.isOnSaleNow) {
        return a.tank.isOnSaleNow ? -1 : 1;
      }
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
    return list;
  }, [
    indexedTanks,
    deferredSearch,
    selectedTiers,
    selectedNations,
    selectedTypes,
    onlyOnSale,
    onlyWithHistory,
    onlySubscribed,
    sourceFilter,
    subscribedIds,
    sortField,
    sortDir,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredTanks.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedTanks = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredTanks.slice(start, start + PAGE_SIZE);
  }, [filteredTanks, safePage]);

  const paginationItems = useMemo(
    () => buildPaginationRange(safePage, totalPages),
    [safePage, totalPages]
  );

  function goToPage(page: number, scrollToTop = true) {
    const clamped = Math.max(1, Math.min(page, totalPages));
    setCurrentPage(clamped);
    if (scrollToTop) {
      catalogTopRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }
  }

  function renderPaginationControls(scrollToTop: boolean) {
    return (
      <div className="inline-flex items-center gap-0.5 rounded-md border border-border/80 bg-background/55 dark:bg-input/20 p-0.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => goToPage(1, scrollToTop)}
          disabled={safePage === 1}
          aria-label="First page"
          className="size-9 md:size-6 p-0"
        >
          <ChevronsLeft className="h-3.5 w-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => goToPage(safePage - 1, scrollToTop)}
          disabled={safePage === 1}
          aria-label="Previous page"
          className="size-9 md:size-6 p-0"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </Button>

        <span className="px-2 text-xs font-medium tabular-nums md:hidden" aria-current="page">
          {safePage} / {totalPages}
        </span>
        {paginationItems.map((entry, idx) =>
          entry === "ellipsis" ? (
            <span
              key={`ellipsis-${idx}`}
              className="hidden md:inline px-1.5 text-xs text-muted-foreground select-none"
            >
              …
            </span>
          ) : (
            <Button
              key={entry}
              type="button"
              variant={entry === safePage ? "default" : "ghost"}
              size="sm"
              onClick={() => goToPage(entry, scrollToTop)}
              aria-current={entry === safePage ? "page" : undefined}
              className="hidden md:inline-flex h-6 min-w-[26px] px-1.5 text-xs tabular-nums"
            >
              {entry}
            </Button>
          )
        )}

        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => goToPage(safePage + 1, scrollToTop)}
          disabled={safePage === totalPages}
          aria-label="Next page"
          className="size-9 md:size-6 p-0"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => goToPage(totalPages, scrollToTop)}
          disabled={safePage === totalPages}
          aria-label="Last page"
          className="size-9 md:size-6 p-0"
        >
          <ChevronsRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    );
  }

  async function handleCopyTankLink(slug: string) {
    try {
      const url = `${window.location.origin}/tank/${slug}`;
      await navigator.clipboard.writeText(url);
      setCopiedSlug(slug);
      setTimeout(() => {
        setCopiedSlug((prev) => (prev === slug ? null : prev));
      }, 2000);
    } catch {
      // Clipboard API unavailable
    }
  }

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

  const handleInstantRemove = useCallback(
    async (tankId: number, tankName: string) => {
      setRemovingActiveAlert(true);
      setBusyTankIds((prev) => new Set([...prev, tankId]));
      try {
        const res = await fetch("/api/alerts/me", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tankId }),
        });
        if (res.ok) {
          const data = await res.json();
          setSubscribedIds((prev) => {
            const next = new Set(prev);
            next.delete(tankId);
            return next;
          });
          if (typeof data.watchersCount === "number") {
            setWatchersOverrides((prev) => ({
              ...prev,
              [tankId]: data.watchersCount,
            }));
          }
          setSubscribeTank(null);
          notifyAlertsChanged();
          showInstantToast(tankId, tankName, "removed");
        } else {
          const data = await res.json().catch(() => ({}));
          setSubFeedback({
            type: "error",
            text: data.error || "Could not remove alert.",
          });
        }
      } catch {
        setSubFeedback({
          type: "error",
          text: "Network error. Please try again.",
        });
      } finally {
        setRemovingActiveAlert(false);
        setBusyTankIds((prev) => {
          const next = new Set(prev);
          next.delete(tankId);
          return next;
        });
      }
    },
    [showInstantToast]
  );

  const handleOpenSubscribe = useCallback(
    async (tank: TankWithSaleSummary) => {
      // Verified browser session: 1-click instant subscribe on unsubscribed tanks!
      if (verifiedEmail && !subscribedIds.has(tank.tankId)) {
        setBusyTankIds((prev) => new Set([...prev, tank.tankId]));
        try {
          const res = await fetch("/api/subscribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tankId: tank.tankId }),
          });
          const data = await res.json();
          if (res.ok && data.status === "subscribed_instant") {
            setSubscribedIds((prev) => new Set([...prev, tank.tankId]));
            setPendingIds((prev) => {
              const next = new Set(prev);
              next.delete(tank.tankId);
              return next;
            });
            if (typeof data.watchersCount === "number") {
              setWatchersOverrides((prev) => ({
                ...prev,
                [tank.tankId]: data.watchersCount,
              }));
            }
            setJustActivatedId(tank.tankId);
            setTimeout(() => {
              setJustActivatedId((curr) =>
                curr === tank.tankId ? null : curr
              );
            }, 1400);
            notifyAlertsChanged();
            showInstantToast(tank.tankId, tank.name, "added");
            return;
          }
          setSubscribeTank(tank);
          setSubFeedback({
            type: "error",
            text: data.error || "Could not activate alert.",
          });
          setSubmittedEmail(null);
        } catch {
          setSubscribeTank(tank);
          setSubFeedback({
            type: "error",
            text: "Network error. Please try again.",
          });
          setSubmittedEmail(null);
        } finally {
          setBusyTankIds((prev) => {
            const next = new Set(prev);
            next.delete(tank.tankId);
            return next;
          });
        }
        return;
      }

      setSubscribeTank(tank);
      setSubFeedback(null);
      setSubmittedEmail(null);
    },
    [verifiedEmail, subscribedIds, showInstantToast]
  );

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
      } else if (data.status === "subscribed_instant") {
        setSubscribedIds((prev) => new Set([...prev, subscribeTank.tankId]));
        if (typeof data.watchersCount === "number") {
          setWatchersOverrides((prev) => ({
            ...prev,
            [subscribeTank.tankId]: data.watchersCount,
          }));
        }
        setSubscribeTank(null);
        notifyAlertsChanged();
        showInstantToast(subscribeTank.tankId, subscribeTank.name, "added");
      } else if (data.status === "confirmation_pending") {
        saveStoredEmail(trimmedEmail);
        setSubmittedEmail(trimmedEmail);
        setSubFeedback({
          type: "pending",
          text:
            data.message ||
            "Please confirm your email in your inbox first before activating more tanks.",
          pendingTankName:
            typeof data.pendingTankName === "string"
              ? data.pendingTankName
              : undefined,
        });
        setEmail(trimmedEmail);
      } else {
        saveStoredEmail(trimmedEmail);
        setSubmittedEmail(trimmedEmail);
        setSubFeedback({
          type: "success",
          text: data.message || "Confirmation email sent!",
        });
        if (data.status === "verification_sent") {
          setPendingIds((prev) => new Set([...prev, subscribeTank.tankId]));
        }
        setEmail(trimmedEmail);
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
    <div className="space-y-3 md:space-y-6">
      {/* Shared hidden SVG sprite so 50 rows reuse flag & class symbols */}
      <WotIconSprite />

      {/* Animated centered pop-up modal for email confirm / unsubscribe redirects */}
      <Dialog
        open={Boolean(notice)}
        onOpenChange={(open) => {
          if (!open) dismissNoticeModal();
        }}
      >
        <DialogContent className="sm:max-w-md">
          {notice === "confirmed" ? (
            <div className="space-y-5 py-2 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border-2 border-emerald-500/40 bg-emerald-500/15 text-emerald-500 animate-pop-in">
                <CheckCircle2 className="h-8 w-8" />
              </div>

              <DialogHeader className="sm:text-center">
                <DialogTitle className="text-xl">
                  {noticeCount && noticeCount > 1
                    ? `${noticeCount} Alerts Activated!`
                    : "Alert Activated!"}
                </DialogTitle>
                <DialogDescription className="text-sm leading-relaxed">
                  {noticeCount && noticeCount > 1 ? (
                    <>
                      You&apos;re all set — we confirmed your email and
                      activated all{" "}
                      <strong className="font-semibold text-foreground">
                        {noticeCount} pending tank alerts
                      </strong>{" "}
                      (including{" "}
                      <strong className="font-semibold text-foreground">
                        {noticeTankTier && TIER_ROMAN[noticeTankTier]
                          ? `Tier ${TIER_ROMAN[noticeTankTier]} `
                          : ""}
                        {noticeTank || "your tank"}
                      </strong>
                      ).
                    </>
                  ) : (
                    <>
                      You&apos;re all set — we&apos;ll email you automatically
                      as soon as{" "}
                      <strong className="font-semibold text-foreground">
                        {noticeTankTier && TIER_ROMAN[noticeTankTier]
                          ? `Tier ${TIER_ROMAN[noticeTankTier]} `
                          : ""}
                        {noticeTank || "your tank"}
                      </strong>{" "}
                      returns to the WoT EU shop.
                    </>
                  )}
                </DialogDescription>
              </DialogHeader>

              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs leading-relaxed text-emerald-700 dark:text-emerald-300 flex items-start gap-2 text-left">
                <Sparkles className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  <strong>1-Click Alerts unlocked!</strong> Your email is now
                  verified in this browser — click <strong>Notify Me</strong> on
                  any other tank to subscribe instantly without confirming
                  again.
                </span>
              </div>

              <div className="space-y-2 pt-1">
                <Button
                  type="button"
                  onClick={dismissNoticeModal}
                  className="w-full bg-emerald-600 text-white hover:bg-emerald-500 dark:bg-emerald-600 dark:hover:bg-emerald-500 animate-pop-in"
                >
                  <Check className="h-4 w-4" strokeWidth={2.5} />
                  Awesome — Back to Catalog
                </Button>
                <button
                  type="button"
                  onClick={() => {
                    dismissNoticeModal();
                    openManageAlertsModal();
                  }}
                  className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground cursor-pointer"
                >
                  View or manage all my alerts
                </button>
              </div>
            </div>
          ) : notice === "unsubscribed" ||
            notice === "unsubscribed_all" ||
            notice === "already_unsubscribed" ? (
            <div className="space-y-5 py-2 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border-2 border-border bg-secondary text-foreground animate-pop-in">
                <BellOff className="h-8 w-8" />
              </div>

              <DialogHeader className="sm:text-center">
                <DialogTitle className="text-xl">
                  {notice === "unsubscribed_all"
                    ? "Unsubscribed From All Alerts"
                    : notice === "already_unsubscribed"
                      ? "Already Unsubscribed"
                      : "Alert Removed"}
                </DialogTitle>
                <DialogDescription className="text-sm leading-relaxed">
                  {notice === "unsubscribed_all" ? (
                    <>
                      All{" "}
                      {noticeCount && noticeCount > 0 ? (
                        <strong className="font-semibold text-foreground">
                          {noticeCount} tank alert
                          {noticeCount === 1 ? "" : "s"}
                        </strong>
                      ) : (
                        "active tank alerts"
                      )}{" "}
                      have been cancelled. You won&apos;t receive any more
                      emails from WoTAlerts.
                    </>
                  ) : notice === "already_unsubscribed" ? (
                    "That alert was already cancelled earlier — you will not receive any emails for it."
                  ) : (
                    <>
                      You will no longer receive sale alerts for{" "}
                      <strong className="font-semibold text-foreground">
                        {noticeTank || "that tank"}
                      </strong>
                      .
                    </>
                  )}
                </DialogDescription>
              </DialogHeader>

              <Button
                type="button"
                onClick={dismissNoticeModal}
                className="w-full animate-pop-in"
              >
                <Check className="h-4 w-4" />
                Got it — Back to Catalog
              </Button>
            </div>
          ) : (
            <div className="space-y-5 py-2 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border-2 border-destructive/40 bg-destructive/15 text-destructive animate-pop-in">
                <AlertTriangle className="h-8 w-8" />
              </div>

              <DialogHeader className="sm:text-center">
                <DialogTitle className="text-xl">
                  Link Expired or Invalid
                </DialogTitle>
                <DialogDescription className="text-sm leading-relaxed">
                  That confirmation or management link is no longer valid or was
                  already used. You can request a fresh link anytime.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-2 pt-1">
                <Button
                  type="button"
                  onClick={dismissNoticeModal}
                  className="w-full"
                >
                  Back to Catalog
                </Button>
                <button
                  type="button"
                  onClick={() => {
                    dismissNoticeModal();
                    openManageAlertsModal();
                  }}
                  className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground cursor-pointer"
                >
                  Open Manage Alerts
                </button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Floating instant feedback toast for 1-click subscribe / unsubscribe */}
      {instantToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 flex items-center gap-3 rounded-xl border border-emerald-500/35 bg-card/95 backdrop-blur-md px-4 py-3 shadow-lg animate-pop-in max-w-[calc(100vw-2rem)]"
        >
          <span
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
              instantToast.kind === "added"
                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                : "bg-secondary text-muted-foreground"
            }`}
          >
            {instantToast.kind === "added" ? (
              <Check className="h-4 w-4" strokeWidth={2.5} />
            ) : (
              <BellOff className="h-3.5 w-3.5" />
            )}
          </span>
          <div className="text-xs leading-snug min-w-0">
            <div className="font-semibold text-foreground truncate">
              {instantToast.kind === "added"
                ? `Alert active for ${instantToast.tankName}`
                : `Alert removed for ${instantToast.tankName}`}
            </div>
            <div className="text-[11px] text-muted-foreground truncate">
              {instantToast.kind === "added"
                ? `1-click alert saved (${verifiedEmail ?? "verified"})`
                : "You won't be emailed for this tank"}
            </div>
          </div>
          {instantToast.kind === "added" && (
            <button
              type="button"
              onClick={() =>
                handleInstantRemove(instantToast.tankId, instantToast.tankName)
              }
              className="shrink-0 text-xs font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground cursor-pointer"
            >
              Undo
            </button>
          )}
          <button
            type="button"
            onClick={() => setInstantToast(null)}
            aria-label="Dismiss notification"
            className="shrink-0 text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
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
      {/* On mobile, let the sticky row travel the full length of the catalog. */}
      <Card className="py-3 gap-0 max-md:contents">
        <CardContent className="max-md:contents md:px-4 md:mb-2.5">
          {/* Row 1: Search + Nation Flags + Tank Class Icons + Roman Tiers */}
          <div
            ref={searchBarRef}
            className="flex flex-wrap items-center gap-2.5 max-md:sticky max-md:top-[var(--navbar-height,4rem)] max-md:z-20 max-md:rounded-xl max-md:border max-md:bg-card/95 max-md:p-3 max-md:shadow-sm max-md:backdrop-blur-md"
          >
            {/* Search input */}
            <div className="relative min-w-0 flex-1 md:flex-none md:w-[210px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setCurrentPage(1);
                }}
                aria-label="Search vehicles"
                placeholder="Search vehicles..."
                className="h-10 pl-8 pr-7 text-base placeholder:text-xs md:h-8 md:text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setCurrentPage(1);
                  }}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <Button
              type="button"
              variant="outline"
              className="h-10 gap-1.5 text-xs md:hidden"
              aria-expanded={filtersOpen}
              aria-controls="vehicle-filters"
              onClick={() => setFiltersOpen((open) => !open)}
            >
              <SlidersHorizontal />
              Filters
              {filterCount > 0 && (
                <Badge className="h-5 min-w-5 rounded-full px-1">{filterCount}</Badge>
              )}
              <ChevronDown className={filtersOpen ? "rotate-180" : ""} />
            </Button>

            {activeChips.length > 0 && (
              <div
                role="group"
                aria-label="Active vehicle filters"
                className="flex w-full min-w-0 gap-1.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none] md:hidden"
              >
                {activeChips.map(({ key, label, remove }) => (
                  <button
                    key={key}
                    type="button"
                    aria-label={`Remove ${label} filter`}
                    onClick={remove}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border bg-secondary px-2.5 text-xs font-medium text-secondary-foreground hover:bg-accent focus-visible:outline-offset-[-2px]"
                  >
                    {label}
                    <X className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}

            <div
              id="vehicle-filters"
              className={`${filtersOpen ? "grid" : "hidden"} w-full gap-2 max-md:max-h-[min(45dvh,20rem)] max-md:overflow-y-auto max-md:overscroll-contain md:contents`}
            >
              <div className="hidden xl:block h-5 w-px bg-border shrink-0" />

              {/* Nation flag multi-select strip */}
              <div
                role="group"
                aria-label="Filter by nation"
                className="flex flex-wrap justify-center items-center gap-0.5 rounded-md border border-border/80 bg-background/55 dark:bg-input/20 p-0.5"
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
                      aria-label={label}
                      title={label}
                      className={`inline-flex h-11 basis-[16%] sm:basis-auto sm:w-12 md:h-7 md:w-8 items-center justify-center rounded-[4px] transition cursor-pointer ${
                        active
                          ? "bg-accent ring-1 ring-foreground/45 shadow-xs"
                          : "hover:bg-accent/70"
                      } ${dimmed ? "opacity-35 hover:opacity-80" : "opacity-100"}`}
                    >
                      <NationFlag nation={nation} useSprite />
                    </button>
                  );
                })}
              </div>

              <div className="hidden xl:block h-5 w-px bg-border shrink-0" />

              {/* Tank class geometric icons multi-select strip */}
              <div
                role="group"
                aria-label="Filter by vehicle class"
                className="grid grid-cols-5 md:flex items-center gap-0.5 rounded-md border border-border/80 bg-background/55 dark:bg-input/20 p-0.5"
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
                      aria-label={label}
                      title={label}
                      className={`inline-flex h-11 md:h-7 md:w-7 items-center justify-center rounded-[4px] transition cursor-pointer ${
                        active
                          ? "bg-primary text-primary-foreground shadow-xs"
                          : "text-muted-foreground hover:bg-accent hover:text-foreground"
                      }`}
                    >
                      <TankClassIcon
                        type={type}
                        useSprite
                        className="h-5 w-5 md:h-3.5 md:w-3.5"
                      />
                    </button>
                  );
                })}
              </div>

              <div className="hidden xl:block h-5 w-px bg-border shrink-0" />

              {/* Roman numeral tier multi-select strip */}
              <div
                role="group"
                aria-label="Filter by tier"
                className="grid grid-cols-5 sm:flex items-center gap-0.5 rounded-md border border-border/80 bg-background/55 dark:bg-input/20 p-0.5"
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
                      className={`inline-flex h-11 sm:flex-1 md:flex-none md:h-7 min-w-[28px] items-center justify-center rounded-[4px] px-1.5 font-mono text-xs transition cursor-pointer ${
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
          </div>
        </CardContent>

        <CardContent className="space-y-2.5 max-md:my-3 max-md:rounded-xl max-md:border max-md:bg-card max-md:p-3 max-md:shadow-xs md:px-4">
          {/* Row 2: Source Separation Tabs + Quick Status Toggles + Result Count + Reset + Sort */}
          <div className="flex flex-wrap items-center justify-between gap-3 md:border-t md:border-border/70 md:pt-2.5">
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 max-md:w-full">
              {/* Separated catalog source tabs: Shop vs Battle Pass vs Special Events */}
              <div
                role="group"
                ref={sourceBarRef}
                aria-label="Filter by availability source"
                className="relative inline-flex max-w-full overflow-x-auto overscroll-x-contain items-center gap-1 rounded-full border border-border/80 bg-background/55 dark:bg-input/20 p-1 max-md:w-full max-md:[scrollbar-width:none] max-md:[mask-image:linear-gradient(to_right,transparent,black_var(--fade-left,0px),black_calc(100%_-_var(--fade-right,0px)),transparent)] md:gap-0.5 md:rounded-md md:p-0.5"
              >
                {(
                  [
                    { key: "all", label: "All" },
                    { key: "shop", label: "Shop & Gold" },
                    {
                      key: "battle_pass",
                      label:
                        battlePassCount > 0
                          ? `Battle Pass (${battlePassCount})`
                          : "Battle Pass",
                    },
                    {
                      key: "loot_boxes",
                      label:
                        lootBoxesCount > 0
                          ? `Loot Boxes (${lootBoxesCount})`
                          : "Loot Boxes",
                    },
                    {
                      key: "event",
                      label:
                        eventCount > 0 ? `Events (${eventCount})` : "Events",
                    },
                    {
                      key: "rewards",
                      label:
                        rewardsCount > 0
                          ? `In-Game Rewards (${rewardsCount})`
                          : "In-Game Rewards",
                    },
                  ] as const
                ).map((tab) => {
                  const active = sourceFilter === tab.key;
                  return (
                    <button
                      key={tab.key}
                      ref={active ? activeSourceRef : undefined}
                      type="button"
                      onClick={() => {
                        setSourceFilter(tab.key);
                        setCurrentPage(1);
                      }}
                      aria-pressed={active}
                      className={`inline-flex shrink-0 whitespace-nowrap h-9 items-center rounded-full px-3 md:h-6 md:rounded-[4px] md:px-2 text-xs font-medium transition cursor-pointer ${
                        active
                          ? tab.key === "battle_pass"
                            ? "bg-amber-600/15 text-amber-800 ring-1 ring-amber-700/30 dark:bg-amber-400/20 dark:text-amber-300 dark:ring-amber-400/35"
                            : tab.key === "loot_boxes"
                              ? "bg-fuchsia-600/15 text-fuchsia-800 ring-1 ring-fuchsia-700/30 dark:bg-fuchsia-400/20 dark:text-fuchsia-300 dark:ring-fuchsia-400/35"
                              : tab.key === "rewards"
                                ? "bg-indigo-600/15 text-indigo-800 ring-1 ring-indigo-700/30 dark:bg-indigo-400/20 dark:text-indigo-300 dark:ring-indigo-400/35"
                                : "bg-primary text-primary-foreground shadow-xs"
                          : "text-muted-foreground hover:bg-accent hover:text-foreground"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="hidden md:block h-4 w-px bg-border shrink-0" />

              <button
                type="button"
                onClick={() => {
                  setOnlyOnSale((v) => !v);
                  setCurrentPage(1);
                }}
                aria-pressed={onlyOnSale}
                className={`inline-flex h-9 md:h-7 items-center justify-center gap-1.5 rounded-md border px-2 md:px-2.5 max-md:grow text-xs font-medium transition cursor-pointer ${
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
                {onSaleCount > 0 && (
                  <span className="tabular-nums opacity-80">
                    ({onSaleCount})
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setOnlyWithHistory((v) => !v);
                  setCurrentPage(1);
                }}
                aria-pressed={onlyWithHistory}
                className={`inline-flex h-9 md:h-7 items-center justify-center gap-1.5 rounded-md border px-2 md:px-2.5 max-md:grow text-xs font-medium transition cursor-pointer ${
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
                  onClick={() => {
                    setOnlySubscribed((v) => !v);
                    setCurrentPage(1);
                  }}
                  aria-pressed={onlySubscribed}
                  className={`inline-flex h-9 md:h-7 items-center justify-center gap-1.5 rounded-md border px-2 md:px-2.5 max-md:grow text-xs font-medium transition cursor-pointer ${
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

            <div className="flex flex-wrap items-center gap-2.5 text-xs text-muted-foreground max-md:w-full max-md:flex-nowrap max-md:gap-1.5">
              <span className="tabular-nums">
                <span className="max-md:sr-only">Showing </span>
                <strong className="text-foreground">
                  {filteredTanks.length}
                </strong>
                {hasActiveFilters && <span> / {initialTanks.length}</span>}
              </span>

              <Button
                type="button"
                variant={hasActiveFilters ? "secondary" : "outline"}
                size="sm"
                onClick={resetAllFilters}
                disabled={!hasActiveFilters}
                aria-label="Reset filters"
                title="Reset filters"
                className="size-9 md:h-7 md:w-auto md:px-2.5 text-xs gap-1.5"
              >
                <RotateCcw className="h-3 w-3" />
                <span className="hidden md:inline">Reset</span>
              </Button>

              <Select
                value={`${sortField}:${sortDir}`}
                onValueChange={(v) => {
                  const [f, d] = v.split(":") as [SortField, SortDir];
                  setSortField(f);
                  setSortDir(d);
                  setCurrentPage(1);
                }}
              >
                <SelectTrigger
                  aria-label="Sort vehicles"
                  className="h-9 min-w-0 flex-1 px-2 text-xs md:h-7 md:w-[200px] md:flex-none md:px-3"
                >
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

          {/* Row 3 (when paginated): Top pagination right inside the filter bar */}
          {totalPages > 1 && (
            <nav
              aria-label="Top catalog pagination"
              className="flex flex-wrap items-center justify-center md:justify-between gap-2 border-t border-border/70 pt-2.5"
            >
              <span className="hidden md:inline text-xs text-muted-foreground tabular-nums">
                Page{" "}
                <strong className="text-foreground">{safePage}</strong> of{" "}
                <strong className="text-foreground">{totalPages}</strong>{" "}
                <span className="hidden sm:inline">
                  (tanks {(safePage - 1) * PAGE_SIZE + 1}–
                  {Math.min(safePage * PAGE_SIZE, filteredTanks.length)} of{" "}
                  {filteredTanks.length})
                </span>
              </span>
              {renderPaginationControls(false)}
            </nav>
          )}
        </CardContent>
      </Card>

      {/* Anchor for smooth scroll when switching pages */}
      <div ref={catalogTopRef} className="space-y-4 max-md:scroll-mt-[var(--catalog-offset,10rem)] md:scroll-mt-20">
        {/* Mobile card list (< md) — zero horizontal scrolling on phones */}
        <div className="space-y-2.5 md:hidden">
          {paginatedTanks.length === 0 ? (
            <Card className="py-10">
              <CardContent className="text-center text-sm text-muted-foreground">
                No tanks match your current filters.
              </CardContent>
            </Card>
          ) : (
            paginatedTanks.map((item) => {
              const isSubscribed = subscribedIds.has(item.tank.tankId);
              const isPending =
                !isSubscribed && pendingIds.has(item.tank.tankId);

              return (
                <TankMobileCard
                  key={item.tank.tankId}
                  item={item}
                  isSubscribed={isSubscribed}
                  isPending={isPending}
                  isBusy={busyTankIds.has(item.tank.tankId)}
                  justActivated={justActivatedId === item.tank.tankId}
                  watchersCountOverride={watchersOverrides[item.tank.tankId]}
                  onOpenHistory={handleOpenHistory}
                  onOpenSubscribe={handleOpenSubscribe}
                />
              );
            })
          )}
        </div>

        {/* Desktop catalog table (md+) */}
        <Card className="hidden md:flex py-0 overflow-hidden">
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
              {paginatedTanks.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="py-12 text-center text-muted-foreground"
                  >
                    No tanks match your current filters.
                  </TableCell>
                </TableRow>
              ) : (
                paginatedTanks.map((item) => {
                  const isSubscribed = subscribedIds.has(item.tank.tankId);
                  const isPending =
                    !isSubscribed && pendingIds.has(item.tank.tankId);

                  return (
                    <TankRow
                      key={item.tank.tankId}
                      item={item}
                      isSubscribed={isSubscribed}
                      isPending={isPending}
                      isBusy={busyTankIds.has(item.tank.tankId)}
                      justActivated={justActivatedId === item.tank.tankId}
                      watchersCountOverride={watchersOverrides[item.tank.tankId]}
                      onOpenHistory={handleOpenHistory}
                      onOpenSubscribe={handleOpenSubscribe}
                    />
                  );
                })
              )}
            </TableBody>
          </Table>
        </Card>

        {/* Bottom pagination controls */}
        {totalPages > 1 && (
          <nav
            aria-label="Bottom catalog pagination"
            className="flex flex-wrap items-center justify-center md:justify-between gap-3 pt-1"
          >
            <span className="hidden md:inline text-xs text-muted-foreground tabular-nums">
              Showing{" "}
              <strong className="text-foreground">
                {(safePage - 1) * PAGE_SIZE + 1}–
                {Math.min(safePage * PAGE_SIZE, filteredTanks.length)}
              </strong>{" "}
              of{" "}
              <strong className="text-foreground">
                {filteredTanks.length}
              </strong>{" "}
              tanks
            </span>

            {renderPaginationControls(true)}
          </nav>
        )}
      </div>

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
          {submittedEmail && subFeedback?.type === "pending" && subscribeTank ? (
            <div className="space-y-5 py-2 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border-2 border-red-500/40 bg-red-500/15 text-red-500 animate-pop-in">
                <XCircle className="h-7 w-7" />
              </div>

              <DialogHeader className="sm:text-center">
                <DialogTitle className="text-xl">
                  Confirm Your Email First
                </DialogTitle>
                <DialogDescription className="text-sm leading-relaxed">
                  A confirmation email is already waiting in{" "}
                  <strong className="font-semibold text-foreground break-all">
                    {submittedEmail}
                  </strong>
                  {subFeedback.pendingTankName ? (
                    <>
                      {" "}
                      (for{" "}
                      <strong className="font-semibold text-foreground">
                        {subFeedback.pendingTankName}
                      </strong>
                      )
                    </>
                  ) : null}
                  .
                </DialogDescription>
              </DialogHeader>

              <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs leading-relaxed text-red-700 dark:text-red-300 text-left">
                <strong>No extra email was sent</strong> to keep your inbox free
                of spam. Please open the confirmation email in your inbox first
                (check spam if needed) — once confirmed, you can add{" "}
                <strong>{subscribeTank.name}</strong> and any other tank in{" "}
                <strong>1 click</strong> with zero extra emails.
              </div>

              <div className="space-y-2 pt-1">
                <Button
                  type="button"
                  onClick={() => {
                    setSubscribeTank(null);
                    setSubmittedEmail(null);
                    setSubFeedback(null);
                  }}
                  className="w-full bg-red-600 text-white hover:bg-red-500 dark:bg-red-600 dark:hover:bg-red-500 animate-pop-in"
                >
                  <Mail className="h-4 w-4" />
                  Got it — I&apos;ll Confirm in My Inbox First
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
          ) : submittedEmail && subFeedback?.type === "success" && subscribeTank ? (
            <div className="space-y-5 py-2 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border-2 border-amber-500/40 bg-amber-500/15 text-amber-500 animate-pop-in">
                <Mail className="h-7 w-7" />
              </div>

              <DialogHeader className="sm:text-center">
                <DialogTitle className="text-xl">
                  Action Required — Check Your Inbox
                </DialogTitle>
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

              <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-800 dark:text-amber-200 text-left">
                <strong>Your alert is not active yet!</strong> Open your inbox
                and click the confirmation link (check spam if nothing arrives
                within a minute). You only need to confirm{" "}
                <strong>once</strong> — after that, every other tank is instant
                1-click.
              </div>

              <div className="space-y-2 pt-1">
                <Button
                  type="button"
                  onClick={() => {
                    setSubscribeTank(null);
                    setSubmittedEmail(null);
                    setSubFeedback(null);
                  }}
                  className="w-full bg-amber-500 text-zinc-950 hover:bg-amber-400 dark:bg-amber-500 dark:text-zinc-950 dark:hover:bg-amber-400 font-semibold animate-pop-in"
                >
                  <Mail className="h-4 w-4" />
                  Got it — I&apos;ll Check My Inbox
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
          ) : subscribeTank &&
            verifiedEmail &&
            subscribedIds.has(subscribeTank.tankId) ? (
            <div className="space-y-5 py-1">
              <DialogHeader>
                <div className="flex items-center gap-2">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full border border-emerald-500/40 bg-emerald-500/15 text-emerald-500">
                    <CheckCircle2 className="h-5 w-5" />
                  </span>
                  <div>
                    <DialogTitle>Alert Active</DialogTitle>
                    <DialogDescription>
                      Tier {TIER_ROMAN[subscribeTank.tier]} {subscribeTank.name}
                    </DialogDescription>
                  </div>
                </div>
              </DialogHeader>

              <p className="text-sm text-muted-foreground leading-relaxed">
                We&apos;ll email{" "}
                <strong className="font-semibold text-foreground break-all">
                  {verifiedEmail}
                </strong>{" "}
                the next time{" "}
                <strong className="font-semibold text-foreground">
                  {subscribeTank.name}
                </strong>{" "}
                goes on sale on WoT EU.
              </p>

              {subFeedback?.type === "error" && (
                <Alert variant="destructive">
                  <AlertDescription>{subFeedback.text}</AlertDescription>
                </Alert>
              )}

              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  type="button"
                  variant="outline"
                  disabled={removingActiveAlert}
                  onClick={() =>
                    handleInstantRemove(
                      subscribeTank.tankId,
                      subscribeTank.name
                    )
                  }
                  className="flex-1 text-destructive hover:text-destructive border-destructive/30 hover:bg-destructive/10"
                >
                  {removingActiveAlert ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Removing...
                    </>
                  ) : (
                    <>
                      <Trash2 className="h-4 w-4" />
                      Remove This Alert
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setSubscribeTank(null);
                    openManageAlertsModal();
                  }}
                  className="flex-1"
                >
                  <Bell className="h-4 w-4" />
                  Manage All Alerts
                </Button>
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
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="subscribe-email">Email address</Label>
                    {email && (
                      <button
                        type="button"
                        onClick={() => {
                          setEmail("");
                          saveStoredEmail("");
                        }}
                        className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground cursor-pointer"
                      >
                        Clear saved email
                      </button>
                    )}
                  </div>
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
                <p className="text-center text-[11px] text-muted-foreground">
                  Your email is only used for tank restock alerts — never shared
                  or sold, one-click unsubscribe anytime.
                </p>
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
            {historyTank && (
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  onClick={() => handleCopyTankLink(historyTank.slug)}
                >
                  {copiedSlug === historyTank.slug ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      Link Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy Share Link
                    </>
                  )}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  asChild
                >
                  <Link href={`/tank/${historyTank.slug}`}>
                    Full Tank Page
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                </Button>
              </div>
            )}
          </DialogHeader>

          <div className="space-y-3 pt-1">
            {historyTank &&
              (() => {
                const acq = getTankAcquisitionInfo(historyTank.tankId);
                if (!acq) return null;
                return (
                  <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/8 dark:bg-indigo-400/10 p-4 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Info className="h-4 w-4 text-indigo-700 dark:text-indigo-300 shrink-0" />
                      <span className="text-sm font-semibold text-foreground">
                        How to get {historyTank.name}
                      </span>
                      <Badge variant="secondary" className="text-[10px]">
                        {acq.locationLabel}
                      </Badge>
                    </div>
                    <p className="text-xs leading-relaxed text-foreground/85">
                      {acq.howToGet}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Email restock alerts are disabled for this vehicle because
                      it is obtained in-game rather than rotated in the Premium
                      Shop.
                    </p>
                  </div>
                );
              })()}
            {historyLoading ? (
              <div className="py-8 text-center text-sm text-muted-foreground">
                Loading sale history...
              </div>
            ) : historyRows.length === 0 ? (
              historyTank && getTankAcquisitionInfo(historyTank.tankId) ? null : (
                <div className="rounded-lg border bg-muted/40 p-5 text-center text-sm text-muted-foreground">
                  No sales recorded for this tank yet. Subscribe to be alerted
                  the next time it appears.
                </div>
              )
            ) : (
              historyRows.map((row) => {
                const formattedPrice = formatHistoryPrice(row);
                return (
                  <div
                    key={row.id}
                    className="rounded-lg border bg-card p-4 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge variant="secondary">
                          {formatChannel(row.channel)}
                        </Badge>
                        {formattedPrice && (
                          <span className="text-sm font-semibold tabular-nums text-foreground">
                            {formattedPrice}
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
                );
              })
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
