import { describe, expect, it } from "vitest";
import { buildTankSlugMap, slugifyTankName } from "@/lib/normalize";

describe("tank slug helpers", () => {
  it("slugifies diacritics, punctuation, and spaces cleanly", () => {
    expect(slugifyTankName("Bofors Tornvagn")).toBe("bofors-tornvagn");
    expect(slugifyTankName("Škoda T 56")).toBe("skoda-t-56");
    expect(slugifyTankName("Bat.-Châtillon Bourrasque")).toBe(
      "bat-chatillon-bourrasque"
    );
    expect(slugifyTankName("ISU-152K")).toBe("isu-152k");
  });

  it("keeps unique slugs clean and disambiguates dual-nation duplicates", () => {
    const map = buildTankSlugMap([
      { tankId: 54657, name: "Bofors Tornvagn", nation: "sweden" },
      { tankId: 58369, name: "T-34-85 Rudy", nation: "ussr" },
      { tankId: 58370, name: "T-34-85 Rudy", nation: "poland" },
      { tankId: 57665, name: "ELC EVEN 90", nation: "france" },
    ]);

    expect(map.get(54657)).toBe("bofors-tornvagn");
    expect(map.get(57665)).toBe("elc-even-90");
    expect(map.get(58369)).toBe("t-34-85-rudy-ussr");
    expect(map.get(58370)).toBe("t-34-85-rudy-poland");
  });
});
