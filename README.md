# WoTAlerts — World of Tanks EU Tank Sales & Alerts

A **100% automated, €0/year** web app that tracks when World of Tanks (EU) premium and special tanks were last sold, with free double opt-in email notifications when a tank returns.

## Tech Stack (€0/year)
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

### 4. Enable 100% Automated GitHub Actions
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
