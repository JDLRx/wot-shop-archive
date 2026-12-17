"use client";

import { useEffect, useState } from "react";
import { Bell, CheckCircle2 } from "lucide-react";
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

export function TankSubscribeForm({
  tankId,
  tankName,
  tankTier,
}: TankSubscribeFormProps) {
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    const ids = readSubscribedFromBrowser();
    if (ids.includes(tankId)) {
      setIsSubscribed(true);
    }
  }, [tankId]);

  const tierLabel = TIER_ROMAN[tankTier] ?? String(tankTier);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);

    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, tankId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          type: "error",
          text: data.error || "Could not create alert subscription.",
        });
      } else {
        setFeedback({
          type: "success",
          text:
            data.message ||
            `If you aren't already subscribed, we've sent a confirmation link to your inbox for ${tankName}.`,
        });
        setEmail("");
      }
    } catch {
      setFeedback({
        type: "error",
        text: "Network error. Please try again.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg border bg-secondary text-foreground">
            {isSubscribed ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : (
              <Bell className="h-4 w-4" />
            )}
          </span>
          <div>
            <CardTitle className="text-base">
              {isSubscribed
                ? `Alert Active for ${tankName}`
                : `Get Restock Alerts for ${tankName}`}
            </CardTitle>
            <CardDescription className="mt-0.5">
              {isSubscribed
                ? `Already subscribed in this browser for Tier ${tierLabel} ${tankName}. You can add another email below.`
                : `Get an email when Tier ${tierLabel} ${tankName} goes on sale on WoT EU. Double opt-in and one-click unsubscribe.`}
            </CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent>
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
              <Bell className="h-4 w-4" />
              {submitting ? "Sending..." : "Notify Me"}
            </Button>
          </div>

          {feedback && (
            <Alert
              variant={feedback.type === "error" ? "destructive" : "default"}
            >
              <AlertDescription>{feedback.text}</AlertDescription>
            </Alert>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
