import { cookies } from "next/headers";
import { TankCatalog } from "@/components/TankCatalog";
import { parseSubscribedCookie, SUBSCRIBED_COOKIE_NAME } from "@/lib/cookies";
import { getTanksWithSales } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string; tank?: string }>;
}) {
  const [{ configured, tanks, freshness }, params, cookieStore] =
    await Promise.all([getTanksWithSales(), searchParams, cookies()]);

  const initialSubscribedTankIds = parseSubscribedCookie(
    cookieStore.get(SUBSCRIBED_COOKIE_NAME)?.value
  );

  return (
    <TankCatalog
      configured={configured}
      initialTanks={tanks}
      initialSubscribedTankIds={initialSubscribedTankIds}
      freshness={freshness}
      notice={params.notice ?? null}
      noticeTank={params.tank ?? null}
    />
  );
}
