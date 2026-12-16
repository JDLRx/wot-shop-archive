import { describe, expect, it } from "vitest";
import {
  parseSubscribedCookie,
  serializeSubscribedCookie,
} from "@/lib/cookies";

describe("subscribed tanks cookie helper", () => {
  it("parses valid positive integer tank IDs and ignores junk", () => {
    expect(parseSubscribedCookie("58497, 57665, invalid, -5, 58497")).toEqual([
      58497, 57665,
    ]);
    expect(parseSubscribedCookie("")).toEqual([]);
    expect(parseSubscribedCookie(undefined)).toEqual([]);
  });

  it("serializes deduplicated positive tank IDs", () => {
    expect(serializeSubscribedCookie([58497, 57665, 58497, 0])).toBe(
      "58497,57665"
    );
  });
});
