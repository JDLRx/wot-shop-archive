import type { Metadata } from "next";
import Link from "next/link";
import { Analytics } from "@vercel/analytics/next";
import { BackToTop } from "@/components/BackToTop";
import { BrandLogo } from "@/components/BrandLogo";
import { ManageAlertsButton } from "@/components/ManageAlertsButton";
import { ThemeProvider } from "@/components/ThemeProvider";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Button } from "@/components/ui/button";
import { getSiteBaseUrl } from "@/lib/normalize";
import "./globals.css";

const siteBaseUrl = getSiteBaseUrl();

export const metadata: Metadata = {
  metadataBase: new URL(siteBaseUrl),
  applicationName: "WoTAlerts",
  title: {
    default: "WoTAlerts | World of Tanks EU Tank Sales & Alerts",
    template: "%s | WoTAlerts",
  },
  description:
    "World of Tanks EU premium tank sale history, prices, and email notifications when a tank comes back to the shop.",
  keywords: [
    "WoTAlerts",
    "World of Tanks EU",
    "WoT EU premium shop",
    "WoT tank last sold",
    "World of Tanks premium tank sale history",
    "WoT restock alert",
  ],
  alternates: {
    canonical: "/",
  },
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48", type: "image/x-icon" },
      { url: "/favicon-48x48.png", sizes: "48x48", type: "image/png" },
      { url: "/favicon-96x96.png", sizes: "96x96", type: "image/png" },
      { url: "/icon-192x192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    shortcut: ["/favicon.ico"],
    apple: [
      { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
  openGraph: {
    type: "website",
    siteName: "WoTAlerts",
    title: "WoTAlerts | Tank Sales & Restock Notifications",
    description:
      "Back in the shop? You'll know first. Register your email for any World of Tanks vehicle and get alerted as soon as it goes on sale.",
    url: "/",
    images: [
      {
        url: "/og-image.jpg",
        width: 1200,
        height: 630,
        type: "image/jpeg",
        alt: "WoTAlerts — Back in the shop? You'll know first.",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "WoTAlerts | Tank Sales & Restock Notifications",
    description:
      "Back in the shop? You'll know first. Register your email for any World of Tanks vehicle and get alerted as soon as it goes on sale.",
    images: [
      {
        url: "/og-image.jpg",
        width: 1200,
        height: 630,
        alt: "WoTAlerts — Back in the shop? You'll know first.",
      },
    ],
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
          <header className="sticky top-0 z-30 border-b bg-card/90 backdrop-blur-md shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:bg-background/85 dark:shadow-none">
            <div className="mx-auto flex max-w-7xl items-center justify-between px-3 py-2 sm:px-6 sm:py-3">
              <Link href="/" className="flex items-center gap-1.5 sm:gap-2.5 group">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg border bg-secondary text-foreground transition group-hover:bg-accent p-1">
                  <BrandLogo className="h-6 w-6" />
                </span>
                <div>
                  <span className="block text-sm font-semibold tracking-tight text-foreground sm:text-base">
                    WoTAlerts
                  </span>
                  <span className="hidden sm:block text-[11px] text-muted-foreground">
                    WoT EU Tank Sales &amp; Alerts
                  </span>
                </div>
              </Link>

              <nav className="flex items-center gap-0 sm:gap-2 max-sm:[&>a]:px-2 max-sm:[&>button:first-of-type]:px-2">
                <Button variant="ghost" size="sm" asChild>
                  <Link href="/">Catalog</Link>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="hidden sm:inline-flex"
                  asChild
                >
                  <Link href="/faq" prefetch={false}>
                    FAQ
                  </Link>
                </Button>
                <ManageAlertsButton />
                <ThemeToggle />
              </nav>
            </div>
          </header>

          <main className="flex-1 mx-auto w-full max-w-7xl px-4 py-4 sm:px-6 md:py-8">
            {children}
          </main>

          <footer className="border-t bg-card/55 py-6 text-center text-xs text-muted-foreground dark:bg-transparent">
            <div className="mx-auto max-w-7xl px-4 space-y-2">
              <nav
                aria-label="Footer navigation"
                className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1"
              >
                <Link
                  href="/tanks"
                  prefetch={false}
                  className="font-medium text-foreground underline-offset-4 hover:underline"
                >
                  Tank Directory
                </Link>
                <Link
                  href="/faq"
                  prefetch={false}
                  className="font-medium text-foreground underline-offset-4 hover:underline"
                >
                  FAQ
                </Link>
                <Link
                  href="/privacy"
                  prefetch={false}
                  className="font-medium text-foreground underline-offset-4 hover:underline"
                >
                  Privacy Policy
                </Link>
                <Link
                  href="/terms"
                  prefetch={false}
                  className="font-medium text-foreground underline-offset-4 hover:underline"
                >
                  Terms of Service
                </Link>
              </nav>
              <p>
                Unofficial fan project. Tank catalog synced from the official
                Wargaming.net EU Encyclopedia API; offers monitored
                automatically from World of Tanks EU news announcements.
              </p>
              <p className="text-[11px] text-muted-foreground/80">
                Alert emails are used exclusively for tank sale notifications —
                never shared or sold, with one-click unsubscribe in every email.
              </p>
            </div>
          </footer>
          <BackToTop />
        </ThemeProvider>
        <Analytics />
      </body>
    </html>
  );
}
