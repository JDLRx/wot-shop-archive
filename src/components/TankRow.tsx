"use client";

import { memo } from "react";
import Link from "next/link";
import {
  Bell,
  BellOff,
  Check,
  Clock,
  ExternalLink,
  History,
  Info,
  Loader2,
} from "lucide-react";
import { NationFlag, TankClassIcon } from "@/components/WotIcons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TableCell, TableRow } from "@/components/ui/table";
import {
  formatNation,
  formatTankType,
  getTankImagePath,
  getTankAcquisitionInfo,
  type TankAcquisitionInfo,
  TIER_ROMAN,
} from "@/lib/normalize";
import type { TankWithSaleSummary } from "@/lib/queries";

export interface TankPriceDisplay {
  primary: string | null;
  unit: string | null;
  sublabel: string;
  isBaseEstimate: boolean;
}

export interface IndexedTank {
  tank: TankWithSaleSummary;
  /** Accent-folded lowercase name + short name (Škoda → skoda) */
  searchKey: string;
  /** searchKey with spaces/dashes/dots removed (XM-57 → xm57) */
  searchKeyCompact: string;
  lastSoldMs: number | null;
  comparablePrice: number | null;
  price: TankPriceDisplay;
  safeOfferUrl: string | null;
  lastSoldRelative: string;
  lastSoldDateStr: string | null;
  activeUntilStr: string | null;
}

interface TankRowProps {
  item: IndexedTank;
  isSubscribed: boolean;
  isPending: boolean;
  isBusy?: boolean;
  justActivated?: boolean;
  watchersCountOverride?: number;
  onOpenHistory: (tank: TankWithSaleSummary) => void;
  onOpenSubscribe: (tank: TankWithSaleSummary) => void;
}

function getAcquisitionBadgeClasses(tone: TankAcquisitionInfo["tone"]): string {
  switch (tone) {
    case "amber":
      return "border-amber-700/30 bg-amber-600/10 text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-300";
    case "indigo":
      return "border-indigo-700/30 bg-indigo-600/10 text-indigo-800 dark:border-indigo-400/30 dark:bg-indigo-400/15 dark:text-indigo-300";
    case "sky":
      return "border-sky-700/30 bg-sky-600/10 text-sky-800 dark:border-sky-400/30 dark:bg-sky-400/15 dark:text-sky-300";
    case "violet":
      return "border-violet-700/30 bg-violet-600/10 text-violet-800 dark:border-violet-400/30 dark:bg-violet-400/15 dark:text-violet-300";
    case "teal":
      return "border-teal-700/30 bg-teal-600/10 text-teal-800 dark:border-teal-400/30 dark:bg-teal-400/15 dark:text-teal-300";
  }
}

export const TankRow = memo(function TankRow({
  item,
  isSubscribed,
  isPending,
  isBusy = false,
  justActivated = false,
  watchersCountOverride,
  onOpenHistory,
  onOpenSubscribe,
}: TankRowProps) {
  const {
    tank,
    price,
    safeOfferUrl,
    lastSoldRelative,
    lastSoldDateStr,
    activeUntilStr,
  } = item;
  const effectiveWatchers = watchersCountOverride ?? tank.watchersCount;
  const acquisition = getTankAcquisitionInfo(tank.tankId);
  const alertsDisabled = Boolean(acquisition?.disableAlerts);
  const isBattlePassSale = tank.lastSale?.channel === "battle_pass";
  const isLootBoxSale = tank.lastSale?.channel === "loot_boxes";

  return (
    <TableRow className="tank-row">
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
                src={getTankImagePath(tank.bigIcon)}
                alt={tank.name}
                width={72}
                height={45}
                loading="lazy"
                decoding="async"
                className="h-10 w-16 rounded-md border border-border/80 bg-muted/75 dark:bg-muted/50 object-contain p-0.5 transition hover:border-foreground/40"
              />
            ) : (
              <div className="h-10 w-16 rounded-md border border-border/80 bg-muted/75 dark:bg-muted/50" />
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
            <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <TankClassIcon
                type={tank.type}
                useSprite
                className="h-3 w-3 opacity-80"
              />
              <span>{formatTankType(tank.type)}</span>
            </div>
          </div>
        </div>
      </TableCell>

      <TableCell className="whitespace-nowrap">
        <div className="flex items-center gap-2">
          <Badge variant="secondary" className="font-mono border-border/70">
            {TIER_ROMAN[tank.tier] ?? tank.tier}
          </Badge>
          <NationFlag nation={tank.nation} useSprite className="h-[13px] w-[19px]" />
          <span className="text-muted-foreground">
            {formatNation(tank.nation)}
          </span>
        </div>
      </TableCell>

      <TableCell className="whitespace-nowrap">
        {tank.isOnSaleNow && tank.lastSale ? (
          <div className="space-y-1">
            {isLootBoxSale ? (
              <Badge
                variant="outline"
                className="gap-1.5 border-fuchsia-700/25 bg-fuchsia-700/10 px-2 py-0 text-[10px] font-semibold tracking-wide leading-4 text-fuchsia-800 dark:border-fuchsia-400/30 dark:bg-fuchsia-400/15 dark:text-fuchsia-300"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-fuchsia-600 dark:bg-fuchsia-400" />
                IN BOXES
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="gap-1.5 border-emerald-700/25 bg-emerald-700/10 px-2 py-0 text-[10px] font-semibold tracking-wide leading-4 text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400" />
                ON SALE
              </Badge>
            )}
            {activeUntilStr && (
              <div className="text-xs text-muted-foreground">
                {activeUntilStr}
              </div>
            )}
          </div>
        ) : acquisition ? (
          <div className="space-y-1" title={acquisition.howToGet}>
            <Badge
              variant="outline"
              className={`px-1.5 py-0 text-[10px] font-semibold leading-4 ${getAcquisitionBadgeClasses(acquisition.tone)}`}
            >
              {acquisition.badgeLabel}
            </Badge>
            <div className="text-xs text-muted-foreground">
              {acquisition.badgeSublabel}
            </div>
          </div>
        ) : lastSoldDateStr ? (
          <div>
            <div className="font-medium text-foreground">
              {lastSoldRelative}
            </div>
            <div className="text-xs text-muted-foreground">
              {lastSoldDateStr}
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
          {acquisition && !tank.isOnSaleNow ? (
            <>
              <span className="block truncate text-sm font-semibold text-foreground/90">
                {acquisition.costLabel}
              </span>
              <div
                title={acquisition.howToGet}
                className="truncate text-xs text-muted-foreground"
              >
                {acquisition.locationLabel}
              </div>
            </>
          ) : (
            <>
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
                className="flex items-center gap-1.5 truncate text-xs text-muted-foreground"
              >
                {isBattlePassSale ? (
                  <Badge
                    variant="outline"
                    className="border-amber-700/30 bg-amber-600/10 px-1.5 py-0 text-[10px] font-semibold leading-4 text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-300"
                  >
                    Battle Pass
                  </Badge>
                ) : isLootBoxSale ? (
                  <Badge
                    variant="outline"
                    className="border-fuchsia-700/30 bg-fuchsia-600/10 px-1.5 py-0 text-[10px] font-semibold leading-4 text-fuchsia-800 dark:border-fuchsia-400/30 dark:bg-fuchsia-400/15 dark:text-fuchsia-300"
                  >
                    Loot Boxes
                  </Badge>
                ) : (
                  <span className="truncate">{price.sublabel}</span>
                )}
              </div>
            </>
          )}
        </div>
      </TableCell>

      <TableCell className="whitespace-nowrap">
        {alertsDisabled ? (
          <span
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground/60"
            title={acquisition?.disabledReason}
          >
            —
          </span>
        ) : (
          <span
            className={
              effectiveWatchers > 0
                ? "inline-flex items-center gap-1.5 text-sm font-semibold tabular-nums text-foreground"
                : "inline-flex items-center gap-1.5 text-sm tabular-nums text-muted-foreground/60"
            }
            title={`${effectiveWatchers} active alert subscriber(s)`}
          >
            <Bell className="h-3.5 w-3.5" />
            {effectiveWatchers}
          </span>
        )}
      </TableCell>

      <TableCell className="text-right whitespace-nowrap">
        <div className="inline-flex items-center gap-1.5">
          {safeOfferUrl && !alertsDisabled && (
            <Button variant="ghost" size="sm" className="px-2" asChild>
              <a
                href={safeOfferUrl}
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
            onClick={() => onOpenHistory(tank)}
          >
            {alertsDisabled ? (
              <>
                <Info className="h-3.5 w-3.5" />
                How to Get
              </>
            ) : (
              <>
                <History className="h-3.5 w-3.5" />
                History
                {tank.saleCount > 0 ? ` (${tank.saleCount})` : ""}
              </>
            )}
          </Button>
          {alertsDisabled ? (
            <span title={acquisition?.disabledReason} className="inline-flex">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled
                className="px-2.5"
              >
                <BellOff className="h-3.5 w-3.5" />
                Not Sold
              </Button>
            </span>
          ) : isBusy ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled
              className="px-2.5"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Saving...
            </Button>
          ) : isSubscribed ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className={`px-2.5 ${
                justActivated
                  ? "border border-emerald-600/40 bg-emerald-600/15 text-emerald-800 dark:text-emerald-300 animate-pop-in"
                  : ""
              }`}
              onClick={() => onOpenSubscribe(tank)}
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
              onClick={() => onOpenSubscribe(tank)}
            >
              <Clock className="h-3.5 w-3.5" />
              Pending
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              className="px-2.5"
              onClick={() => onOpenSubscribe(tank)}
            >
              <Bell className="h-3.5 w-3.5" />
              Notify Me
            </Button>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
});

/**
 * Stacked card layout for narrow mobile screens (< md) so phone visitors
 * never need to side-scroll the 6-column desktop table.
 */
export const TankMobileCard = memo(function TankMobileCard({
  item,
  isSubscribed,
  isPending,
  isBusy = false,
  justActivated = false,
  watchersCountOverride,
  onOpenHistory,
  onOpenSubscribe,
}: TankRowProps) {
  const {
    tank,
    price,
    safeOfferUrl,
    lastSoldRelative,
    lastSoldDateStr,
    activeUntilStr,
  } = item;
  const effectiveWatchers = watchersCountOverride ?? tank.watchersCount;
  const acquisition = getTankAcquisitionInfo(tank.tankId);
  const alertsDisabled = Boolean(acquisition?.disableAlerts);
  const isBattlePassSale = tank.lastSale?.channel === "battle_pass";
  const isLootBoxSale = tank.lastSale?.channel === "loot_boxes";

  return (
    <div className="tank-row rounded-xl border bg-card p-3.5 space-y-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:shadow-none">
      {/* Top row: Icon + Tank name + Status */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link
            href={`/tank/${tank.slug}`}
            className="shrink-0"
            aria-label={`View ${tank.name} sale history`}
          >
            {tank.bigIcon ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={getTankImagePath(tank.bigIcon)}
                alt={tank.name}
                width={64}
                height={40}
                loading="lazy"
                decoding="async"
                className="h-10 w-16 rounded-md border border-border/80 bg-muted/75 dark:bg-muted/50 object-contain p-0.5"
              />
            ) : (
              <div className="h-10 w-16 rounded-md border border-border/80 bg-muted/75 dark:bg-muted/50" />
            )}
          </Link>
          <div className="min-w-0 space-y-1">
            <Link
              href={`/tank/${tank.slug}`}
              className="block [overflow-wrap:anywhere] font-semibold text-sm leading-tight text-foreground hover:underline underline-offset-4"
            >
              {tank.name}
            </Link>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <Badge
                variant="secondary"
                className="px-1.5 py-0 text-[10px] font-mono border-border/70"
              >
                {TIER_ROMAN[tank.tier] ?? tank.tier}
              </Badge>
              <NationFlag
                nation={tank.nation}
                useSprite
                className="h-[11px] w-[16px]"
              />
              <span className="inline-flex items-center gap-1">
                <TankClassIcon
                  type={tank.type}
                  useSprite
                  className="h-3 w-3 opacity-80"
                />
                {formatTankType(tank.type)}
              </span>
            </div>
          </div>
        </div>

        {tank.isOnSaleNow && tank.lastSale ? (
          isLootBoxSale ? (
            <Badge
              variant="outline"
              className="shrink-0 gap-1 border-fuchsia-700/25 bg-fuchsia-700/10 px-1.5 py-0 text-[10px] font-semibold leading-4 text-fuchsia-800 dark:border-fuchsia-400/30 dark:bg-fuchsia-400/15 dark:text-fuchsia-300"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-fuchsia-600 dark:bg-fuchsia-400" />
              IN BOXES
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className="shrink-0 gap-1 border-emerald-700/25 bg-emerald-700/10 px-1.5 py-0 text-[10px] font-semibold leading-4 text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400" />
              ON SALE
            </Badge>
          )
        ) : acquisition ? (
          <Badge
            variant="outline"
            className={`shrink-0 px-1.5 py-0 text-[10px] font-semibold leading-4 ${getAcquisitionBadgeClasses(acquisition.tone)}`}
          >
            {acquisition.badgeLabel}
          </Badge>
        ) : isLootBoxSale ? (
          <Badge
            variant="outline"
            className="shrink-0 border-fuchsia-700/30 bg-fuchsia-600/10 px-1.5 py-0 text-[10px] font-semibold leading-4 text-fuchsia-800 dark:border-fuchsia-400/30 dark:bg-fuchsia-400/15 dark:text-fuchsia-300"
          >
            Loot Boxes
          </Badge>
        ) : isBattlePassSale ? (
          <Badge
            variant="outline"
            className="shrink-0 border-amber-700/30 bg-amber-600/10 px-1.5 py-0 text-[10px] font-semibold leading-4 text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-300"
          >
            Battle Pass
          </Badge>
        ) : null}
      </div>

      {/* Middle row: Last Sold / Availability + Price */}
      <div className="grid grid-cols-2 gap-2 rounded-lg border border-border/70 bg-background/45 dark:bg-muted/25 px-3 py-2">
        <div className="min-w-0">
          <div className="text-[11px] text-muted-foreground">
            {acquisition ? "Availability" : "Last Sold"}
          </div>
          {tank.isOnSaleNow && tank.lastSale ? (
            <div className="truncate text-xs font-medium text-foreground mt-0.5">
              {activeUntilStr ?? "Active now"}
            </div>
          ) : acquisition ? (
            <div className="text-xs font-medium text-foreground mt-0.5">
              {acquisition.badgeSublabel}
            </div>
          ) : lastSoldDateStr ? (
            <div className="mt-0.5">
              <div className="text-xs font-semibold text-foreground leading-tight">
                {lastSoldRelative}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {lastSoldDateStr}
              </div>
            </div>
          ) : (
            <div className="text-xs text-muted-foreground mt-0.5">
              Not recorded
            </div>
          )}
        </div>

        <div className="min-w-0 text-right">
          <div className="text-[11px] text-muted-foreground">
            {acquisition ? "How to Get" : "Price"}
          </div>
          {acquisition && !tank.isOnSaleNow ? (
            <>
              <div className="text-xs font-semibold text-foreground mt-0.5">
                {acquisition.costLabel}
              </div>
              <div className="[overflow-wrap:anywhere] text-[11px] text-muted-foreground">
                {acquisition.locationLabel}
              </div>
            </>
          ) : (
            <>
              {price.primary ? (
                <div className="mt-0.5 flex items-baseline justify-end gap-1">
                  <span className="min-w-0 [overflow-wrap:anywhere] text-sm font-bold tabular-nums text-foreground">
                    {price.primary}
                  </span>
                  {price.unit && (
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {price.unit}
                    </span>
                  )}
                </div>
              ) : (
                <div className="text-xs text-muted-foreground mt-0.5">—</div>
              )}
              <div className="[overflow-wrap:anywhere] text-[11px] text-muted-foreground">
                {price.sublabel}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Bottom row: Watchers + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {alertsDisabled ? (
          <span
            className="text-[11px] text-muted-foreground"
            title={acquisition?.disabledReason}
          >
            In-game reward
          </span>
        ) : (
          <span
            className={
              effectiveWatchers > 0
                ? "inline-flex items-center gap-1 text-xs font-semibold tabular-nums text-foreground"
                : "inline-flex items-center gap-1 text-xs tabular-nums text-muted-foreground/70"
            }
            title={`${effectiveWatchers} active alert subscriber(s)`}
          >
            <Bell className="h-3.5 w-3.5" />
            {effectiveWatchers}
          </span>
        )}

        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
          {safeOfferUrl && !alertsDisabled && (
            <Button variant="ghost" size="sm" className="size-10 p-0" asChild>
              <a
                href={safeOfferUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Open official WoT EU offer"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-10 gap-1 has-[>svg]:px-2 text-xs"
            onClick={() => onOpenHistory(tank)}
          >
            {alertsDisabled ? (
              <>
                <Info className="h-3.5 w-3.5" />
                How to Get
              </>
            ) : (
              <>
                <History className="h-3.5 w-3.5" />
                History{tank.saleCount > 0 ? ` (${tank.saleCount})` : ""}
              </>
            )}
          </Button>
          {alertsDisabled ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled
              className="h-10 gap-1 has-[>svg]:px-2 text-xs"
              title={acquisition?.disabledReason}
            >
              <BellOff className="h-3.5 w-3.5" />
              Not Sold
            </Button>
          ) : isBusy ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled
              className="h-10 gap-1 has-[>svg]:px-2 text-xs"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Saving...
            </Button>
          ) : isSubscribed ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className={`h-10 gap-1 has-[>svg]:px-2 text-xs ${
                justActivated
                  ? "border border-emerald-600/40 bg-emerald-600/15 text-emerald-800 dark:text-emerald-300 animate-pop-in"
                  : ""
              }`}
              onClick={() => onOpenSubscribe(tank)}
            >
              <Check className="h-3.5 w-3.5" />
              Subscribed
            </Button>
          ) : isPending ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-10 gap-1 has-[>svg]:px-2 text-xs"
              onClick={() => onOpenSubscribe(tank)}
            >
              <Clock className="h-3.5 w-3.5" />
              Pending
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              className="h-10 gap-1 has-[>svg]:px-2 text-xs"
              onClick={() => onOpenSubscribe(tank)}
            >
              <Bell className="h-3.5 w-3.5" />
              Notify Me
            </Button>
          )}
        </div>
      </div>
    </div>
  );
});
