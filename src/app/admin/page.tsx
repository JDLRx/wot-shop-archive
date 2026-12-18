"use client";

import { useState } from "react";
import { Lock, LogOut, Send, ShieldAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TIER_ROMAN } from "@/lib/normalize";
import type { TankWithSaleSummary } from "@/lib/queries";

export default function AdminPage() {
  // Step 1: Verified login gate
  const [adminSecret, setAdminSecret] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Step 2: Admin dashboard state (loaded only after unlock)
  const [tanks, setTanks] = useState<TankWithSaleSummary[]>([]);
  const [loadingTanks, setLoadingTanks] = useState(false);
  const [tankQuery, setTankQuery] = useState("");
  const [tankId, setTankId] = useState("");
  const [channel, setChannel] = useState("ingame_gold");
  const [priceAmount, setPriceAmount] = useState("");
  const [currency, setCurrency] = useState("EUR");
  const [priceLabel, setPriceLabel] = useState("");
  const [startsAt, setStartsAt] = useState(() =>
    new Date().toISOString().slice(0, 16)
  );
  const [endsAt, setEndsAt] = useState("");
  const [sourceTitle, setSourceTitle] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [notifySubscribers, setNotifySubscribers] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    setVerifying(true);
    setAuthError(null);

    try {
      const res = await fetch("/api/admin/verify", {
        method: "POST",
        headers: {
          "x-admin-secret": adminSecret,
        },
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || "Invalid admin secret.");
        return;
      }

      setUnlocked(true);
      setLoadingTanks(true);
      try {
        const tankRes = await fetch("/api/tanks?all=1");
        const tankData = await tankRes.json();
        if (Array.isArray(tankData.tanks)) {
          const sorted = [...tankData.tanks].sort((a, b) =>
            a.name.localeCompare(b.name)
          );
          setTanks(sorted);
        }
      } finally {
        setLoadingTanks(false);
      }
    } catch {
      setAuthError("Network error while verifying secret.");
    } finally {
      setVerifying(false);
    }
  }

  function handleLock() {
    setUnlocked(false);
    setAdminSecret("");
    setTanks([]);
    setResult(null);
    setAuthError(null);
  }

  const filteredTanks = tankQuery.trim()
    ? tanks.filter((t) =>
        t.name.toLowerCase().includes(tankQuery.trim().toLowerCase())
      )
    : tanks;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setResult(null);

    try {
      const res = await fetch("/api/admin/sales", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-admin-secret": adminSecret,
        },
        body: JSON.stringify({
          tankId: Number(tankId),
          channel,
          priceAmount: priceAmount ? Number(priceAmount) : null,
          currency: priceAmount ? currency : null,
          priceLabel: priceLabel || null,
          startsAt: new Date(startsAt).toISOString(),
          endsAt: endsAt ? new Date(endsAt).toISOString() : null,
          sourceTitle: sourceTitle || null,
          sourceUrl: sourceUrl || null,
          notes: notes || null,
          notifySubscribers,
        }),
      });
      const data = await res.json();
      if (res.status === 401) {
        handleLock();
        setAuthError("Session unauthorized. Please enter your admin secret again.");
        return;
      }
      if (!res.ok) {
        setResult({
          type: "error",
          text: data.error || "Failed to log manual sale.",
        });
      } else {
        const sent = data.notifications?.sent ?? 0;
        setResult({
          type: "success",
          text: `Sale #${data.sale.id} saved. ${
            notifySubscribers
              ? `Dispatched ${sent} subscriber alert email(s).`
              : "Subscriber alerts skipped."
          }`,
        });
        setPriceAmount("");
        setPriceLabel("");
        setNotes("");
      }
    } catch {
      setResult({ type: "error", text: "Network error submitting sale." });
    } finally {
      setSubmitting(false);
    }
  }

  // Gate: ask for ADMIN_SECRET first before showing any dashboard controls
  if (!unlocked) {
    return (
      <div className="mx-auto max-w-md pt-10">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-lg border bg-secondary text-foreground">
                <Lock className="h-5 w-5" />
              </span>
              <div>
                <CardTitle>Admin Access</CardTitle>
                <CardDescription className="mt-0.5">
                  Enter your admin secret to unlock the manual sale dashboard.
                </CardDescription>
              </div>
            </div>
          </CardHeader>

          <CardContent>
            <form onSubmit={handleUnlock} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="admin-secret-login">Admin Secret</Label>
                <Input
                  id="admin-secret-login"
                  type="password"
                  required
                  autoFocus
                  value={adminSecret}
                  onChange={(e) => setAdminSecret(e.target.value)}
                  placeholder="Enter ADMIN_SECRET"
                />
              </div>

              {authError && (
                <Alert variant="destructive">
                  <AlertDescription>{authError}</AlertDescription>
                </Alert>
              )}

              <Button type="submit" disabled={verifying} className="w-full">
                {verifying ? "Verifying..." : "Unlock Dashboard"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl">
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-lg border bg-secondary text-foreground">
                <ShieldAlert className="h-5 w-5" />
              </span>
              <div>
                <CardTitle>Manual Sale Entry</CardTitle>
                <CardDescription className="mt-0.5">
                  Log unannounced shop offers, auctions, trade-ins, or exact EUR
                  prices.
                </CardDescription>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleLock}
            >
              <LogOut className="h-3.5 w-3.5" />
              Lock
            </Button>
          </div>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="tank-select">Tank</Label>
              <Input
                type="text"
                value={tankQuery}
                onChange={(e) => setTankQuery(e.target.value)}
                placeholder="Filter tank list..."
                disabled={loadingTanks}
              />
              <select
                id="tank-select"
                required
                value={tankId}
                onChange={(e) => setTankId(e.target.value)}
                disabled={loadingTanks}
                className="border-input bg-background text-foreground focus-visible:border-ring focus-visible:ring-ring/50 flex h-9 w-full rounded-md border px-3 py-1 text-sm shadow-xs outline-none focus-visible:ring-[3px]"
              >
                <option value="">
                  {loadingTanks ? "Loading tanks..." : "Select a tank..."}
                </option>
                {filteredTanks.slice(0, 200).map((t) => (
                  <option key={t.tankId} value={t.tankId}>
                    {t.name} (Tier {TIER_ROMAN[t.tier] ?? t.tier})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-2">
                <Label>Channel</Label>
                <Select value={channel} onValueChange={setChannel}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="premium_shop">Premium Shop</SelectItem>
                    <SelectItem value="ingame_gold">In-Game Gold</SelectItem>
                    <SelectItem value="auction">Auction</SelectItem>
                    <SelectItem value="trade_in">Trade-In</SelectItem>
                    <SelectItem value="battle_pass">Battle Pass</SelectItem>
                    <SelectItem value="loot_boxes">Loot Boxes</SelectItem>
                    <SelectItem value="event">Special Event</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="price-amount">Price Amount</Label>
                <Input
                  id="price-amount"
                  type="number"
                  step="0.01"
                  value={priceAmount}
                  onChange={(e) => setPriceAmount(e.target.value)}
                  placeholder="e.g. 39.99"
                />
              </div>

              <div className="space-y-2">
                <Label>Currency</Label>
                <Select value={currency} onValueChange={setCurrency}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="EUR">EUR (€)</SelectItem>
                    <SelectItem value="GOLD">Gold</SelectItem>
                    <SelectItem value="BONDS">Bonds</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="starts-at">Starts At (local)</Label>
                <Input
                  id="starts-at"
                  type="datetime-local"
                  required
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="ends-at">Ends At (optional)</Label>
                <Input
                  id="ends-at"
                  type="datetime-local"
                  value={endsAt}
                  onChange={(e) => setEndsAt(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="price-label">Custom Price Label (optional)</Label>
              <Input
                id="price-label"
                type="text"
                value={priceLabel}
                onChange={(e) => setPriceLabel(e.target.value)}
                placeholder="e.g. €39.99 (Standard bundle)"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="source-title">Title (optional)</Label>
                <Input
                  id="source-title"
                  type="text"
                  value={sourceTitle}
                  onChange={(e) => setSourceTitle(e.target.value)}
                  placeholder="Weekend Premium Shop Offer"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="source-url">Link (optional)</Label>
                <Input
                  id="source-url"
                  type="url"
                  value={sourceUrl}
                  onChange={(e) => setSourceUrl(e.target.value)}
                  placeholder="https://worldoftanks.eu/..."
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="notes">Notes (optional)</Label>
              <Input
                id="notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. In-game gold only, includes 100% crew"
              />
            </div>

            <div className="flex items-center gap-2 pt-1">
              <Checkbox
                id="notify-subs"
                checked={notifySubscribers}
                onCheckedChange={(v) => setNotifySubscribers(Boolean(v))}
              />
              <Label
                htmlFor="notify-subs"
                className="text-xs font-normal text-muted-foreground cursor-pointer"
              >
                Email verified subscribers immediately
              </Label>
            </div>

            {result && (
              <Alert
                variant={result.type === "error" ? "destructive" : "default"}
              >
                <AlertDescription>{result.text}</AlertDescription>
              </Alert>
            )}

            <Button type="submit" disabled={submitting} className="w-full">
              <Send className="h-4 w-4" />
              {submitting ? "Saving..." : "Record Tank Sale"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
