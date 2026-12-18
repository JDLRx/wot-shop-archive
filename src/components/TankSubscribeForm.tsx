"use client";

import { useEffect, useState } from "react";
import { Bell, Check, CheckCircle2, Loader2, MailCheck } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  parseSubscribedCookie,
  SUBSCRIBED_COOKIE_NAME,
} from "@/lib/cookies";
import { TIER_ROMAN } from "@/lib/normalize";

interface TankSubscribeFormProps {
  tankId: number;
  tankName: string;
  tankTier: number;
}

function readSubscribedFromBrowser(): number[] {
  if (typeof document === "undefined") return [];
  const prefix = `${SUBSCRIBED_COOKIE_NAME}=`;
  const part = document.cookie
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(prefix));
  if (!part) return [];
  return parseSubscribedCookie(decodeURIComponent(part.slice(prefix.length)));
}

const LAST_EMAIL_STORAGE_KEY = "wotalerts_last_email";

function readStoredEmail(): string {
  try {
    return window.localStorage.getItem(LAST_EMAIL_STORAGE_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

function saveStoredEmail(value: string) {
  try {
    if (value) window.localStorage.setItem(LAST_EMAIL_STORAGE_KEY, value);
    else window.localStorage.removeItem(LAST_EMAIL_STORAGE_KEY);
  } catch {
    // Ignore storage access errors in private/restricted browsers
  }
}

export function TankSubscribeForm({
  tankId,
  tankName,
  tankTier,
}: TankSubscribeFormProps) {
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [email, setEmail] = useState("");
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const ids = readSubscribedFromBrowser();
    if (ids.includes(tankId)) {
      setIsSubscribed(true);
    }
    const saved = readStoredEmail();
    if (saved) {
      setEmail(saved);
    }
  }, [tankId]);

  const tierLabel = TIER_ROMAN[tankTier] ?? String(tankTier);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedEmail = email.trim();
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmedEmail, tankId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not create alert subscription.");
      } else {
        saveStoredEmail(trimmedEmail);
        setSubmittedEmail(trimmedEmail);
        setEmail(trimmedEmail);
      }
    } catch {
      setErrorMsg("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2.5">
          <span
            className={
              submittedEmail
                ? "flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-500 animate-pop-in"
                : "flex h-9 w-9 items-center justify-center rounded-lg border bg-secondary text-foreground"
            }
          >
            {submittedEmail ? (
              <MailCheck className="h-4 w-4" />
            ) : isSubscribed ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : (
              <Bell className="h-4 w-4" />
            )}
          </span>
          <div>
            <CardTitle className="text-base">
              {submittedEmail
                ? "Check your inbox!"
                : isSubscribed
                  ? `Alert Active for ${tankName}`
                  : `Get Restock Alerts for ${tankName}`}
            </CardTitle>
            <CardDescription className="mt-0.5">
              {submittedEmail ? (
                <>
                  We sent a confirmation link to{" "}
                  <strong className="font-semibold text-foreground">
                    {submittedEmail}
                  </strong>{" "}
                  for Tier {tierLabel} {tankName}.
                </>
              ) : isSubscribed ? (
                `Already subscribed in this browser for Tier ${tierLabel} ${tankName}. You can add another email below.`
              ) : (
                `Get an email when Tier ${tierLabel} ${tankName} goes on sale on WoT EU. Double opt-in and one-click unsubscribe.`
              )}
            </CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent>
        {submittedEmail ? (
          <div className="space-y-3 animate-pop-in">
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs leading-relaxed text-emerald-700 dark:text-emerald-300">
              Click the link in your email to activate your alert. If you
              already confirmed this tank earlier, you&apos;re all set — check
              your spam folder if nothing arrives within a minute.
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                disabled
                className="bg-emerald-600 text-white opacity-100 dark:bg-emerald-600"
              >
                <Check className="h-4 w-4" strokeWidth={2.5} />
                Confirmation Email Sent
              </Button>
              <button
                type="button"
                onClick={() => setSubmittedEmail(null)}
                className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground cursor-pointer"
              >
                Use a different email
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="tank-page-email">Email address</Label>
                <Input
                  id="tank-page-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                />
              </div>
              <Button
                type="submit"
                disabled={submitting}
                className="sm:w-auto w-full"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Sending...
                  </>
                ) : (
                  <>
                    <Bell className="h-4 w-4" />
                    Notify Me
                  </>
                )}
              </Button>
            </div>

            {errorMsg && (
              <Alert variant="destructive">
                <AlertDescription>{errorMsg}</AlertDescription>
              </Alert>
            )}
            <p className="text-[11px] text-muted-foreground">
              Your email is only used for tank restock alerts — never shared or
              sold, one-click unsubscribe anytime.
            </p>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
