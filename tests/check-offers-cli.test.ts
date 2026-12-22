import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ run: vi.fn(), lease: vi.fn() }));
vi.mock("@/lib/check-offers-runner", () => ({ runCheckOffers: mocks.run }));
vi.mock("@/lib/offer-check-lease", () => ({ withOfferCheckLease: mocks.lease }));
vi.mock("dotenv/config", () => ({}));
vi.mock("dotenv", () => ({ config: vi.fn() }));

const previousExitCode = process.exitCode;
afterEach(() => {
  process.exitCode = previousExitCode;
  vi.resetAllMocks();
  vi.resetModules();
});

it.each([
  { rssError: null, errors: 0, expected: 0 },
  { rssError: "feed unavailable", errors: 0, expected: 1 },
  { rssError: null, errors: 1, expected: 1 },
])("reports the offloaded scan result to the workflow %o", async ({ rssError, errors, expected }) => {
  process.exitCode = 0;
  mocks.run.mockResolvedValue({ rssError, pendingNotificationRuns: [{ errors }] });
  mocks.lease.mockImplementation((run) => run());
  await import("../scripts/check-offers");
  await vi.waitFor(() => {
    expect(mocks.run).toHaveBeenCalledOnce();
    expect(process.exitCode).toBe(expected);
  });
  expect(mocks.lease).toHaveBeenCalledOnce();
});
