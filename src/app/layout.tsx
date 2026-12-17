import type { Metadata } from "next";
import Link from "next/link";
import { Crosshair } from "lucide-react";
import { Analytics } from "@vercel/analytics/next";
import { ThemeProvider } from "@/components/ThemeProvider";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Button } from "@/components/ui/button";
import { getSiteBaseUrl } from "@/lib/normalize";
import "./globals.css";

const siteBaseUrl = getSiteBaseUrl();

export const metadata: Metadata = {
  metadataBase: new URL(siteBaseUrl),
  title: {
    default: "WoT EU Tank Sales Tracker — Last Sold Dates & Alerts",
    template: "%s | WoT EU Tank Tracker",
  },
  description:
    "Track when World of Tanks (EU) premium and special tanks were last sold, check their gold or EUR price history, and subscribe for free restock email alerts.",
  keywords: [
    "World of Tanks EU",
    "WoT EU premium shop",
    "WoT tank last sold",
    "World of Tanks premium tank sale history",
    "WoT restock alert",
  ],
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    siteName: "WoT EU Tank Tracker",
    title: "WoT EU Tank Sales Tracker — Last Sold Dates & Alerts",
    description:
      "Track when World of Tanks (EU) premium tanks were last sold, check price history, and get free email alerts when a tank returns.",
    url: "/",
  },
  twitter: {
    card: "summary",
    title: "WoT EU Tank Sales Tracker — Last Sold Dates & Alerts",
    description:
      "Track when World of Tanks (EU) premium tanks were last sold and get free email alerts when a tank returns.",
  },
  verification: process.env.GOOGLE_SITE_VERIFICATION
    ? { google: process.env.GOOGLE_SITE_VERIFICATION }
    : undefined,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen flex flex-col antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur">
            <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
              <Link href="/" className="flex items-center gap-2.5 group">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg border bg-secondary text-foreground transition group-hover:bg-accent">
                  <Crosshair className="h-4 w-4" />
                </span>
                <div>
                  <span className="block text-sm font-semibold tracking-tight text-foreground sm:text-base">
                    WoT EU Tank Tracker
                  </span>
                  <span className="block text-[11px] text-muted-foreground">
                    Premium Tank Sales &amp; Email Alerts
                  </span>
                </div>
              </Link>

              <nav className="flex items-center gap-2">
                <Button variant="ghost" size="sm" asChild>
                  <Link href="/">Catalog</Link>
                </Button>
                <ThemeToggle />
              </nav>
            </div>
          </header>

          <main className="flex-1 mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
            {children}
          </main>

          <footer className="border-t py-6 text-center text-xs text-muted-foreground">
            <div className="mx-auto max-w-7xl px-4">
              Unofficial fan project. Tank catalog synced from the official
              Wargaming.net EU Encyclopedia API; offers monitored automatically
              from World of Tanks EU news announcements.
            </div>
          </footer>
        </ThemeProvider>
        <Analytics />
      </body>
    </html>
  );
}
