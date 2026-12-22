# WoTAlerts — World of Tanks EU Tank Sales & Alerts

Tracks when World of Tanks (EU) premium and special tanks were last sold, with double opt-in email notifications when a tank comes back on sale.

## Tech Stack
- **Frontend & API:** Next.js (App Router, TypeScript, Tailwind CSS, **shadcn/ui** classic monochrome theme with light/dark toggle) on **Vercel Free Tier** (`*.vercel.app`)
- **Database:** **Neon** Serverless PostgreSQL + **Drizzle ORM** (auto-sleeps and wakes seamlessly — no manual resume needed)
- **Master Tank Catalog:** Official Wargaming EU Encyclopedia API (`api.worldoftanks.eu/wot/encyclopedia/vehicles/`) synced weekly via GitHub Actions
- **Offer Detection (Option 2 — Code + AI Confirmation):** GitHub Action polls `https://worldoftanks.eu/en/rss/news/` every 2 hours, parses Wargaming's structured HTML (`content-tank_name__gold`, `data-timestamp`), confirms actual tank sales with **Gemini** (filtering out 2D/3D styles, boosters, rentals, and comparison mentions) with a deterministic fallback, and emails subscribers automatically
- **Email Alerts:** Dedicated **Gmail + App Password** via Nodemailer (works without buying a custom domain; isolated in `src/lib/email.ts` for easy Resend/Brevo swap later)

---

## Quick Setup Guide

### 1. Create Free Accounts & Keys
1. **Wargaming Developer Room** (https://developers.wargaming.net/):
   - Create an app with **Application type: Mobile** (no IP whitelist required) → copy `WG_APPLICATION_ID`.
2. **Neon PostgreSQL** (https://neon.tech/ or directly from Vercel → Storage → Neon):
   - Copy `DATABASE_URL`.
3. **Google AI Studio (Gemini)** (https://aistudio.google.com/apikey):
   - Create a free API key → copy `GEMINI_API_KEY`.
4. **Dedicated Gmail Account**:
   - Turn on **2-Step Verification** in Google Account → Security.
   - Generate an **App Password** (16 characters) → set `SMTP_USER` and `SMTP_PASS`.

### 2. Local Development
```bash
cp .env.example .env.local
# Fill in DATABASE_URL, WG_APPLICATION_ID, GEMINI_API_KEY, SMTP_USER, SMTP_PASS, ADMIN_SECRET

npm install
npm run db:push       # Push Drizzle schema to Neon
npm run sync:tanks    # Populate master tank catalog from Wargaming API
npm run check:offers  # Scan current WoT EU RSS articles for tank sales
npm run dev           # Start http://localhost:3000
```

You can also test scripts safely without writing to the database:
```bash
npm run sync:tanks -- --dry-run
npm run check:offers -- --dry-run
```

### 3. Deploy to Vercel (Free)
1. Push this repo to GitHub and import it in [Vercel](https://vercel.com/).
2. Add the environment variables from `.env.example` in Vercel → **Project Settings → Environment Variables** (set `NEXT_PUBLIC_APP_URL` to your `https://<your-app>.vercel.app` URL).
3. Deploy!

### 4. Enable Automated GitHub Actions
In your GitHub repo → **Settings → Secrets and variables → Actions**, add:
- `DATABASE_URL`
- `WG_APPLICATION_ID`
- `GEMINI_API_KEY`
- `NEXT_PUBLIC_APP_URL`
- `SMTP_USER`
- `SMTP_PASS`
- `EMAIL_FROM` *(optional)*
- `SMTP_HOST` *(optional, defaults to `smtp.gmail.com`)*
- `SMTP_PORT` *(optional, defaults to `465`)*

Once added:
- **Sync Master Tank List** runs automatically every Monday at 04:00 UTC.
- **Check WoT EU Tank Offers** runs automatically every 2 hours (and can be triggered manually anytime from the **Actions** tab).

### Tank images (optional Vercel Blob storage)

Create a **private** Vercel Blob store for WoTAlerts and set its server-side `BLOB_READ_WRITE_TOKEN` in both the Vercel project environment and GitHub Actions secrets. Use a separate store and token for preview/development when testing against Blob. Keep the token out of public environment variables.

To populate the image store independently of the database, run `npm run sync:tank-images` with the Wargaming application ID and Blob token configured. The `sync:tanks` script's `--dry-run` mode fetches only the catalog and skips both database and Blob writes.

The weekly catalog job checks every tank image URL, including tech-tree tanks, verifies stored files, and limits new file writes to 100 per run. It still registers identical files and defers additional new images to later runs. The two-hour workflow checks active and upcoming offers for missing images, up to two downloads per run, with a rotating queue and a 45-second time budget. Both scheduled jobs use a rolling 30-day target of 1,300 new PNG files to leave room for Blob's other advanced operations. The weekly inventory counts old versions as well; the offer workflow estimates recent files from the registry without listing the store on every run. Manual image-only backfills are exempt from these scheduling limits. PNGs are kept in `tank-images/files/` by SHA-256, with a private `tank-images/registry.json` mapping tank IDs to their latest source URL, file checksum, size and synchronization timestamp. Unchanged images are reused, and previous image versions remain stored. Email links use `/api/tank-images/<tank-id>.png` on the configured WoTAlerts domain. Website images use signed content-hash URLs under `/api/tank-images/`, allowing browsers and the CDN to cache immutable PNGs for up to a year. The signature rejects fabricated image URLs before making a Blob request. Warm server processes share registry reads for five minutes and image requests read the PNG directly from Blob. Social previews also read stored PNGs directly. No Next.js Runtime Cache is used for images. Rotating the Blob token changes the website image signatures, so regenerate cached pages after rotation; tank-ID email links are unaffected.
