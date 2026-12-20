"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Bell,
  Check,
  CheckCircle2,
  Loader2,
  Mail,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import {
  notifyAlertsChanged,
  openManageAlertsModal,
} from "@/components/ManageAlertsButton";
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
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(null);
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [justActivated, setJustActivated] = useState(false);
  const [email, setEmail] = useState("");
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    email: string;
    pendingTankName?: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const syncSession = useCallback(async () => {
    try {
      const res = await fetch("/api/alerts/me", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (data.verified && data.email) {
        setVerifiedEmail(data.email);
        const ids: number[] = Array.isArray(data.subscriptions)
          ? data.subscriptions.map((s: { tankId: number }) => s.tankId)
          : [];
        setIsSubscribed(ids.includes(tankId));
      } else {
        setVerifiedEmail(null);
        setIsSubscribed(readSubscribedFromBrowser().includes(tankId));
      }
    } catch {
      // Fall back to cookie
    }
  }, [tankId]);

  useEffect(() => {
    const ids = readSubscribedFromBrowser();
    if (ids.includes(tankId)) {
      setIsSubscribed(true);
    }
    const saved = readStoredEmail();
    if (saved) {
      setEmail(saved);
    }
    syncSession();

    const onChanged = () => syncSession();
    window.addEventListener("wotalerts:alerts-changed", onChanged);
    return () => {
      window.removeEventListener("wotalerts:alerts-changed", onChanged);
    };
  }, [tankId, syncSession]);

  const tierLabel = TIER_ROMAN[tankTier] ?? String(tankTier);

  async function handleInstantActivate() {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tankId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not activate alert.");
      } else if (data.status === "subscribed_instant") {
        setIsSubscribed(true);
        setJustActivated(true);
        notifyAlertsChanged();
      }
    } catch {
      setErrorMsg("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleInstantRemove() {
    setRemoving(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/alerts/me", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tankId }),
      });
      if (res.ok) {
        setIsSubscribed(false);
        setJustActivated(false);
        notifyAlertsChanged();
      } else {
        const data = await res.json().catch(() => ({}));
        setErrorMsg(data.error || "Could not remove alert.");
      }
    } catch {
      setErrorMsg("Network error. Please try again.");
    } finally {
      setRemoving(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedEmail = email.trim();
    setSubmitting(true);
    setErrorMsg(null);
    setPendingConfirm(null);

    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmedEmail, tankId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not create alert subscription.");
      } else if (data.status === "subscribed_instant") {
        setIsSubscribed(true);
        setJustActivated(true);
        notifyAlertsChanged();
      } else if (data.status === "confirmation_pending") {
        saveStoredEmail(trimmedEmail);
        setPendingConfirm({
          email: trimmedEmail,
          pendingTankName:
            typeof data.pendingTankName === "string"
              ? data.pendingTankName
              : undefined,
        });
        setEmail(trimmedEmail);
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
              pendingConfirm
                ? "flex h-9 w-9 items-center justify-center rounded-lg border-2 border-red-500/40 bg-red-500/15 text-red-500 animate-pop-in"
                : submittedEmail
                  ? "flex h-9 w-9 items-center justify-center rounded-lg border-2 border-amber-500/40 bg-amber-500/15 text-amber-500 animate-pop-in"
                  : isSubscribed && justActivated
                    ? "flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-500 animate-pop-in"
                    : isSubscribed
                      ? "flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                      : "flex h-9 w-9 items-center justify-center rounded-lg border bg-secondary text-foreground"
            }
          >
            {pendingConfirm ? (
              <XCircle className="h-4 w-4" />
            ) : submittedEmail ? (
              <Mail className="h-4 w-4" />
            ) : isSubscribed ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : (
              <Bell className="h-4 w-4" />
            )}
          </span>
          <div>
            <CardTitle className="text-base">
              {pendingConfirm
                ? "Confirm Your Email First"
                : submittedEmail
                  ? "Action Required — Check Your Inbox"
                  : isSubscribed
                    ? `Alert Active for ${tankName}`
                    : `Get Restock Alerts for ${tankName}`}
            </CardTitle>
            <CardDescription className="mt-0.5">
              {pendingConfirm ? (
                <>
                  A confirmation email is already waiting in{" "}
                  <strong className="font-semibold text-foreground">
                    {pendingConfirm.email}
                  </strong>
                  {pendingConfirm.pendingTankName
                    ? ` (for ${pendingConfirm.pendingTankName})`
                    : ""}
                  .
                </>
              ) : submittedEmail ? (
                <>
                  We sent a confirmation link to{" "}
                  <strong className="font-semibold text-foreground">
                    {submittedEmail}
                  </strong>{" "}
                  for Tier {tierLabel} {tankName}.
                </>
              ) : isSubscribed && verifiedEmail ? (
                <>
                  We&apos;ll email{" "}
                  <strong className="font-semibold text-foreground">
                    {verifiedEmail}
                  </strong>{" "}
                  as soon as Tier {tierLabel} {tankName} returns to the EU shop.
                </>
              ) : verifiedEmail ? (
                <>
                  Verified as{" "}
                  <strong className="font-semibold text-foreground">
                    {verifiedEmail}
                  </strong>{" "}
                  — activate your alert in 1 click without confirming again.
                </>
              ) : isSubscribed ? (
                `Already subscribed in this browser for Tier ${tierLabel} ${tankName}. You can add another email below.`
              ) : (
                `Get an email when Tier ${tierLabel} ${tankName} goes on sale on WoT EU. Confirm once to unlock 1-click alerts.`
              )}
            </CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent>
        {verifiedEmail ? (
          <div className="space-y-3">
            {isSubscribed ? (
              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  type="button"
                  disabled
                  className="bg-emerald-600 text-white opacity-100 dark:bg-emerald-600 animate-pop-in"
                >
                  <Check className="h-4 w-4" strokeWidth={2.5} />
                  Alert Active
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={removing}
                  onClick={handleInstantRemove}
                  className="text-destructive hover:text-destructive border-destructive/30 hover:bg-destructive/10"
                >
                  {removing ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Removing...
                    </>
                  ) : (
                    <>
                      <Trash2 className="h-4 w-4" />
                      Remove Alert
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={openManageAlertsModal}
                >
                  Manage All Alerts
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  type="button"
                  disabled={submitting}
                  onClick={handleInstantActivate}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Activating...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      Activate 1-Click Alert
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={openManageAlertsModal}
                >
                  Manage Alerts
                </Button>
              </div>
            )}

            {errorMsg && (
              <Alert variant="destructive">
                <AlertDescription>{errorMsg}</AlertDescription>
              </Alert>
            )}
          </div>
        ) : pendingConfirm ? (
          <div className="space-y-3 animate-pop-in">
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs leading-relaxed text-red-700 dark:text-red-300">
              <strong>No extra email was sent</strong> to keep your inbox free
              of spam. Please open the confirmation email in your inbox first —
              once confirmed, you can add {tankName} and any other tank in{" "}
              <strong>1 click</strong>.
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                disabled
                className="bg-red-600 text-white opacity-100 dark:bg-red-600"
              >
                <XCircle className="h-4 w-4" />
                Confirm Email in Inbox First
              </Button>
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground cursor-pointer"
              >
                Try another email
              </button>
            </div>
          </div>
        ) : submittedEmail ? (
          <div className="space-y-3 animate-pop-in">
            <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
              <strong>Your alert is not active yet!</strong> Click the link in
              your email to activate your alert — after confirming once, every
              future tank is instant 1-click.
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                disabled
                className="bg-amber-500 text-zinc-950 font-semibold opacity-100 dark:bg-amber-500 dark:text-zinc-950"
              >
                <Mail className="h-4 w-4" />
                Waiting for Inbox Confirmation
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
