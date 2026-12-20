import { describe, expect, it } from "vitest";
import {
  compactSearchText,
  foldSearchText,
  matchesSearch,
} from "@/lib/normalize";

describe("tank search folding", () => {
  it("matches accented names with plain letters", () => {
    expect(matchesSearch("Škoda T 56", "skoda")).toBe(true);
    expect(matchesSearch("Škoda T 56", "SKODA t 56")).toBe(true);
    expect(matchesSearch("Bat.-Châtillon 25 t", "chatillon")).toBe(true);
    expect(matchesSearch("Strv K", "strv")).toBe(true);
  });

  it("still matches when the user types the accent", () => {
    expect(matchesSearch("Škoda T 56", "Škoda")).toBe(true);
  });

  it("maps non-decomposing letters", () => {
    expect(foldSearchText("Bärłøß")).toBe("barloss");
    expect(matchesSearch("50TP prototyp Łódź", "lodz")).toBe(true);
  });

  it("ignores spaces, dashes and dots", () => {
    expect(compactSearchText("XM-57")).toBe("xm57");
    expect(matchesSearch("XM57", "xm-57")).toBe(true);
    expect(matchesSearch("Škoda T 56", "t56")).toBe(true);
    expect(matchesSearch("Bat.-Châtillon 25 t", "batchat")).toBe(true);
  });

  it("does not over-match", () => {
    expect(matchesSearch("Škoda T 56", "t 27")).toBe(false);
    expect(matchesSearch("Škoda T 56", "")).toBe(true);
  });
});
