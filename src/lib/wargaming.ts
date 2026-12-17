import type { NewTank } from "@/db/schema";
import { normalizeHttpsUrl, normalizeTankName } from "@/lib/normalize";

const WG_API_BASE = "https://api.worldoftanks.eu/wot/encyclopedia/vehicles/";
const WG_FIELDS = [
  "tank_id",
  "name",
  "short_name",
  "tier",
  "nation",
  "type",
  "is_premium",
  "is_gift",
  "price_gold",
  "images",
].join(",");
const WG_CONCURRENCY = 4; // Safely below Wargaming's 10 req/s Mobile rate limit

interface WgVehicleRaw {
  tank_id: number;
  name: string;
  short_name?: string;
  tier: number;
  nation: string;
  type: string;
  is_premium?: boolean;
  is_gift?: boolean;
  price_gold?: number | null;
  images?: {
    big_icon?: string | null;
    contour_icon?: string | null;
    small_icon?: string | null;
  } | null;
}

interface WgApiResponse {
  status: "ok" | "error";
  meta?: {
    count: number;
    page_total: number;
    total: number;
    limit: number;
    page: number;
  };
  data?: Record<string, WgVehicleRaw>;
  error?: {
    code: number;
    message: string;
    field?: string;
    value?: string;
  };
}

async function fetchVehiclesPage(
  applicationId: string,
  pageNo: number
): Promise<WgApiResponse> {
  const params = new URLSearchParams({
    application_id: applicationId,
    language: "en",
    limit: "100",
    page_no: String(pageNo),
    fields: WG_FIELDS,
  });

  const res = await fetch(`${WG_API_BASE}?${params.toString()}`, {
    headers: {
      Accept: "application/json",
    },
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(`Wargaming API HTTP error ${res.status} on page ${pageNo}`);
  }

  const json = (await res.json()) as WgApiResponse;
  if (json.status !== "ok" || !json.data) {
    const errMsg = json.error
      ? `${json.error.code} ${json.error.message} (${json.error.value ?? ""})`
      : "Unknown Wargaming API error";
    throw new Error(`Wargaming API error on page ${pageNo}: ${errMsg}`);
  }

  return json;
}

function mapVehicles(data: Record<string, WgVehicleRaw>, now: Date): NewTank[] {
  const mapped: NewTank[] = [];
  for (const raw of Object.values(data)) {
    if (!raw || typeof raw.tank_id !== "number" || !raw.name) continue;
    mapped.push({
      tankId: raw.tank_id,
      name: raw.name.trim(),
      shortName: (raw.short_name ?? raw.name).trim(),
      normalizedName: normalizeTankName(raw.name),
      tier: raw.tier ?? 1,
      nation: raw.nation ?? "unknown",
      type: raw.type ?? "unknown",
      isPremium: Boolean(raw.is_premium),
      isGift: Boolean(raw.is_gift),
      priceGold:
        typeof raw.price_gold === "number" && raw.price_gold > 0
          ? raw.price_gold
          : null,
      bigIcon: normalizeHttpsUrl(raw.images?.big_icon),
      contourIcon: normalizeHttpsUrl(raw.images?.contour_icon),
      updatedAt: now,
    });
  }
  return mapped;
}

export async function fetchAllWargamingTanks(
  applicationId: string
): Promise<NewTank[]> {
  const trimmedId = applicationId?.trim();
  if (!trimmedId) {
    throw new Error(
      "WG_APPLICATION_ID is required. Register a free Mobile/Standalone app at https://developers.wargaming.net/."
    );
  }

  const now = new Date();
  const firstPage = await fetchVehiclesPage(trimmedId, 1);
  const results: NewTank[] = mapVehicles(firstPage.data ?? {}, now);

  const pageTotal = firstPage.meta?.page_total ?? 1;
  if (pageTotal <= 1) {
    return results;
  }

  // Fetch remaining pages in bounded parallel batches
  const remainingPages = Array.from(
    { length: pageTotal - 1 },
    (_, idx) => idx + 2
  );

  for (let i = 0; i < remainingPages.length; i += WG_CONCURRENCY) {
    const batch = remainingPages.slice(i, i + WG_CONCURRENCY);
    const responses = await Promise.all(
      batch.map((pageNo) => fetchVehiclesPage(trimmedId, pageNo))
    );
    for (const resp of responses) {
      results.push(...mapVehicles(resp.data ?? {}, now));
    }
  }

  return results;
}
