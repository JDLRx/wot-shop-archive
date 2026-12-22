# Vercel Active CPU optimization

The Vercel Hobby allowance is 4 CPU hours over 30 days (8 CPU minutes per day on average). The December 22, 2026 Functions export showed 64.584 seconds across the 50 visible routes. Tank pages used approximately 45.924 seconds (71.1%), social images 7 seconds (10.8%), private alert session reads 4.4 seconds (6.8%), and the offer checker 0.82 seconds (1.3%). This is a partial sample, and its time range is unknown.

## Changes active on deployment

- Tank links remain ordinary Next.js links with automatic prefetch disabled. Opening a tank still performs client navigation. Speculative requests from visitors scrolling the catalog are avoided.
- Up to 200 canonical premium/gift tank pages are pre-rendered at build time, prioritizing recently sold tanks. Set `TANK_PRERENDER_LIMIT` to an integer from 0 to 600 to tune build time and database work. Unbuilt tanks and existing aliases are still resolved on demand.
- Public tank sale histories share a per-tank Data Cache entry across detail pages, their social previews and the history API. New sales invalidate that tank's entry and the aggregate catalog, without invalidating the shared metadata index or unrelated sale histories. Cache hits recompute active sale state from timestamps.
- The premium metadata index has its own cache tag and a small shared version entry. Warm functions reuse the parsed index until that version changes. A weekly sync conditionally updates changed records and invalidates metadata when it changes. Metadata invalidation can affect related tank lists and canonical slugs.
- Tank HTML and social previews use two-hour ISR. This retains the existing page freshness bound for watcher counts, offer boundaries, and relative date labels. Extending it without durable invalidation of every time-sensitive dependency would risk stale public content. Tank history responses use five-minute ISR and share the sale tag. The social preview browser cache is revalidated at its stable URL.
- Browser components share concurrent private session GETs. Results are not persisted between reads. Session mutations wait for the cookie-writing GET and invalidate obsolete results. Returning to a visible tab and cross-tab change signals refresh sessions. Cookies and server authorization remain authoritative.
- The client shares in-flight tank history requests and reuses successful results for five minutes. Failed requests can be retried.

The existing two-hour Data Cache expiry remains a recovery mechanism for manual database changes and failures to invalidate. Direct database changes to sales (including backfills, edits and deletions) can be followed by the authenticated `POST /api/cron/invalidate-catalog?kind=tanks` with JSON `{"tankIds":[123,456]}` (1–600 positive PostgreSQL integer IDs). Renames, deletes of catalog records and related metadata changes can use `?kind=metadata`. The latter invalidates metadata and aggregate catalog together. Both use the existing cron Bearer authentication. Never put secrets in a URL.

## Optional public image mirror

Continue using the signed private Blob route by default. To serve already approved, content-addressed PNGs directly from a public CDN:

1. Create a separate **public** Vercel Blob store for tank PNGs only. Leave the existing store private.
2. Set `TANK_IMAGE_PUBLIC_ORIGIN` to its exact HTTPS origin (without a trailing slash) and `TANK_IMAGE_PUBLIC_BLOB_TOKEN` to that store's write token on a trusted maintenance runner. Retain the existing private `BLOB_READ_WRITE_TOKEN` on that runner.
3. Run `npm run mirror:tank-images -- --limit=25`. Repeat in bounded batches as the Blob operation allowance permits. The script verifies the private registry and PNG checksum, writes immutable public PNGs, then records successful publications back in the private registry using conditional writes. It never publishes the private registry. The limit is 1–100 per run. It is safe to retry after an interrupted run.
4. Configure the **same origin** in Vercel's build/runtime environment and deploy only when approved. The public write token is needed on the maintenance runner only. The exact origin is added to the image CSP. Only successfully mirrored hashes use the public origin. A failed public image load in the browser falls back to the existing tank-ID image route, and email links continue to use that route.
5. Mirror newly synchronized hashes when appropriate. New or changed images continue using private delivery until successfully mirrored. Avoid scheduling bulk mirrors without assessing the shared Blob operations budget.

Rollback by removing `TANK_IMAGE_PUBLIC_ORIGIN` from Vercel and redeploying. Existing private links remain valid; no store conversion or data deletion is required. Public PNGs may remain accessible at their published URLs.

## Optional GitHub Actions offer checks

The workflow keeps its existing two-hour schedule and Vercel invocation unless the GitHub repository variable `OFFER_CHECK_EXECUTION` is set to `github`.

Before switching:

- Deploy a version that includes the authenticated invalidation route, when deployment is separately approved.
- Ensure Actions secrets `DATABASE_URL`, `SMTP_USER`, `SMTP_PASS`, `CRON_SECRET`, and the same `GEMINI_API_KEY` and `BLOB_READ_WRITE_TOKEN` used for offer verification and email images are available. Configure Actions variables `GEMINI_MODEL`, `SMTP_HOST`, `SMTP_PORT`, `EMAIL_FROM` and `EMAIL_REPLY_TO` to match the deployment if customized. Empty optional values use the application's existing defaults.
- Set the GitHub variable `OFFER_CHECK_EXECUTION=github` to switch the scheduled and manual workflow executions. Optionally set the same Vercel environment variable and redeploy to explicitly disable the old hosted scanner for non-dry-run requests.
- Check the first scheduled job's status, verification and notification counts, and invalidation result. Confirm the GitHub runner can access the database, Gemini (if configured) and SMTP. The workflow retains image synchronization on Vercel.

Both entry points acquire an atomic database lease using the existing `sync_status` table. Concurrent checks return a busy response, and an abandoned lease expires after 30 minutes. GitHub bounds the job to 20 minutes. The CLI should likewise run within the lease duration. Existing per-sale and notification delivery claims continue to prevent normal retries from inserting duplicate auto sales or sending duplicate notifications. The workflow invokes cache invalidation even after a failed scan and retries callback failures. The endpoint scans committed sales since its last successful watermark (24 hours on its first run) and invalidates their tank IDs. No new schema migration is required.

To roll back, first remove the hosted `OFFER_CHECK_EXECUTION=github` setting and deploy if it was set, then unset the GitHub repository variable so scheduled runs return to the Vercel endpoint. The shared lease protects overlapping invocations during the switch.

## Measurement after an approved deployment

Compare equivalent traffic intervals in Vercel Functions sorted by Active CPU. Track total Active CPU, invocations and CPU per invocation for generic and named tank routes, previews, sessions, history API and cron. Also compare ISR reads/writes, Blob advanced operations, CDN traffic, origin transfer and errors. Examine sale pages around start/end boundaries and verify one changed tank and one unaffected tank.

At the prior peak of approximately 20 CPU minutes/day, a 60% reduction reaches the eight-minute budget and a 90% reduction reaches two minutes/day. These are targets. Savings depend on the fraction of traffic removed by disabling speculative requests, cache hit rates and real workload mix. The three largest visible groups represented about 89% of the partial sample. A 99% overall reduction cannot be inferred from that sample. Do not equate local response latency or the number of fewer queries with Vercel Active CPU time.

## Local production-mode comparison

The original commit and the optimized implementation were built in isolated directories with the same 24-tank fake Neon dataset. A headless browser loaded the homepage, scrolled the list and opened the same tank. Both builds completed successfully.

| Measurement | Original | Optimized |
|---|---:|---:|
| Tank pages generated at build | 1 | 24 |
| Background tank requests while scrolling | 24 | 0 |
| Initial alert session GETs | 2 | 1 |
| Tank requests on the actual click | 0 (prefetched) | 1 |
| Second identical social preview request | 313 ms, uncached | 9 ms, ISR HIT |
| Second identical history API request | 4 ms, uncached on local server | 5 ms, ISR HIT |

The image bytes matched on cold and warm requests before changing the fixture. The authenticated invalidation callback then changed one tank's price from 12 to 14. Its page, history response and preview all regenerated and reflected the new sale. An unrelated tank kept its identical cached response and reported an ISR HIT. An invalid preview slug returned 404 with a no-store response.

The latency numbers are illustrative single-request local measurements. Production uses a different CPU and CDN, and the fixture contains fewer tanks than the real catalog. The measured request elimination (24 of 24 speculative requests in this scenario), session coalescing (one fewer of two initial reads) and cache HIT behavior are independent of latency. The original implementation's Vercel CDN may also satisfy some preview or history requests without invoking functions.
