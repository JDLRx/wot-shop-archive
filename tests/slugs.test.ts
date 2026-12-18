import { describe, expect, it } from "vitest";
import {
  buildTankSlugMap,
  getTankAcquisitionInfo,
  isUnachievableTank,
  slugifyTankName,
} from "@/lib/normalize";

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

describe("unachievable exclusions and permanent acquisition guides", () => {
  it("excludes Frontline rentals, tester exclusives, and retired unachievable gifts", () => {
    expect(isUnachievableTank(43521, "IS-6 FL")).toBe(true);
    expect(isUnachievableTank(65297, "Löwe FL")).toBe(true);
    expect(isUnachievableTank(51201, "KV-220-2 Beta Test")).toBe(true);
    expect(isUnachievableTank(54033, "Pz.Kpfw. V/IV Alpha")).toBe(true);
    expect(isUnachievableTank(38401, "T-44-100 Igrovoy")).toBe(true);
    expect(isUnachievableTank(53793, "T95E2")).toBe(true);
    expect(isUnachievableTank(50465, "Patton the Tank")).toBe(true);
  });

  it("preserves legitimate FL-turret tanks and shop variants", () => {
    expect(isUnachievableTank(43585, "Panhard EBR 75 (FL 10)")).toBe(false);
    expect(isUnachievableTank(58945, "AMX 13 (FL 11)")).toBe(false);
    expect(isUnachievableTank(64769, "KV-2 (R)")).toBe(false);
    expect(isUnachievableTank(46849, "Object 279 early")).toBe(false);
  });

  it("returns in-game acquisition guides with disabled alerts for permanent reward tanks", () => {
    const obj279 = getTankAcquisitionInfo(46849);
    expect(obj279?.source).toBe("personal_missions");
    expect(obj279?.disableAlerts).toBe(true);

    const blackRock = getTankAcquisitionInfo(67361);
    expect(blackRock?.source).toBe("personal_missions");
    expect(blackRock?.badgeSublabel).toBe("Campaign 3");

    const tank121b = getTankAcquisitionInfo(63537);
    expect(tank121b?.source).toBe("bond_store");
    expect(tank121b?.disableAlerts).toBe(true);

    const charFutur = getTankAcquisitionInfo(60481);
    expect(charFutur?.source).toBe("battle_pass_tokens");
    expect(charFutur?.disableAlerts).toBe(true);

    const ts54 = getTankAcquisitionInfo(34849);
    expect(ts54?.source).toBe("wot_plus");
    expect(ts54?.disableAlerts).toBe(true);

    // Normal shop premium tank returns null
    expect(getTankAcquisitionInfo(54657)).toBeNull();
  });
});
