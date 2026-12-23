import type { Metadata } from "next";
import Link from "next/link";
import { getSiteBaseUrl } from "@/lib/normalize";

export const dynamic = "force-static";

const title = "Frequently Asked Questions (FAQ)";
const description =
  "Answers to common questions about WoTAlerts: how World of Tanks EU sale tracking works, data storage, privacy, abuse protection, regions, and unsubscribing.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/faq" },
  openGraph: { type: "website", title, description, url: "/faq" },
  twitter: { card: "summary_large_image", title, description },
};

interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

interface FaqSection {
  id: string;
  title: string;
  items: FaqItem[];
}

const FAQ_SECTIONS: FaqSection[] = [
  {
    id: "how-it-works",
    title: "Alerts & How It Works",
    items: [
      {
        id: "data-sources",
        question: "How does WoTAlerts track tank sales?",
        answer:
          "The vehicle catalog is synced from the official public Wargaming.net EU Encyclopedia API. Every two hours, an automated job checks the official worldoftanks.eu News RSS feed and public offer articles to detect when a tracked tank returns to the Premium Shop, in-game store, Bond Store, Battle Pass, or Loot Boxes. WoTAlerts never interacts with the game client and never asks for your Wargaming login.",
      },
      {
        id: "regions",
        question: "Which World of Tanks regions are supported?",
        answer:
          "WoTAlerts is built specifically for the EU server (worldoftanks.eu). Offers exclusive to NA or ASIA are filtered out. Players on NA may still find the sale history and alerts useful because many Premium Shop offers overlap across regions, though NA-only specials are not guaranteed.",
      },
      {
        id: "last-sold-prices",
        question: "What do the Last Sold dates and prices represent?",
        answer:
          "For ended offers, the Last Sold date reflects when the sale ended. When an announcement lists multiple bundles for the same tank, WoTAlerts extracts the cheapest standalone vehicle offer where available, or notes the relevant currency (EUR, Gold, or Bonds) and channel.",
      },
      {
        id: "unsubscribing",
        question: "How do I manage my alerts or unsubscribe?",
        answer:
          "Every email includes a one-click unsubscribe link at the bottom (as well as native mail-client one-click unsubscribe support). You can also click Manage Alerts in the top navigation bar to remove individual tanks or delete all of your alerts at once — immediately on a verified browser, or via a secure 24-hour link sent to your inbox. Unsubscribing deletes your subscription rows from the database immediately.",
      },
    ],
  },
  {
    id: "privacy-security",
    title: "Privacy, Data & Security",
    items: [
      {
        id: "data-storage",
        question: "What personal data do you store and where is it hosted?",
        answer:
          "Only your email address and the tank IDs you are watching (plus minimal delivery records so we never send duplicate emails for the same sale). There are no user accounts, no passwords, no payment details, and no Wargaming logins. The PostgreSQL database is hosted on Neon in the EU (Frankfurt), and the web application is hosted on Vercel.",
      },
      {
        id: "cookies-tracking",
        question: "Do you use tracking cookies or sell user data?",
        answer:
          "No. Your email address is used strictly for the tank sale alerts you opt into and is never sold or shared with advertisers. After you confirm your email once, your browser receives a signed HttpOnly session cookie so adding more tanks is one click, along with a lightweight cookie that remembers which tanks to highlight in the catalog. Site analytics are powered by cookieless Vercel Analytics.",
      },
      {
        id: "abuse-protection",
        question: "How do you prevent spam and unauthorized sign-ups?",
        answer:
          "Every subscription requires double opt-in: no alert activates until you click the confirmation link in your inbox. We enforce IP and email rate limits (including Gmail +alias and dot normalization), a 10-minute cooldown on confirmation resends, and automated link-scanner protection so corporate mail gateways cannot accidentally trigger confirm or unsubscribe links. Rate-limit IPs are hashed, and application logs redact email addresses and tokens.",
      },
      {
        id: "email-deliverability",
        question: "How are alert emails sent?",
        answer:
          "Transactional emails are sent from the wotalerts.com domain through Resend with SPF, DKIM, and DMARC authentication properly configured for reliable inbox delivery.",
      },
      {
        id: "gdpr",
        question: "Is WoTAlerts GDPR-friendly?",
        answer:
          "Yes. WoTAlerts follows data minimization by design: minimal data (email address and watched tank IDs only), EU-hosted database storage (Frankfurt), explicit double opt-in consent, no ad trackers, automatic cleanup of unverified requests, and immediate database deletion when you unsubscribe. Full details are available in our Privacy Policy.",
      },
    ],
  },
  {
    id: "project-legal",
    title: "Project & Compliance",
    items: [
      {
        id: "wargaming-tos",
        question: "Is WoTAlerts affiliated with Wargaming.net or against their Terms of Service?",
        answer:
          "WoTAlerts is an independent, unofficial fan project and is not affiliated with or endorsed by Wargaming.net. It uses Wargaming's public EU Encyclopedia API for vehicle metadata and reads public worldoftanks.eu news announcements every two hours. It never touches the game client, never automates gameplay, and never requests Wargaming account credentials.",
      },
      {
        id: "cost-scaling",
        question: "Is WoTAlerts free to use?",
        answer:
          "Yes, WoTAlerts is completely free. Pages and catalog data are heavily cached at the edge so the site stays fast and sustainable as an independent community project.",
      },
      {
        id: "source-code",
        question: "Is the project open source?",
        answer:
          "The codebase is currently maintained privately as an independent project, though that may be reconsidered in the future.",
      },
    ],
  },
];

export default function FaqPage() {
  const siteBaseUrl = getSiteBaseUrl();
  const allItems = FAQ_SECTIONS.flatMap((section) => section.items);

  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    url: `${siteBaseUrl}/faq`,
    mainEntity: allItems.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer,
      },
    })),
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(faqJsonLd).replace(/</g, "\\u003c"),
        }}
      />

      <header className="space-y-2">
        <Link
          href="/"
          prefetch={false}
          className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          Back to sales catalog
        </Link>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          Frequently Asked Questions
        </h1>
        <p className="text-sm text-muted-foreground">
          How WoTAlerts monitors World of Tanks EU sales, protects your inbox,
          and handles your data.
        </p>
      </header>

      <nav aria-label="FAQ sections" className="flex flex-wrap gap-2">
        {FAQ_SECTIONS.map((section) => (
          <a
            key={section.id}
            href={`#${section.id}`}
            className="rounded-md border bg-card px-3 py-1.5 text-sm font-medium hover:bg-accent"
          >
            {section.title}
          </a>
        ))}
      </nav>

      <div className="space-y-6">
        {FAQ_SECTIONS.map((section) => (
          <section
            key={section.id}
            id={section.id}
            aria-labelledby={`heading-${section.id}`}
            className="scroll-mt-24 rounded-xl border bg-card p-4 sm:p-6 space-y-4"
          >
            <h2
              id={`heading-${section.id}`}
              className="text-lg font-semibold tracking-tight border-b pb-2"
            >
              {section.title}
            </h2>
            <dl className="divide-y">
              {section.items.map((item) => (
                <div
                  key={item.id}
                  id={item.id}
                  className="scroll-mt-24 py-4 first:pt-1 last:pb-0 space-y-1.5"
                >
                  <dt className="text-sm font-semibold text-foreground sm:text-base">
                    {item.question}
                  </dt>
                  <dd className="text-sm leading-relaxed text-muted-foreground">
                    {item.answer}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>

      <footer className="rounded-xl border bg-card/60 p-4 text-sm text-muted-foreground flex flex-wrap items-center justify-between gap-3">
        <span>Looking for legal or data-protection details?</span>
        <div className="flex flex-wrap gap-4">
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
        </div>
      </footer>
    </div>
  );
}
