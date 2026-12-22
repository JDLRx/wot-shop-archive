import { TankImage } from "@/components/TankImage";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import {
  ArrowLeft,
  Bell,
  BellOff,
  Calendar,
  ChevronRight,
  ExternalLink,
  Info,
} from "lucide-react";
import { TankSubscribeForm } from "@/components/TankSubscribeForm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
  getEffectiveLastSoldDate,
  selectDisplaySale,
  formatTankType,
  getSiteBaseUrl,
  getTankAcquisitionInfo,
  type TankAcquisitionInfo,
  sanitizeHttpUrl,
  TIER_ROMAN,
} from "@/lib/normalize";
import { getTankBySlug, getTopTankSlugs } from "@/lib/queries";

// Cache each tank page on Vercel Edge CDN for 2 hours (ISR)
export const revalidate = 7200;
// Pre-render a bounded set at build time; keep new and uncommon slugs on-demand.
export const dynamicParams = true;

export async function generateStaticParams(): Promise<{ slug: string }[]> {
  const configured = Number(process.env.TANK_PRERENDER_LIMIT ?? "200");
  const limit = Number.isSafeInteger(configured) && configured >= 0
    ? Math.min(configured, 600)
    : 200;
  const slugs = limit ? await getTopTankSlugs(limit) : [];
  return slugs.map((slug) => ({ slug }));
}

function computeRestockCycle(
  saleList: { startsAt: string }[]
): { avgDays: number; distinctSales: number; sinceYear: number } | null {
  if (saleList.length < 2) return null;

  // Sort ascending and collapse duplicate announcements within 7 days of the same offer
  const sortedMs = saleList
    .map((s) => Date.parse(s.startsAt))
    .filter((ms) => !Number.isNaN(ms))
    .sort((a, b) => a - b);

  const distinct: number[] = [];
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  for (const ms of sortedMs) {
    if (distinct.length === 0 || ms - distinct[distinct.length - 1] > sevenDaysMs) {
      distinct.push(ms);
    }
  }

  if (distinct.length < 2) return null;

  const spanMs = distinct[distinct.length - 1] - distinct[0];
  const avgDays = Math.max(
    1,
    Math.round(spanMs / (distinct.length - 1) / (24 * 60 * 60 * 1000))
  );
  const sinceYear = new Date(distinct[0]).getUTCFullYear();

  return { avgDays, distinctSales: distinct.length, sinceYear };
}

function formatDateLong(dateInput: Date | string): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatPriceText(params: {
  priceAmount: string | null;
  currency: string | null;
  priceLabel: string | null;
  baseGold: number | null;
}): { primary: string; unit: string | null; summary: string } {
  if (params.priceAmount && params.currency) {
    const num = Number(params.priceAmount);
    if (!Number.isNaN(num) && num > 0) {
      if (params.currency === "EUR") {
        const formatted = `€${num.toFixed(2)}`;
        return { primary: formatted, unit: null, summary: formatted };
      }
      if (params.currency === "GOLD") {
        const formatted = Math.round(num).toLocaleString("en-US");
        return {
          primary: formatted,
          unit: "Gold",
          summary: `${formatted} Gold`,
        };
      }
      if (params.currency === "BONDS") {
        const formatted = Math.round(num).toLocaleString("en-US");
        return {
          primary: formatted,
          unit: "Bonds",
          summary: `${formatted} Bonds`,
        };
      }
    }
  }

  if (params.priceLabel) {
    return {
      primary: params.priceLabel,
      unit: null,
      summary: params.priceLabel,
    };
  }

  if (params.baseGold && params.baseGold > 0) {
    const formatted = params.baseGold.toLocaleString("en-US");
    return {
      primary: formatted,
      unit: "Gold",
      summary: `${formatted} Gold (base value)`,
    };
  }

  return { primary: "—", unit: null, summary: "price not listed" };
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

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const data = await getTankBySlug(slug);

  if (!data) {
    return {
      title: "Tank Not Found",
      robots: { index: false, follow: false },
    };
  }

  const { tank, sales, isOnSaleNow } = data;
  const tierRoman = TIER_ROMAN[tank.tier] ?? String(tank.tier);
  const nationLabel = formatNation(tank.nation);
  const typeLabel = formatTankType(tank.type);
  const latest = selectDisplaySale(sales);
  const acquisition = getTankAcquisitionInfo(tank.tankId);

  const title = acquisition
    ? `How to Get ${tank.name} (${acquisition.locationLabel} — WoT EU)`
    : `${tank.name} Last Sold Date & Price (WoT EU)`;
  let description: string;

  if (acquisition) {
    description = `${tank.name} (Tier ${tierRoman} ${nationLabel} ${typeLabel}) is not sold in the World of Tanks EU Premium Shop. ${acquisition.howToGet}`;
  } else if (latest) {
    const priceInfo = formatPriceText({
      priceAmount: latest.priceAmount,
      currency: latest.currency,
      priceLabel: latest.priceLabel,
      baseGold: tank.priceGold,
    });
    const dateStr = formatDateLong(
      getEffectiveLastSoldDate({ ...latest, isActiveNow: isOnSaleNow })
    );
    const channelStr = formatChannel(latest.channel);
    description = isOnSaleNow
      ? `${tank.name} (Tier ${tierRoman} ${nationLabel} ${typeLabel}) is ON SALE NOW in World of Tanks EU since ${dateStr} for ${priceInfo.summary} (${channelStr}). View full sale history & restock alerts.`
      : `When was ${tank.name} (Tier ${tierRoman} ${nationLabel} ${typeLabel}) last sold in World of Tanks EU? Last offered on ${dateStr} for ${priceInfo.summary} (${channelStr}). View sale history & restock email alerts.`;
  } else if (tank.priceGold) {
    description = `Track when ${tank.name} (Tier ${tierRoman} ${nationLabel} ${typeLabel}, base ${tank.priceGold.toLocaleString("en-US")} Gold) goes on sale in World of Tanks EU. Subscribe for email alerts when it returns.`;
  } else {
    description = `Track when ${tank.name} (Tier ${tierRoman} ${nationLabel} ${typeLabel}) was last sold in World of Tanks EU and get an email notification when it returns to the shop.`;
  }

  const canonicalPath = `/tank/${data.slug}`;

  return {
    title,
    description,
    alternates: {
      canonical: canonicalPath,
    },
    openGraph: {
      type: "website",
      title,
      description,
      url: canonicalPath,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

export default async function TankDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const data = await getTankBySlug(slug);

  if (!data) {
    notFound();
  }

  // Consolidate alias URLs (e.g. /tank/t-34-85-rudy -> /tank/t-34-85-rudy-ussr) for clean SEO canonicals
  if (slug.trim().toLowerCase() !== data.slug) {
    permanentRedirect(`/tank/${data.slug}`);
  }

  const { tank, sales, isOnSaleNow, relatedTanks } = data;
  const tierRoman = TIER_ROMAN[tank.tier] ?? String(tank.tier);
  const nationLabel = formatNation(tank.nation);
  const typeLabel = formatTankType(tank.type);
  const latestSale = selectDisplaySale(sales);

  const lastSoldDate = latestSale
    ? getEffectiveLastSoldDate({ ...latestSale, isActiveNow: isOnSaleNow })
    : null;
  const lastSoldLabel = lastSoldDate ? formatDateLong(lastSoldDate) : "Checked every 2 hours";
  const lastSoldRelative = lastSoldDate ? formatRelativeDays(lastSoldDate) : "Not recorded yet";

  const latestPrice = formatPriceText({
    priceAmount: latestSale?.priceAmount ?? null,
    currency: latestSale?.currency ?? null,
    priceLabel: latestSale?.priceLabel ?? null,
    baseGold: tank.priceGold,
  });

  const siteBaseUrl = getSiteBaseUrl();
  const pageUrl = `${siteBaseUrl}/tank/${data.slug}`;
  const restockCycle = computeRestockCycle(sales);
  const acquisition = getTankAcquisitionInfo(tank.tankId);
  const alertsDisabled = Boolean(acquisition?.disableAlerts);

  const faqWhenAnswer = acquisition
    ? `${tank.name} is not sold in the World of Tanks EU Premium Shop. ${acquisition.howToGet}`
    : latestSale
      ? isOnSaleNow
        ? `${tank.name} is currently on sale in World of Tanks EU (${formatChannel(latestSale.channel)}), starting ${lastSoldLabel}${latestSale.endsAt ? ` through ${formatDateLong(latestSale.endsAt)}` : ""}.${restockCycle ? ` Historically it returns roughly every ${restockCycle.avgDays} days (${restockCycle.distinctSales} sales since ${restockCycle.sinceYear}).` : ""}`
        : `${tank.name} was last recorded on sale in World of Tanks EU on ${lastSoldLabel} (${lastSoldRelative}) via ${formatChannel(latestSale.channel)}.${restockCycle ? ` Based on ${restockCycle.distinctSales} recorded offers since ${restockCycle.sinceYear}, it returns roughly every ${restockCycle.avgDays} days.` : ""}`
      : `No World of Tanks EU sale has been recorded for ${tank.name} in our archive yet. Subscribe above to be emailed when it appears.`;

  const faqPriceAnswer = acquisition
    ? `${tank.name} is obtained via ${acquisition.locationLabel} (${acquisition.costLabel}) rather than for EUR or Gold in the Premium Shop.`
    : latestSale
      ? `On its most recent offer (${lastSoldLabel}), ${tank.name} was listed at ${latestPrice.summary} via ${formatChannel(latestSale.channel)}.${tank.priceGold ? ` Its base Wargaming Encyclopedia gold value is ${tank.priceGold.toLocaleString("en-US")} Gold.` : ""}`
      : tank.priceGold
        ? `According to the official Wargaming Encyclopedia API, ${tank.name} has a base value of ${tank.priceGold.toLocaleString("en-US")} Gold. Actual bundle prices in Gold or EUR vary by offer.`
        : `Wargaming does not publish a fixed base gold value for ${tank.name}; pricing depends on the specific Premium Shop, Auction, or special event bundle.`;

  const faqNotifyAnswer = acquisition
    ? `Shop restock alerts are disabled for ${tank.name} because it is not rotated in the Premium Shop. ${acquisition.howToGet}`
    : `Enter your email in the restock alert form on this page and click the confirmation link in your inbox. WoTAlerts checks official World of Tanks EU offers every 2 hours and emails you automatically when ${tank.name} returns.`;

  const eurPriceNum =
    latestSale?.currency === "EUR" && latestSale.priceAmount
      ? Number(latestSale.priceAmount)
      : null;
  const hasValidEurOffer =
    eurPriceNum !== null && !Number.isNaN(eurPriceNum) && eurPriceNum > 0;

  const productSchema = hasValidEurOffer
    ? {
        "@type": "Product",
        name: `${tank.name} (Tier ${tierRoman} ${nationLabel} ${typeLabel})`,
        description: faqWhenAnswer,
        image: tank.bigIcon || undefined,
        category: `World of Tanks EU Tier ${tierRoman} ${typeLabel}`,
        brand: {
          "@type": "Brand",
          name: "World of Tanks",
        },
        offers: {
          "@type": "Offer",
          url: pageUrl,
          price: eurPriceNum.toFixed(2),
          priceCurrency: "EUR",
          availability: isOnSaleNow
            ? "https://schema.org/InStock"
            : "https://schema.org/OutOfStock",
          validFrom: latestSale!.startsAt,
          ...(latestSale!.endsAt
            ? { priceValidUntil: latestSale!.endsAt.slice(0, 10) }
            : {}),
        },
      }
    : null;

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: "WoTAlerts",
            item: siteBaseUrl,
          },
          {
            "@type": "ListItem",
            position: 2,
            name: `Tier ${tierRoman} ${tank.name}`,
            item: pageUrl,
          },
        ],
      },
      ...(productSchema ? [productSchema] : []),
      {
        "@type": "FAQPage",
        mainEntity: [
          {
            "@type": "Question",
            name: `When was ${tank.name} last sold in World of Tanks EU?`,
            acceptedAnswer: {
              "@type": "Answer",
              text: faqWhenAnswer,
            },
          },
          {
            "@type": "Question",
            name: `How much does ${tank.name} cost in World of Tanks EU?`,
            acceptedAnswer: {
              "@type": "Answer",
              text: faqPriceAnswer,
            },
          },
          {
            "@type": "Question",
            name: `How can I get notified when ${tank.name} goes on sale again?`,
            acceptedAnswer: {
              "@type": "Answer",
              text: faqNotifyAnswer,
            },
          },
        ],
      },
    ],
  };

  const safeLatestUrl = sanitizeHttpUrl(latestSale?.sourceUrl);

  return (
    <div className="space-y-4 md:space-y-6 max-md:[overflow-wrap:anywhere]">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />

      {/* Breadcrumbs */}
      <nav
        aria-label="Breadcrumb"
        className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Link href="/" className="hover:text-foreground transition">
            Catalog
          </Link>
          <ChevronRight className="h-3.5 w-3.5" />
          <span>Tier {tierRoman}</span>
          <ChevronRight className="h-3.5 w-3.5" />
          <span className="text-foreground font-medium">{tank.name}</span>
        </div>

        <Button variant="ghost" size="sm" asChild>
          <Link href="/">
            <ArrowLeft className="h-3.5 w-3.5" />
            All Tanks
          </Link>
        </Button>
      </nav>

      {/* Hero header */}
      <section className="flex flex-col gap-4 rounded-xl border bg-card p-4 md:gap-5 md:p-6 md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 flex-col items-start gap-3 md:flex-row md:gap-4">
          {tank.bigIcon ? (
            <TankImage
              src={tank.bigIcon} tankId={tank.tankId}
              alt={tank.name}
              width={128}
              height={80}
              className="h-16 w-28 shrink-0 rounded-lg border border-border/80 bg-muted/75 dark:bg-muted/50 object-contain p-1"
            />
          ) : null}
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary" className="font-mono">
                Tier {tierRoman}
              </Badge>
              <Badge variant="outline">{nationLabel}</Badge>
              <Badge variant="outline">{typeLabel}</Badge>
              {isOnSaleNow &&
                (latestSale?.channel === "loot_boxes" ? (
                  <Badge
                    variant="outline"
                    className="gap-1.5 border-fuchsia-700/25 bg-fuchsia-700/10 font-semibold text-fuchsia-800 dark:border-fuchsia-400/30 dark:bg-fuchsia-400/15 dark:text-fuchsia-300"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-fuchsia-600 dark:bg-fuchsia-400" />
                    IN LOOT BOXES NOW
                  </Badge>
                ) : (
                  <Badge
                    variant="outline"
                    className="gap-1.5 border-emerald-700/25 bg-emerald-700/10 font-semibold text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400" />
                    ON SALE NOW
                  </Badge>
                ))}
              {acquisition && (
                <Badge
                  variant="outline"
                  className={`font-semibold ${getAcquisitionBadgeClasses(acquisition.tone)}`}
                >
                  {acquisition.locationLabel}
                </Badge>
              )}
            </div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              {acquisition
                ? `How to Get ${tank.name} (WoT EU)`
                : `${tank.name} Last Sold Date & Price (WoT EU)`}
            </h1>
            <p className="text-sm text-muted-foreground max-w-2xl">
              {faqWhenAnswer}
            </p>
          </div>
        </div>

        {safeLatestUrl && isOnSaleNow && !alertsDisabled && (
          <Button asChild className="shrink-0 max-md:h-11">
            <a
              href={safeLatestUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              View Current Offer
              <ExternalLink className="h-4 w-4" />
            </a>
          </Button>
        )}
      </section>

      {/* 3 summary cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card className="py-4 gap-1">
          <CardHeader className="pb-0">
            <CardDescription>
              {acquisition ? "Availability" : "Last Sold (WoT EU)"}
            </CardDescription>
            <CardTitle className="text-xl tabular-nums">
              {acquisition
                ? acquisition.badgeSublabel
                : lastSoldRelative}
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {acquisition
                ? acquisition.locationLabel
                : lastSoldLabel}
            </p>
          </CardHeader>
        </Card>

        <Card className="py-4 gap-1">
          <CardHeader className="pb-0">
            <CardDescription>
              {acquisition
                ? "How to Obtain"
                : latestSale
                  ? "Last Recorded Price"
                  : "Base Encyclopedia Value"}
            </CardDescription>
            <CardTitle className="text-xl tabular-nums flex flex-wrap items-baseline gap-1.5">
              <span>
                {acquisition ? acquisition.costLabel : latestPrice.primary}
              </span>
              {!acquisition && latestPrice.unit && (
                <span className="text-xs font-medium text-muted-foreground">
                  {latestPrice.unit}
                </span>
              )}
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {acquisition
                ? "Not sold in the Premium Shop"
                : latestSale
                  ? formatChannel(latestSale.channel)
                  : tank.priceGold
                    ? "Wargaming base gold value"
                    : "Bundle pricing varies"}
            </p>
          </CardHeader>
        </Card>

        <Card className="py-4 gap-1">
          <CardHeader className="pb-0">
            <CardDescription>
              {alertsDisabled ? "Shop Restock Alerts" : "Active Alert Watchers"}
            </CardDescription>
            <CardTitle className="text-xl tabular-nums inline-flex items-center gap-2">
              {alertsDisabled ? (
                <>
                  <BellOff className="h-4 w-4 text-muted-foreground" />
                  Not Applicable
                </>
              ) : (
                <>
                  <Bell className="h-4 w-4 text-muted-foreground" />
                  {tank.watchersCount}
                </>
              )}
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {alertsDisabled
                ? "Earned or unlocked permanently in-game"
                : restockCycle
                  ? `Usually returns every ~${restockCycle.avgDays} days (${restockCycle.distinctSales} sales since ${restockCycle.sinceYear})`
                  : `${sales.length} recorded sale${sales.length === 1 ? "" : "s"} in archive`}
            </p>
          </CardHeader>
        </Card>
      </section>

      {/* Inline restock alert subscription form OR permanent in-game acquisition guide */}
      {acquisition && alertsDisabled ? (
        <Card className="border-indigo-500/30 bg-indigo-500/[0.04] dark:bg-indigo-400/[0.06]">
          <CardHeader>
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300">
                <Info className="h-4 w-4" />
              </span>
              <div className="space-y-1">
                <CardTitle className="text-base">
                  Where to Get {tank.name} In-Game
                </CardTitle>
                <CardDescription className="text-sm leading-relaxed text-foreground/85">
                  {acquisition.howToGet}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-0">
            <p className="text-xs text-muted-foreground">
              {acquisition.disabledReason}
            </p>
            <Button type="button" variant="outline" size="sm" disabled>
              <BellOff className="h-3.5 w-3.5" />
              Shop Alerts Disabled
            </Button>
          </CardContent>
        </Card>
      ) : (
        <TankSubscribeForm
          tankId={tank.tankId}
          tankName={tank.name}
          tankTier={tank.tier}
        />
      )}

      {/* Full crawlable Sale History table */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            {tank.name} Sale History (EU Server)
          </CardTitle>
          <CardDescription>
            Chronological log of recorded World of Tanks EU offers for{" "}
            {tank.name}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {sales.length === 0 ? (
            <div className="rounded-lg border bg-muted/40 p-6 text-center text-sm text-muted-foreground">
              {acquisition
                ? `${tank.name} has no Premium Shop sales because it is obtained in-game via ${acquisition.locationLabel}.`
                : `No sales have been recorded for ${tank.name} yet. Subscribe above to get an email alert as soon as it returns to the EU shop.`}
            </div>
          ) : (
            <div className="rounded-lg border overflow-hidden">
              <Table className="max-md:block">
                <TableHeader className="max-md:sr-only">
                  <TableRow>
                    <TableHead>Start Date</TableHead>
                    <TableHead>End Date</TableHead>
                    <TableHead>Channel</TableHead>
                    <TableHead>Price</TableHead>
                    <TableHead>Announcement</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="max-md:block">
                  {sales.map((sale) => {
                    const price = formatPriceText({
                      priceAmount: sale.priceAmount,
                      currency: sale.currency,
                      priceLabel: sale.priceLabel,
                      baseGold: null,
                    });
                    const safeUrl = sanitizeHttpUrl(sale.sourceUrl);
                    return (
                      <TableRow
                        key={sale.id}
                        className="max-md:grid max-md:grid-cols-2 max-md:gap-2 max-md:p-3 max-md:[&>td]:p-0 max-md:[&>td]:whitespace-normal"
                      >
                        <TableCell className="whitespace-nowrap">
                          <span className="block text-xs text-muted-foreground md:hidden">Start</span>
                          <span className="inline-flex items-center gap-1.5 font-medium">
                            <Calendar className="hidden md:block h-3.5 w-3.5 text-muted-foreground" />
                            {formatDateLong(sale.startsAt)}
                          </span>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground max-md:text-right">
                          <span className="block text-xs md:hidden">End</span>
                          {sale.endsAt ? formatDateLong(sale.endsAt) : "—"}
                        </TableCell>
                        <TableCell>
                          <Badge variant="secondary" className="max-md:whitespace-normal">
                            {formatChannel(sale.channel)}
                          </Badge>
                        </TableCell>
                        <TableCell className="whitespace-nowrap font-semibold tabular-nums max-md:text-right">
                          {price.primary}
                          {price.unit ? ` ${price.unit}` : ""}
                        </TableCell>
                        <TableCell className="whitespace-normal max-w-xs max-md:col-span-2 max-md:max-w-none">
                          <div className="space-y-0.5">
                            {safeUrl ? (
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4 hover:text-muted-foreground"
                              >
                                {sale.sourceTitle || "Official offer"}
                                <ExternalLink className="h-3 w-3 shrink-0" />
                              </a>
                            ) : (
                              <span>{sale.sourceTitle || "Recorded offer"}</span>
                            )}
                            {sale.notes && (
                              <p className="text-xs text-muted-foreground">
                                {sale.notes}
                              </p>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Visible FAQ section (matches JSON-LD FAQPage) */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            Frequently Asked Questions ({tank.name})
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div className="space-y-1">
            <h2 className="font-semibold text-foreground">
              When was {tank.name} last sold in World of Tanks EU?
            </h2>
            <p className="text-muted-foreground">{faqWhenAnswer}</p>
          </div>
          <div className="space-y-1">
            <h2 className="font-semibold text-foreground">
              How much does {tank.name} cost in World of Tanks EU?
            </h2>
            <p className="text-muted-foreground">{faqPriceAnswer}</p>
          </div>
          <div className="space-y-1">
            <h2 className="font-semibold text-foreground">
              How can I get notified when {tank.name} goes on sale again?
            </h2>
            <p className="text-muted-foreground">{faqNotifyAnswer}</p>
          </div>
        </CardContent>
      </Card>

      {/* Related Tanks internal linking */}
      {relatedTanks.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold tracking-tight">
            Related Tier {tierRoman} Premium Tanks
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {relatedTanks.map((rel) => (
              <Link
                key={rel.tankId}
                href={`/tank/${rel.slug}`} prefetch={false}
                className="flex items-center gap-3 rounded-xl border bg-card p-3 transition hover:bg-accent/50"
              >
                {rel.bigIcon ? (
                  <TankImage
                    src={rel.bigIcon} tankId={rel.tankId}
                    alt={rel.name}
                    width={64}
                    height={40}
                    loading="lazy"
                    className="h-10 w-16 shrink-0 rounded-md border bg-muted/50 object-contain p-0.5"
                  />
                ) : (
                  <div className="h-10 w-16 shrink-0 rounded-md border bg-muted/50" />
                )}
                <div className="min-w-0">
                  <div className="truncate font-medium text-sm text-foreground">
                    {rel.name}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    Tier {TIER_ROMAN[rel.tier] ?? rel.tier} ·{" "}
                    {formatNation(rel.nation)} · {formatTankType(rel.type)}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
