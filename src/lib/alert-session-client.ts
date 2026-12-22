"use client";

import type { ManagedAlertItem } from "@/app/api/alerts/me/route";

type AlertSession = {
  verified: boolean;
  email: string | null;
  subscriptions: ManagedAlertItem[];
};

const SESSION_EVENT = "wotalerts:alerts-changed";
const SESSION_STORAGE_EVENT = "wotalerts:alerts-revision";
let revision = 0;
let pending: Promise<AlertSession | null> | undefined;
let lastRead: Promise<AlertSession | null> | undefined;
const mutations = new Set<Promise<Response>>();

function invalidateSessionRead() {
  revision++;
  pending = undefined;
}

/** Only coalesce concurrent reads within this browser tab. */
export async function readAlertSession(): Promise<AlertSession | null> {
  if (typeof window === "undefined") return null;
  while (mutations.size) {
    await Promise.allSettled([...mutations]);
  }
  const readRevision = revision;
  if (!pending) {
    const previousRead = lastRead;
    const request = (async () => {
      await previousRead?.catch(() => {});
      if (revision !== readRevision) return null;
      const response = await fetch("/api/alerts/me", {
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) return null;
      const data: AlertSession = await response.json();
      return revision === readRevision ? data : null;
    })();
    pending = request;
    lastRead = request;
    void request.finally(() => {
      if (pending === request) pending = undefined;
      if (lastRead === request) lastRead = undefined;
    }).catch(() => {});
  }
  const data = await pending;
  // A mutation may have superseded the read while it was in flight. Join the
  // next authoritative read so consumers also recover after failed mutations.
  return revision === readRevision ? data : readAlertSession();
}

/** Never keep displaying the previous account after a failed refresh. */
export async function readCurrentAlertSession(): Promise<AlertSession> {
  const session = await readAlertSession().catch(() => null);
  if (!session?.verified || !session.email) {
    return { verified: false, email: null, subscriptions: [] };
  }
  return session;
}

/** Finish an in-flight cookie-writing GET before issuing a session mutation. */
export async function mutateAlertSession(url: string, init: RequestInit): Promise<Response> {
  const previousRead = lastRead;
  const previousMutations = [...mutations];
  invalidateSessionRead();
  const mutation = (async () => {
    await previousRead?.catch(() => {});
    await Promise.allSettled(previousMutations);
    return fetch(url, init);
  })();
  mutations.add(mutation);
  try {
    return await mutation;
  } finally {
    mutations.delete(mutation);
  }
}

function refreshAlerts() {
  invalidateSessionRead();
  window.dispatchEvent(new Event(SESSION_EVENT));
}

export function notifyAlertsChanged() {
  if (typeof window === "undefined") return;
  refreshAlerts();
  try {
    // Signal only a revision, with no email or subscription data in storage.
    window.localStorage.setItem(SESSION_STORAGE_EVENT, crypto.randomUUID());
  } catch {
    // Storage can be unavailable in private browsers.
  }
}

/** The persistent header installs these listeners once for all page consumers. */
export function listenForExternalAlertChanges() {
  const onStorage = (event: StorageEvent) => {
    if (event.key === SESSION_STORAGE_EVENT) refreshAlerts();
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible") refreshAlerts();
  };
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) refreshAlerts();
  };
  window.addEventListener("storage", onStorage);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pageshow", onPageShow);
  return () => {
    window.removeEventListener("storage", onStorage);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pageshow", onPageShow);
  };
}
