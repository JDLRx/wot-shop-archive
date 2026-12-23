# WoTAlerts data flow

- The weekly catalog sync uses `scripts/sync-tanks.ts`. Check `src/db/schema.ts` for stored fields and indexes.
- For scheduled scans, follow `.github/workflows/check-offers.yml` to `src/app/api/cron/check-offers/route.ts` and `runCheckOffers` in `src/lib/check-offers-runner.ts`. The local CLI entry is `scripts/check-offers.ts`. Inspect the deployed route when debugging workflow status.
- For catalog discrepancies, start with the affected query in `src/lib/queries.ts`. Compare the homepage, `src/app/tank/[slug]/page.tsx` and its sharing image when sale windows overlap. Check `tests/last-sold.test.ts` and `tests/offer-safety.test.ts`.
- For client filtering, locate the relevant handler in `src/components/TankCatalog.tsx` and check `tests/search.test.ts`.
