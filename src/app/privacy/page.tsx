import type { Metadata } from "next";
import Link from "next/link";

export const dynamic = "force-static";

const title = "Privacy Policy";
const description =
  "How WoTAlerts collects, stores, protects, and deletes personal data in accordance with GDPR.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/privacy" },
  openGraph: { type: "website", title, description, url: "/privacy" },
  twitter: { card: "summary_large_image", title, description },
};

const LAST_UPDATED = "December 23, 2026";

export default function PrivacyPolicyPage() {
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
          Privacy Policy
        </h1>
        <p className="text-sm text-muted-foreground">
          Last updated: {LAST_UPDATED}. WoTAlerts is built on data minimization:
          we collect only what is strictly needed to send the tank sale alerts
          you request.
        </p>
      </header>

      <div className="space-y-6 text-sm leading-relaxed text-muted-foreground">
        <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-foreground">
            1. Who We Are
          </h2>
          <p>
            WoTAlerts (<span className="text-foreground">wotalerts.com</span>)
            is an independent, non-commercial fan project that tracks World of
            Tanks EU vehicle sales and sends opt-in email notifications when
            selected tanks return to the shop. WoTAlerts is not affiliated with
            Wargaming.net.
          </p>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-3">
          <h2 className="text-lg font-semibold text-foreground">
            2. Personal Data We Collect &amp; Legal Basis (GDPR)
          </h2>
          <p>
            You can browse the entire tank catalog and sale history without
            providing any personal data. We process personal data only when you
            voluntarily subscribe to email alerts:
          </p>
          <ul className="list-disc pl-5 space-y-2">
            <li>
              <strong className="text-foreground">
                Email address &amp; watched tank IDs:
              </strong>{" "}
              Stored so we can notify you when your chosen vehicles go on sale
              and let you manage your alerts.{" "}
              <span className="text-foreground">Legal basis:</span> Your
              explicit consent via double opt-in (Art. 6(1)(a) GDPR).
            </li>
            <li>
              <strong className="text-foreground">
                Notification delivery records:
              </strong>{" "}
              Links a subscription ID to a sale ID and timestamp solely to
              prevent duplicate emails for the same offer. These records are
              automatically cascade-deleted when a subscription is removed.{" "}
              <span className="text-foreground">Legal basis:</span> Legitimate
              interest in reliable alert delivery (Art. 6(1)(f) GDPR).
            </li>
            <li>
              <strong className="text-foreground">
                Abuse-prevention rate limits:
              </strong>{" "}
              Temporary hashed/scoped IP and normalized-email request counters
              used to prevent spam, confirmation flooding, and API abuse.
              Records expire automatically and are purged after 24 hours.{" "}
              <span className="text-foreground">Legal basis:</span> Legitimate
              interest in securing the service and protecting users from spam
              (Art. 6(1)(f) GDPR).
            </li>
            <li>
              <strong className="text-foreground">
                Cookieless aggregate analytics:
              </strong>{" "}
              We use Vercel Analytics to measure aggregate page traffic without
              cookies, cross-site tracking, or personal user profiles.
            </li>
          </ul>
          <p>
            <strong className="text-foreground">What we never collect:</strong>{" "}
            We do not create user accounts, and we never ask for passwords,
            Wargaming.net credentials, payment information, or personal
            profiles.
          </p>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-3">
          <h2 className="text-lg font-semibold text-foreground">
            3. Cookies &amp; Browser Storage
          </h2>
          <p>
            WoTAlerts does not use advertising, marketing, or cross-site
            tracking cookies. We use only strictly necessary functional storage
            to operate features you explicitly request:
          </p>
          <ul className="list-disc pl-5 space-y-2">
            <li>
              <code className="rounded bg-muted px-1.5 py-0.5 text-xs text-foreground">
                wot_alert_session
              </code>{" "}
              — An HMAC-signed, <code className="text-xs">HttpOnly</code>,{" "}
              <code className="text-xs">SameSite=Lax</code>,{" "}
              <code className="text-xs">Secure</code> cookie (valid up to 1
              year) set only after you confirm your email via double opt-in or
              open a Manage Alerts link. It lets you add or remove alerts in one
              click without re-entering your email.
            </li>
            <li>
              <code className="rounded bg-muted px-1.5 py-0.5 text-xs text-foreground">
                wot_subscribed_tanks
              </code>{" "}
              — Stores the numeric IDs of tanks you are currently watching so
              the interface can display &ldquo;Watching&rdquo; badges accurately
              (valid up to 1 year; cleared on sign-out).
            </li>
            <li>
              <strong className="text-foreground">Theme preference:</strong>{" "}
              Stored locally in your browser (<code className="text-xs">localStorage</code>) to remember your light or dark mode choice.
            </li>
          </ul>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-3">
          <h2 className="text-lg font-semibold text-foreground">
            4. Data Hosting &amp; Third-Party Processors
          </h2>
          <p>
            We never sell, rent, or trade your email address. To operate the
            service, data is processed by the following infrastructure
            providers:
          </p>
          <ul className="list-disc pl-5 space-y-2">
            <li>
              <strong className="text-foreground">Neon (PostgreSQL):</strong>{" "}
              Database hosted in the{" "}
              <span className="text-foreground">EU (Frankfurt)</span> region,
              storing subscriptions, delivery logs, and temporary rate-limit
              counters.
            </li>
            <li>
              <strong className="text-foreground">Vercel:</strong> Application
              hosting, Edge CDN, static/tank image delivery (Vercel Blob), and
              cookieless Vercel Analytics.
            </li>
            <li>
              <strong className="text-foreground">Resend:</strong> Transactional
              email delivery for double opt-in confirmations, Manage Alerts
              magic links, and tank sale notifications (authenticated via SPF,
              DKIM, and DMARC).
            </li>
          </ul>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-foreground">
            5. Retention &amp; Instant Deletion
          </h2>
          <ul className="list-disc pl-5 space-y-2">
            <li>
              <strong className="text-foreground">Verified alerts:</strong>{" "}
              Retained only until you remove them. Clicking any one-click
              unsubscribe link in an email or using{" "}
              <span className="text-foreground">
                Manage Alerts &rarr; Remove all
              </span>{" "}
              permanently deletes your rows from the database immediately (along
              with linked delivery logs).
            </li>
            <li>
              <strong className="text-foreground">
                Unverified pending requests:
              </strong>{" "}
              Automatically deleted during scheduled cleanup if never confirmed.
            </li>
            <li>
              <strong className="text-foreground">Rate-limit counters:</strong>{" "}
              Automatically purged after 24 hours.
            </li>
          </ul>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-foreground">
            6. Security Measures
          </h2>
          <p>
            We protect user data using HTTPS/HSTS encryption in transit,
            mandatory double opt-in verification, HMAC-signed{" "}
            <code className="text-xs">HttpOnly</code> session cookies, 24-hour
            expiring magic links, automated email link-scanner protection,
            hashed rate-limit keys, and redaction of email addresses and tokens
            in server logs.
          </p>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-foreground">
            7. Your Rights Under GDPR
          </h2>
          <p>
            If you are located in the European Economic Area (EEA), the UK, or a
            jurisdiction with similar data-protection laws, you have the right
            to:
          </p>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>
              <strong className="text-foreground">Access</strong> the alerts
              associated with your email (available anytime via{" "}
              <span className="text-foreground">Manage Alerts</span>).
            </li>
            <li>
              <strong className="text-foreground">
                Withdraw consent &amp; erase your data
              </strong>{" "}
              immediately via any email unsubscribe link or{" "}
              <span className="text-foreground">Manage Alerts</span>.
            </li>
            <li>
              Request{" "}
              <strong className="text-foreground">
                rectification, restriction, or portability
              </strong>{" "}
              of your personal data, or object to processing based on legitimate
              interest.
            </li>
            <li>
              Lodge a complaint with your local data protection supervisory
              authority.
            </li>
          </ul>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-foreground">
            8. Contact &amp; Policy Updates
          </h2>
          <p>
            {contactEmail ? (
              <>
                For privacy or GDPR inquiries, please contact{" "}
                <a
                  href={`mailto:${contactEmail}`}
                  className="font-medium text-foreground underline underline-offset-4"
                >
                  {contactEmail}
                </a>
                .
              </>
            ) : (
              <>
                For privacy or GDPR inquiries, you may reply directly to any
                WoTAlerts email notification.
              </>
            )}{" "}
            We may update this Privacy Policy from time to time to reflect
            changes in the service; the &ldquo;Last updated&rdquo; date at the
            top of this page will always show the latest revision.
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
