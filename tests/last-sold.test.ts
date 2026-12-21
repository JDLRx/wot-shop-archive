import { describe, expect, it } from "vitest";
import { getEffectiveLastSoldDate } from "@/lib/normalize";

describe("getEffectiveLastSoldDate", () => {
  const startsAt = "2026-12-14T06:00:00Z";
  const endsAt = "2026-12-21T06:00:00Z";
  const now = new Date("2026-12-22T06:00:00Z");

  it("uses yesterday's end date for a completed week-long sale", () => {
    expect(getEffectiveLastSoldDate({ startsAt, endsAt }, now)).toEqual(new Date(endsAt));
  });

  it("includes the exact end instant", () => {
    const sale = { startsAt: new Date(startsAt), endsAt: now, isActiveNow: false };
    expect(getEffectiveLastSoldDate(sale, now)).toEqual(now);
  });

  it("respects the active flag even if the end has passed", () => {
    const sale = { startsAt, endsAt, isActiveNow: true };
    expect(getEffectiveLastSoldDate(sale, now)).toEqual(new Date(startsAt));
  });

  it.each([undefined, null, "invalid", "2026-12-23", "2026-12-13"])(
    "falls back to the start for end date %s",
    (end) => {
      expect(getEffectiveLastSoldDate({ startsAt, endsAt: end }, now)).toEqual(
        new Date(startsAt)
      );
    }
  );
});
