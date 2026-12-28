# WoTAlerts Infrastructure & Architecture Map

This document is the plain-English map of every service, provider, and data flow in WoTAlerts—kept next to the code so you never have to piece it together from memory.

> **Why it feels busy right now (Parallel Run):** During the Hetzner VPS migration, the **new VPS stack** and the **old Vercel + Neon production stack** are running side by side. On Cutover Day, the entire legacy stack is turned off and removed.

---

## The 3-Bucket Mental Model

Everything in the final architecture fits into three buckets:

1. **Your Server (Hetzner VPS via Dokploy)** — Almost the entire app lives here: Next.js web app & cron scripts (`wot-app`), private PostgreSQL database (`wot-db`), static tank image server (`wot-images`), and the status dashboard (`uptime-kuma`).
2. **Two Tiny Cloud Helpers** — **Cloudflare** (off-site daily database backups in R2, plus DNS/CDN on Cutover Day) and a **1-file Vercel `fra1` fetcher** (`wotalerts-article-fetcher`, exists solely because Wargaming's WAF challenges Hetzner IPs when fetching news article HTML).
3. **External APIs You Consume** — **Wargaming EU** (RSS, news HTML, Tankopedia API), **Google Gemini** (reads articles and extracts tank sales), and **Gmail SMTP** (delivers alert emails).

---

## System Graph

```mermaid
flowchart LR
  Users["Visitors & Subscribers\n(Browser + Email)"]
  GitHub["GitHub Repo\n(JDLRx/wot-shop-archive)"]

  subgraph VPS["Hetzner VPS (49.12.43.145) · Managed by Dokploy"]
    Dokploy["Dokploy + Traefik\n(panel.wotalerts.com)\nSSL · Deploys · Crons · Backups"]
    App["wot-app (Next.js)\n(vps.wotalerts.com -> wotalerts.com)\nWeb UI · API · Scheduled Scripts"]
    Images["wot-images (Nginx)\n(images.wotalerts.com)\nServes 1,050 Tank PNGs"]
    DB[("wot-db (Postgres 16)\nTanks · Sales · Subscribers · Logs\n(Private Docker Network)")]
    Disk[("VPS Disk Volume\n/data/wot-tank-images")]
    Kuma["uptime-kuma\n(status.wotalerts.com)\nOne-Screen Health Dashboard"]
  end

  subgraph Helpers["Small Cloud Helpers"]
    CF["Cloudflare\nR2 Backups (wotalerts-backups)\n+ Future DNS & CDN"]
    Fetcher["Vercel fra1 Fetch Helper\n(wotalerts-article-fetcher)\n~10-30 HTML fetches/month"]
  end

  subgraph External["External APIs"]
    WG["Wargaming EU\nRSS · News HTML · Tankopedia API"]
    Gemini["Google Gemini API\nExtracts Tank Sales & Prices"]
    Gmail["Gmail SMTP\n(smtp.gmail.com:465)"]
  end

  subgraph Legacy["TEMPORARY Legacy Stack (Retires on Cutover Day)"]
    OldVercel["Old Vercel (wotalerts)\nCurrent live wotalerts.com"]
    OldNeon[("Old Neon Postgres\nCurrent live DB")]
    OldGHA["Old GitHub Actions\nTriggers old Vercel crons"]
  end

  Users -->|HTTPS| App
  Users -->|Tank PNGs| Images
  App -->|SQL| DB
  App -->|Write PNGs| Disk
  Images -->|Read PNGs| Disk

  GitHub -->|Auto-deploy| Dokploy
  Dokploy -->|Build & Cron| App
  Dokploy -->|Daily pg_dump| DB
  Dokploy -->|Upload .sql.gz| CF

  App -->|RSS & Tank API| WG
  App -->|New article HTML| Fetcher
  Fetcher -->|fra1 HTTPS| WG
  App -->|Verify & extract| Gemini
  App -->|Send alerts| Gmail
  Gmail -->|Emails| Users

  Kuma -->|Monitors| App
  Kuma -->|Monitors| Images
  Kuma -->|Monitors| Fetcher

  Users -.->|Until Cutover| OldVercel
  OldVercel -.-> OldNeon
  OldGHA -.-> OldVercel
```

---

## The 5 Core Flows

1. **Visitor Opens the Site**
   - Browser hits `wot-app` (Traefik terminates HTTPS automatically) and loads tank PNGs from `wot-images`.
   - `wot-app` reads cached catalog/sale data from `wot-db` (private Postgres container).
2. **Every 2 Hours — Offer Check (`npm run check:offers`)**
   - Dokploy runs `npm run check:offers` inside `wot-app` (`0 */2 * * *`).
   - `wot-app` fetches the Wargaming EU RSS feed directly from the VPS.
   - Only when a **new** article appears, `wot-app` calls `wotalerts-article-fetcher` on Vercel (`fra1`) to download the article HTML cleanly.
   - Google Gemini parses the HTML into structured tank sales, `wot-app` writes them to `wot-db`, calls its local cache-invalidation endpoint (`INTERNAL_APP_URL`), and sends subscriber emails via Gmail SMTP.
3. **Weekly Sunday 04:00 UTC — Tank Catalog Sync (`npm run sync:tanks`)**
   - Dokploy runs `npm run sync:tanks` inside `wot-app`.
   - Fetches new/updated tanks from the Wargaming Tankopedia API, updates `wot-db`, and saves tank PNGs to `/data/wot-tank-images`.
4. **Daily 03:00 UTC — Off-Site Database Backup**
   - Dokploy runs `pg_dump` against `wot-db` and uploads the compressed `.sql.gz` file to Cloudflare R2 (`wotalerts-backups`, keeping the latest 14 daily dumps).
5. **Deploying Code Changes**
   - Push to GitHub → Dokploy pulls the branch, builds the Docker image on the VPS (~3.5 min), and restarts `wot-app`.

---

## Services & Providers Reference

| Provider / Tool | What Runs There | Address / Dashboard | After Cutover |
| --- | --- | --- | --- |
| **Hetzner Cloud** | Linux VPS (`CX23`, `49.12.43.145`) hosting all containers | `https://console.hetzner.cloud` | Keep |
| **Dokploy** | Self-hosted control panel (`wot-app`, `wot-db`, `wot-images`, `uptime-kuma`, crons, backups) | `https://panel.wotalerts.com` | Keep (Main home) |
| **Uptime Kuma** | Single-pane health & uptime dashboard for all services | `https://status.wotalerts.com` | Keep |
| **Cloudflare** | R2 bucket `wotalerts-backups` (14-day backups) + future DNS/CDN | `https://dash.cloudflare.com` | Keep |
| **Vercel (`wotalerts-article-fetcher`)** | Stateless 1-file `fra1` HTML fetch helper (~10–30 calls/mo, Hobby free tier) | `https://vercel.com/woteutanktracker` | Keep (Helper only) |
| **GitHub** | Source repository (`JDLRx/wot-shop-archive`) | `https://github.com/JDLRx/wot-shop-archive` | Keep (Repo can be private; disable Actions) |
| **Google AI Studio + Gmail** | `GEMINI_API_KEY` (article parsing) & Gmail App Password (SMTP alerts) | `https://aistudio.google.com` | Keep |
| **Wargaming Dev Portal** | `WG_APPLICATION_ID` for weekly Tankopedia API sync | `https://developers.wargaming.net` | Keep (Set & forget) |
| **Vercel (`wotalerts`)** | Old live production website | `https://wotalerts.com` | **Retire** |
| **Neon Postgres** | Old live production database | `https://console.neon.tech` | **Retire** |
| **GitHub Actions** | Old production cron trigger workflows | GitHub Actions tab | **Retire** |

---

## Single-Dashboard Monitoring (`status.wotalerts.com`)

`uptime-kuma` runs as a lightweight container inside Dokploy (persistent SQLite data in `/data/uptime-kuma`) to give you one green/red screen for the entire stack.

### Recommended 6 Monitors

| # | Monitor | Target / Check | What Failure It Catches |
| --- | --- | --- | --- |
| 1 | **Main App & DB** | HTTPS `GET` `https://vps.wotalerts.com/api/tanks` (switch to `wotalerts.com` at cutover), expect `200` + keyword `lastCheckedAt` | Next.js crash, Postgres unreachable, Traefik/SSL failure |
| 2 | **Tank Image Server** | HTTPS `GET` `https://images.wotalerts.com/tank-images/files/0022a3db448fb62778801ff028f6fcaa935dfd158848131458960adcf6ff1c75.png`, expect `200` | Nginx down, `/data/wot-tank-images` mount broken |
| 3 | **Offer-Check Freshness** | JSON Query on `https://vps.wotalerts.com/api/tanks` (or Push Heartbeat from `check-offers`) checking `lastCheckedAt` | Dokploy 2h cron stopped, RSS/Gemini failure |
| 4 | **Vercel `fra1` Fetch Helper** | HTTPS `GET` `https://wotalerts-article-fetcher.vercel.app/api/fetch-article`, accepted status `405` (POST-only endpoint) | Vercel helper deleted, paused, or unreachable |
| 5 | **Dokploy Admin Panel** | HTTPS `GET` `https://panel.wotalerts.com`, expect `200` | Dokploy panel down |
| 6 | **External VPS Watchdog** | Optional free external ping (e.g., Healthchecks.io or UptimeRobot) pointed at `https://wotalerts.com` | Alerts you even if the entire Hetzner VPS powers off |

> **Tip:** Enable **Dokploy Notifications** (`Settings -> Notifications`) for email or Discord alerts on failed deployments and failed daily R2 backups.
