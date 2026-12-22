import { afterEach, beforeEach, expect, it, vi } from "vitest";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const signedIn = () => Response.json({ verified: true, email: "fixture@example.org", subscriptions: [] });
const anonymous = () => Response.json({ verified: false, email: null, subscriptions: [] });
let browser: EventTarget & { localStorage: { setItem: ReturnType<typeof vi.fn> } };
let documentFixture: EventTarget & { visibilityState: string };
const fetchMock = vi.fn();

beforeEach(() => {
  vi.resetModules();
  fetchMock.mockReset();
  browser = Object.assign(new EventTarget(), { localStorage: { setItem: vi.fn() } });
  documentFixture = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", documentFixture);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

it("coalesces concurrent browser consumers but does not cache a completed private session", async () => {
  const { readAlertSession } = await import("@/lib/alert-session-client");
  const gate = deferred<Response>();
  fetchMock.mockReturnValueOnce(gate.promise).mockResolvedValueOnce(anonymous());
  const reads = [readAlertSession(), readAlertSession(), readAlertSession()];
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(fetchMock).toHaveBeenCalledWith("/api/alerts/me", expect.objectContaining({ cache: "no-store" }));
  gate.resolve(signedIn());
  expect((await Promise.all(reads)).map((data) => data?.verified)).toEqual([true, true, true]);
  expect((await readAlertSession())?.verified).toBe(false);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("ignores an obsolete session response and serializes cookie writes before mutations", async () => {
  const { readAlertSession, mutateAlertSession } = await import("@/lib/alert-session-client");
  const readGate = deferred<Response>();
  const mutationGate = deferred<Response>();
  fetchMock.mockReturnValueOnce(readGate.promise).mockReturnValueOnce(mutationGate.promise).mockResolvedValueOnce(anonymous());
  const original = readAlertSession();
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  const mutation = mutateAlertSession("/api/alerts/me", { method: "DELETE", body: '{"signOut":true}' });
  const refreshed = readAlertSession();
  readGate.resolve(signedIn());
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  mutationGate.resolve(Response.json({ ok: true }));
  await mutation;
  expect((await original)?.email).toBeNull();
  expect((await refreshed)?.email).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it("retries rejected reads and never fetches a session in server rendering", async () => {
  const { readAlertSession } = await import("@/lib/alert-session-client");
  fetchMock.mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce(anonymous());
  await expect(readAlertSession()).rejects.toThrow("network");
  expect((await readAlertSession())?.verified).toBe(false);
  vi.stubGlobal("window", undefined);
  expect(await readAlertSession()).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("refreshes an interrupted read when a session mutation fails", async () => {
  const { readAlertSession, mutateAlertSession } = await import("@/lib/alert-session-client");
  const gate = deferred<Response>();
  fetchMock.mockReturnValueOnce(gate.promise)
    .mockResolvedValueOnce(Response.json({ error: "fixture" }, { status: 500 }))
    .mockResolvedValueOnce(signedIn());
  const original = readAlertSession();
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  const mutation = mutateAlertSession("/api/alerts/me", { method: "DELETE", body: '{"signOut":true}' });
  gate.resolve(signedIn());
  expect((await mutation).status).toBe(500);
  expect((await original)?.verified).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it("signals other tabs without storing session details and refreshes on visibility or storage changes", async () => {
  const { notifyAlertsChanged, listenForExternalAlertChanges } = await import("@/lib/alert-session-client");
  const changed = vi.fn();
  browser.addEventListener("wotalerts:alerts-changed", changed);
  const stop = listenForExternalAlertChanges();
  notifyAlertsChanged();
  expect(browser.localStorage.setItem).toHaveBeenCalledWith("wotalerts:alerts-revision", expect.any(String));
  expect(browser.localStorage.setItem.mock.calls[0][1]).not.toContain("@");
  const event = Object.assign(new Event("storage"), { key: "wotalerts:alerts-revision" });
  browser.dispatchEvent(event);
  documentFixture.dispatchEvent(new Event("visibilitychange"));
  expect(changed).toHaveBeenCalledTimes(3);
  stop();
  browser.dispatchEvent(event);
  expect(changed).toHaveBeenCalledTimes(3);
});

it("clears the previous identity on failed account refreshes and allows retry", async () => {
  const { readCurrentAlertSession } = await import("@/lib/alert-session-client");
  fetchMock.mockResolvedValueOnce(signedIn())
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockRejectedValueOnce(new Error("network"))
    .mockResolvedValueOnce(signedIn());
  expect((await readCurrentAlertSession()).verified).toBe(true);
  for (let i = 0; i < 2; i++) {
    expect(await readCurrentAlertSession()).toEqual({ verified: false, email: null, subscriptions: [] });
  }
  expect((await readCurrentAlertSession()).verified).toBe(true);
});
