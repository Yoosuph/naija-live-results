import { describe, expect, it } from "vitest";
import adminUnits from "@/data/admin-units.json";
import { searchAdminUnits } from "../search";
import type { AdminUnitsMap } from "../types";

const UNITS = adminUnits as AdminUnitsMap;

describe("admin unit fuzzy search", () => {
  it("resolves Abuja alias to FCT and exact state names", () => {
    const abujaMatches = searchAdminUnits(UNITS, "Abuja");
    expect(abujaMatches[0]?.kind).toBe("state");
    expect(abujaMatches[0]?.stateSlug).toBe("fct");

    const lagosMatches = searchAdminUnits(UNITS, "Lagos");
    expect(lagosMatches[0]?.slug).toBe("lagos");
  });

  it("finds LGAs with their parent state", () => {
    const ikejaMatches = searchAdminUnits(UNITS, "Ikeja");
    expect(ikejaMatches.some((m) => m.kind === "lga" && m.stateSlug === "lagos")).toBe(true);

    const ifelodunMatches = searchAdminUnits(UNITS, "Ifelodun");
    expect(ifelodunMatches.length).toBeGreaterThanOrEqual(2);
  });
});
