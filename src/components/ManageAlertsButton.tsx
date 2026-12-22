"use client";

import { TankImage } from "@/components/TankImage";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Bell,
  BellOff,
  CheckCircle2,
  Loader2,
  LogOut,
  Mail,
  Trash2,
  XCircle,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatNation, formatTankType, TIER_ROMAN } from "@/lib/normalize";
import { listenForExternalAlertChanges, mutateAlertSession, notifyAlertsChanged, readCurrentAlertSession } from "@/lib/alert-session-client";
export { notifyAlertsChanged } from "@/lib/alert-session-client";

interface ManagedAlertItem {
  tankId: number;
  name: string;
  tier: number;
  nation: string;
  type: string;
  bigIcon: string | null;
  slug: string;
  createdAt: string;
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
    // Ignore storage errors
  }
}

export function openManageAlertsModal() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("wotalerts:open-manage-alerts"));
  }
}

export function ManageAlertsButton() {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(null);
  const [items, setItems] = useState<ManagedAlertItem[]>([]);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [confirmRemoveAll, setConfirmRemoveAll] = useState(false);
  const [removingAll, setRemovingAll] = useState(false);
  const [removedAllBanner, setRemovedAllBanner] = useState<number | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  // Unverified / new device magic link form
  const [emailInput, setEmailInput] = useState("");
  const [sendingLink, setSendingLink] = useState(false);
  const [sentToEmail, setSentToEmail] = useState<string | null>(null);
  const [sentMode, setSentMode] = useState<"sent" | "cooldown">("sent");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadSession = useCallback(async () => {
    setLoading(true);
    try {
      const data = await readCurrentAlertSession();
      setVerifiedEmail(data.email);
      setItems(Array.isArray(data.subscriptions) ? data.subscriptions : []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const stopExternalChanges = listenForExternalAlertChanges();
    loadSession();
    const saved = readStoredEmail();
    if (saved) setEmailInput(saved);

    // Auto-open when returning from email magic link (/?manage=1)
    const params = new URLSearchParams(window.location.search);
    if (params.get("manage") === "1") {
      setOpen(true);
      params.delete("manage");
      const qs = params.toString();
      window.history.replaceState(
        null,
        "",
        qs ? `${window.location.pathname}?${qs}` : window.location.pathname
      );
    }

    const onChanged = () => {
      loadSession();
    };
    const onOpen = () => {
      setRemovedAllBanner(null);
      setConfirmRemoveAll(false);
      setSentToEmail(null);
      setErrorMsg(null);
      setOpen(true);
      loadSession();
    };

    window.addEventListener("wotalerts:alerts-changed", onChanged);
    window.addEventListener("wotalerts:open-manage-alerts", onOpen);
    return () => {
      stopExternalChanges();
      window.removeEventListener("wotalerts:alerts-changed", onChanged);
      window.removeEventListener("wotalerts:open-manage-alerts", onOpen);
    };
  }, [loadSession]);

  async function handleRemoveOne(tankId: number) {
    setRemovingId(tankId);
    setErrorMsg(null);
    try {
      const res = await mutateAlertSession("/api/alerts/me", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tankId }),
      });
      if (res.ok) {
        setItems((prev) => prev.filter((item) => item.tankId !== tankId));
        notifyAlertsChanged();
      } else {
        const data = await res.json().catch(() => ({}));
        setErrorMsg(data.error || "Could not remove alert.");
      }
    } catch {
      setErrorMsg("Network error. Please try again.");
    } finally {
      setRemovingId(null);
    }
  }

  async function handleUnsubscribeAll() {
    setRemovingAll(true);
    setErrorMsg(null);
    try {
      const res = await mutateAlertSession("/api/alerts/me", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ all: true }),
      });
      if (res.ok) {
        const data = await res.json();
        setItems([]);
        setConfirmRemoveAll(false);
        setRemovedAllBanner(Number(data.removedCount ?? 0));
        notifyAlertsChanged();
      } else {
        const data = await res.json().catch(() => ({}));
        setErrorMsg(data.error || "Could not unsubscribe from all tanks.");
      }
    } catch {
      setErrorMsg("Network error. Please try again.");
    } finally {
      setRemovingAll(false);
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    try {
      const res = await mutateAlertSession("/api/alerts/me", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signOut: true }),
      });
      if (!res.ok) {
        setErrorMsg("Could not sign out. Please try again.");
        return;
      }
      setVerifiedEmail(null);
      setItems([]);
      setConfirmRemoveAll(false);
      setRemovedAllBanner(null);
      notifyAlertsChanged();
    } catch {
      setErrorMsg("Network error. Please try again.");
    } finally {
      setSigningOut(false);
    }
  }

  async function handleSendManageLink(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = emailInput.trim();
    if (!trimmed) return;
    setSendingLink(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/alerts/manage-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not send link.");
      } else {
        saveStoredEmail(trimmed);
        setSentMode(data.status === "cooldown" ? "cooldown" : "sent");
        setSentToEmail(trimmed);
      }
    } catch {
      setErrorMsg("Network error. Please try again.");
    } finally {
      setSendingLink(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="gap-1.5"
        onClick={() => {
          setRemovedAllBanner(null);
          setConfirmRemoveAll(false);
          setSentToEmail(null);
          setErrorMsg(null);
          setOpen(true);
          loadSession();
        }}
      >
        <Bell className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Manage Alerts</span>
        <span className="sm:hidden">Alerts</span>
        {verifiedEmail && items.length > 0 && (
          <Badge
            variant="secondary"
            className="h-4 min-w-[18px] px-1 text-[10px] font-semibold tabular-nums border-emerald-700/25 bg-emerald-700/12 text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300"
          >
            {items.length}
          </Badge>
        )}
      </Button>

      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            setConfirmRemoveAll(false);
            setRemovedAllBanner(null);
            setErrorMsg(null);
          }
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          {verifiedEmail ? (
            <div className="space-y-4">
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <DialogTitle>My Tank Alerts</DialogTitle>
                  <Badge
                    variant="outline"
                    className="gap-1 border-emerald-700/25 bg-emerald-700/10 text-[10px] font-semibold text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400" />
                    1-Click Alerts Active
                  </Badge>
                </div>
                <DialogDescription>
                  Signed in as{" "}
                  <strong className="font-semibold text-foreground break-all">
                    {verifiedEmail}
                  </strong>
                  . Click <strong>Notify Me</strong> on any tank in the catalog
                  for instant alerts without confirming again.
                </DialogDescription>
              </DialogHeader>

              {removedAllBanner !== null && (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2 animate-pop-in">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    Unsubscribed from{" "}
                    {removedAllBanner === 1
                      ? "1 tank"
                      : `all ${removedAllBanner} tanks`}
                    . You will no longer receive sale alerts.
                  </span>
                </div>
              )}

              {errorMsg && (
                <Alert variant="destructive">
                  <AlertDescription>{errorMsg}</AlertDescription>
                </Alert>
              )}

              {loading && items.length === 0 ? (
                <div className="py-8 text-center text-sm text-muted-foreground">
                  Loading your alerts...
                </div>
              ) : items.length === 0 ? (
                <div className="rounded-lg border bg-muted/40 p-6 text-center space-y-1">
                  <p className="text-sm font-medium text-foreground">
                    No active tank alerts
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Click <strong>Notify Me</strong> on any tank in the catalog
                    to activate an instant 1-click alert.
                  </p>
                </div>
              ) : (
                <div className="space-y-2 max-h-[42vh] overflow-y-auto pr-0.5">
                  {items.map((item) => (
                    <div
                      key={item.tankId}
                      className="flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2"
                    >
                      <Link
                        href={`/tank/${item.slug}`} prefetch={false}
                        onClick={() => setOpen(false)}
                        className="flex items-center gap-2.5 min-w-0 group"
                      >
                        {item.bigIcon ? (
                          <TankImage
                            src={item.bigIcon} tankId={item.tankId}
                            alt={item.name}
                            width={52}
                            height={32}
                            className="h-8 w-12 shrink-0 rounded border border-border/70 bg-muted/50 object-contain p-0.5"
                          />
                        ) : (
                          <div className="h-8 w-12 shrink-0 rounded border border-border/70 bg-muted/50" />
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-foreground group-hover:underline underline-offset-4">
                            {item.name}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            Tier {TIER_ROMAN[item.tier] ?? item.tier} ·{" "}
                            {formatNation(item.nation)} ·{" "}
                            {formatTankType(item.type)}
                          </div>
                        </div>
                      </Link>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={removingId === item.tankId || removingAll}
                        onClick={() => handleRemoveOne(item.tankId)}
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive shrink-0"
                        title={`Remove alert for ${item.name}`}
                      >
                        {removingId === item.tankId ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <>
                            <Trash2 className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">Remove</span>
                          </>
                        )}
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
                {items.length > 0 ? (
                  confirmRemoveAll ? (
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        disabled={removingAll}
                        onClick={handleUnsubscribeAll}
                        className="h-8 text-xs"
                      >
                        {removingAll ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Removing...
                          </>
                        ) : (
                          <>
                            <BellOff className="h-3.5 w-3.5" />
                            Yes, Unsubscribe All ({items.length})
                          </>
                        )}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setConfirmRemoveAll(false)}
                        className="h-8 text-xs"
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setConfirmRemoveAll(true)}
                      className="h-8 text-xs text-destructive hover:text-destructive border-destructive/30 hover:bg-destructive/10"
                    >
                      <BellOff className="h-3.5 w-3.5" />
                      Unsubscribe From All ({items.length})
                    </Button>
                  )
                ) : (
                  <span />
                )}

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={signingOut}
                  onClick={handleSignOut}
                  className="h-8 text-xs text-muted-foreground"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Switch Email
                </Button>
              </div>
            </div>
          ) : sentToEmail && sentMode === "cooldown" ? (
            <div className="space-y-5 py-2 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border-2 border-red-500/40 bg-red-500/15 text-red-500 animate-pop-in">
                <XCircle className="h-7 w-7" />
              </div>

              <DialogHeader className="sm:text-center">
                <DialogTitle className="text-xl">Link Already Sent</DialogTitle>
                <DialogDescription className="text-sm leading-relaxed">
                  We already sent a management link to{" "}
                  <strong className="font-semibold text-foreground break-all">
                    {sentToEmail}
                  </strong>{" "}
                  within the last 10 minutes.
                </DialogDescription>
              </DialogHeader>

              <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs leading-relaxed text-red-700 dark:text-red-300 text-left">
                <strong>No extra email was sent</strong> to keep your inbox free
                of spam. Please open the link we already sent (check spam if
                needed), or try again in a few minutes.
              </div>

              <div className="space-y-2 pt-1">
                <Button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setSentToEmail(null);
                  }}
                  className="w-full bg-red-600 text-white hover:bg-red-500 dark:bg-red-600 dark:hover:bg-red-500 animate-pop-in"
                >
                  <Mail className="h-4 w-4" />
                  Got it — I&apos;ll Check My Inbox
                </Button>
                <button
                  type="button"
                  onClick={() => setSentToEmail(null)}
                  className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground cursor-pointer"
                >
                  Try another email address
                </button>
              </div>
            </div>
          ) : sentToEmail ? (
            <div className="space-y-5 py-2 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border-2 border-amber-500/40 bg-amber-500/15 text-amber-500 animate-pop-in">
                <Mail className="h-7 w-7" />
              </div>

              <DialogHeader className="sm:text-center">
                <DialogTitle className="text-xl">
                  Action Required — Check Your Inbox
                </DialogTitle>
                <DialogDescription className="text-sm leading-relaxed">
                  If{" "}
                  <strong className="font-semibold text-foreground break-all">
                    {sentToEmail}
                  </strong>{" "}
                  has any alerts on WoTAlerts, we sent a secure link to manage
                  them or unsubscribe from all tanks at once.
                </DialogDescription>
              </DialogHeader>

              <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-800 dark:text-amber-200 text-left">
                Open the link in your email (check spam if needed) to view every
                watched tank, unlock 1-click alerts on this browser, or
                unsubscribe from everything in one click.
              </div>

              <div className="space-y-2 pt-1">
                <Button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setSentToEmail(null);
                  }}
                  className="w-full bg-amber-500 text-zinc-950 hover:bg-amber-400 dark:bg-amber-500 dark:text-zinc-950 dark:hover:bg-amber-400 font-semibold animate-pop-in"
                >
                  <Mail className="h-4 w-4" />
                  Got it — I&apos;ll Check My Inbox
                </Button>
                <button
                  type="button"
                  onClick={() => setSentToEmail(null)}
                  className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground cursor-pointer"
                >
                  Try another email address
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <DialogHeader>
                <DialogTitle>Manage or Unsubscribe Alerts</DialogTitle>
                <DialogDescription>
                  Enter your email to get a secure link to view all your active
                  tank alerts, unlock 1-click subscriptions in this browser, or
                  unsubscribe from all tanks at once.
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={handleSendManageLink} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="manage-alerts-email">Email address</Label>
                  <Input
                    id="manage-alerts-email"
                    type="email"
                    required
                    autoFocus
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="you@example.com"
                  />
                </div>

                {errorMsg && (
                  <Alert variant="destructive">
                    <AlertDescription>{errorMsg}</AlertDescription>
                  </Alert>
                )}

                <Button type="submit" disabled={sendingLink} className="w-full">
                  {sendingLink ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Sending link...
                    </>
                  ) : (
                    "Send Manage / Unsubscribe Link"
                  )}
                </Button>
                <p className="text-center text-[11px] text-muted-foreground">
                  The email contains both an &ldquo;Open My Alerts&rdquo; link
                  and a 1-click &ldquo;Unsubscribe From All Tanks&rdquo; button.
                </p>
              </form>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
