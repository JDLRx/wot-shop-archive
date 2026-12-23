import type { Metadata } from "next";
import Link from "next/link";

export const dynamic = "force-static";

const title = "Terms of Service";
const description =
  "Terms of Service, Wargaming.net trademark disclaimer, acceptable use rules, and liability limitations for WoTAlerts.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/terms" },
  openGraph: { type: "website", title, description, url: "/terms" },
  twitter: { card: "summary_large_image", title, description },
};

const LAST_UPDATED = "December 23, 2026";

export default function TermsOfServicePage() {
  const contactEmail =
    process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim() ||
    process.env.EMAIL_REPLY_TO?.trim() ||
    null;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="space-y-2">
        <Link
          href="/"
          prefetch={false}
          className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          Back to sales catalog
        </Link>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          Terms of Service
        </h1>
        <p className="text-sm text-muted-foreground">
          Last updated: {LAST_UPDATED}. Please read these Terms of Service
          carefully before using WoTAlerts.
        </p>
      </header>

      <div className="space-y-6 text-sm leading-relaxed text-muted-foreground">
        <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-foreground">
            1. Acceptance of Terms
          </h2>
          <p>
            By accessing or using WoTAlerts (
            <span className="text-foreground">wotalerts.com</span>), including
            browsing the tank catalog or subscribing to email alerts, you agree
            to be bound by these Terms of Service and our{" "}
            <Link
              href="/privacy"
              prefetch={false}
              className="font-medium text-foreground underline underline-offset-4"
            >
              Privacy Policy
            </Link>
            . If you do not agree with these terms, please do not use the
            service.
          </p>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-foreground">
            2. Description of the Service
          </h2>
          <p>
            WoTAlerts is a free, community-run web tool that archives historical
            World of Tanks EU vehicle sale information and sends optional,
            double opt-in email notifications when selected vehicles are
            detected in official World of Tanks EU announcements.
          </p>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-foreground">
            3. Unofficial Fan Project &amp; Intellectual Property
          </h2>
          <p>
            WoTAlerts is an independent, unofficial fan project and is{" "}
            <strong className="text-foreground">
              not affiliated with, endorsed by, sponsored by, or approved by
              Wargaming.net
            </strong>
            .
          </p>
          <p>
            <em>World of Tanks</em>, Wargaming.net, vehicle names, vehicle
            icons, and all related trademarks, logos, and copyrights are the
            property of Wargaming Group Limited and its respective rights
            holders. Vehicle metadata is retrieved from the public
            Wargaming.net EU Encyclopedia API, and offer information is
            monitored from publicly accessible World of Tanks EU news
            announcements. WoTAlerts never modifies or interacts with the game
            client and never asks for Wargaming account credentials.
          </p>
          <p>
            Original site design, code, and branding created for WoTAlerts
            remain the property of the project operator.
          </p>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-foreground">
            4. Accuracy, Availability &amp; &ldquo;As-Is&rdquo; Disclaimer
          </h2>
          <p>
            WoTAlerts is provided strictly on an{" "}
            <strong className="text-foreground">
              &ldquo;AS IS&rdquo; and &ldquo;AS AVAILABLE&rdquo;
            </strong>{" "}
            basis, without warranties of any kind, whether express, implied, or
            statutory, including implied warranties of accuracy, reliability,
            availability, merchantability, or fitness for a particular purpose.
          </p>
          <p>
            Sale detection, price parsing, date extraction, and email delivery
            rely on automated checks, third-party feeds, AI-assisted parsing,
            and external email infrastructure. Accordingly:
          </p>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>
              Displayed prices, currencies, bundle structures, sale channels,
              and start/end dates may occasionally be incomplete, delayed, or
              inaccurate.
            </li>
            <li>
              Email notifications are sent on a best-effort basis and may be
              delayed, filtered as spam by your mail provider, or missed
              entirely.
            </li>
            <li>
              Always verify final pricing, bundle contents, region eligibility,
              and availability directly in the official Wargaming.net EU Premium
              Shop or in-game store before making any purchase.
            </li>
          </ul>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-foreground">
            5. Acceptable Use
          </h2>
          <p>When using WoTAlerts, you agree that you will not:</p>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>
              Subscribe email addresses that you do not own or have explicit
              permission to use.
            </li>
            <li>
              Attempt to bypass rate limits, double opt-in verification,
              authentication tokens, or any other security controls.
            </li>
            <li>
              Run automated scraping, excessive API polling, denial-of-service
              attacks, or any activity that degrades service availability for
              others.
            </li>
            <li>
              Use the service for any unlawful, fraudulent, or abusive purpose.
            </li>
          </ul>
          <p>
            We reserve the right to rate-limit, suspend, block, or delete any
            subscription or traffic that violates these rules without prior
            notice.
          </p>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-foreground">
            6. Third-Party Links &amp; Purchases
          </h2>
          <p>
            WoTAlerts links to official World of Tanks EU news articles and
            external pages for your convenience. We do not control third-party
            websites and are not responsible for their content, availability,
            privacy practices, or any purchases you make on Wargaming.net or
            elsewhere.
          </p>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-foreground">
            7. Limitation of Liability
          </h2>
          <p>
            To the maximum extent permitted by applicable law, WoTAlerts and its
            operator shall not be liable for any direct, indirect, incidental,
            special, consequential, or punitive damages, including without
            limitation missed limited-time shop offers, lost discounts, data
            loss, or purchasing decisions made in reliance on information or
            alerts provided by the service.
          </p>
          <p>
            Nothing in these Terms excludes or limits liability that cannot
            lawfully be excluded or limited under applicable mandatory law
            (such as liability for intentional misconduct, gross negligence, or
            mandatory statutory consumer rights in your jurisdiction).
          </p>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-foreground">
            8. Service Modifications &amp; Discontinuation
          </h2>
          <p>
            Because WoTAlerts is offered free of charge as an independent
            project, we may modify, suspend, or discontinue any part of the
            website or alert service at any time without notice or liability.
          </p>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-foreground">
            9. Severability, Governing Law &amp; Changes
          </h2>
          <p>
            If any provision of these Terms is found to be invalid or
            unenforceable, the remaining provisions will continue in full force
            and effect. These Terms are governed by applicable European Union
            and local laws, without prejudice to mandatory consumer protection
            provisions applicable in your country of residence.
          </p>
          <p>
            We may update these Terms from time to time. Updated Terms take
            effect when posted on this page with a revised &ldquo;Last
            updated&rdquo; date, and your continued use of WoTAlerts constitutes
            acceptance of the updated Terms.
            {contactEmail ? (
              <>
                {" "}
                Questions regarding these Terms may be directed to{" "}
                <a
                  href={`mailto:${contactEmail}`}
                  className="font-medium text-foreground underline underline-offset-4"
                >
                  {contactEmail}
                </a>
                .
              </>
            ) : null}
          </p>
        </section>
      </div>

      <footer className="rounded-xl border bg-card/60 p-4 text-sm text-muted-foreground flex flex-wrap items-center justify-between gap-3">
        <span>Related pages</span>
        <div className="flex flex-wrap gap-4">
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
        </div>
      </footer>
    </div>
  );
}
