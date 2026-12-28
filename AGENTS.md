# WoTAlerts

Start with the affected symbol and its tests. Open a guide only when you need more context. Paths below are relative to the repository root.

| Task | Start here | Optional guide |
| --- | --- | --- |
| RSS, Gemini, fallback | `src/lib/ai-verifier.ts`, `src/lib/rss-parser.ts` | [Offers](docs/offer-extraction.md) |
| Sale emails, retries | `src/lib/notifications.ts` | [Delivery](docs/notifications.md) |
| Consent, sign-in, tokens | `src/app/api/`, `src/lib/session.ts` | [Access](docs/security.md) |
| Jobs, catalog, data flow | `src/lib/check-offers-runner.ts`, `src/lib/queries.ts` | [Architecture](docs/architecture.md) |
| Database schema, migrations | `src/db/schema.ts`, `drizzle.config.ts` | [Architecture](docs/architecture.md) |
| Sync, images, CPU caching | `scripts/sync-tanks.ts`, `src/lib/tank-images.ts`, `src/lib/catalog-cache.ts` | [Vercel CPU](docs/vercel-cpu-optimization.md) |
| VPS, Dokploy, services, monitoring | `docs/infrastructure.md`, `services/article-fetcher/` | [Infrastructure](docs/infrastructure.md) |

## Keep output focused

- Search first, e.g. `rg -n 'dispatchSaleNotifications' src tests`. Inspect the matching function and expand to callers, schema or related flows as needed.
- In PowerShell, use `Get-Content src/lib/notifications.ts | Select-Object -Skip 37 -First 30` for a slice. Adjust offsets to current search results.
- Never run `db:push` or live sync/backfill scripts against production. Skip generated files and full logs unless needed.
- For code changes, start with a focused test, e.g. `npm test -- tests/ai-verifier.test.ts`. Check failures and exit status. Run `npm run typecheck` and broaden to `npm test` for shared behavior. Summarize results and any gaps.
- Use fixtures, mocked services and isolated test data. Keep credentials and subscriber details out of output.
