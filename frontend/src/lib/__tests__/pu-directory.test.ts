import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  computePuCoverage,
  filterPusByWardCode,
  formatPuCoverageText,
  formatPuTierTooltipText,
  getLocatedPus,
  getPuDotStyle,
  parsePuDirectoryJson,
  puCodeToSlug,
  puSlugToCode,
  sortPusForDrawing,
} from "../pu-directory";

const BEBEJI_PU_PATH = path.resolve(
  __dirname,
  "../../../public/geo/pus/kano/bebeji.json"
);

describe("pu-directory", () => {
  it("parses v2 {fields, rows} with tier and src and filters by ward code", () => {
    const raw = JSON.parse(fs.readFileSync(BEBEJI_PU_PATH, "utf8")) as unknown;
    const entries = parsePuDirectoryJson(raw);
    expect(entries).toHaveLength(161);

    const located = getLocatedPus(entries);
    expect(located).toHaveLength(161);

    const cov = computePuCoverage(entries);
    expect(cov.total).toBe(161);
    expect(cov.located).toBe(161);
    expect(cov.byTier).toEqual({
      verified: 96,
      corrected: 0,
      place: 34,
      ward: 31,
      lga: 0,
    });

    const ward01 = filterPusByWardCode(entries, "19/04/01");
    expect(ward01.length).toBeGreaterThan(0);
    expect(ward01.every((e) => e.wardCode === "01")).toBe(true);
  });

  it("handles reordered fields, legacy loc field, and invalid/null coordinates safely", () => {
    const entries = parsePuDirectoryJson({
      fields: ["name", "lon", "lat", "ward_code", "code", "loc"],
      rows: [
        ["PU Alpha", 8.314, 11.468, "01", "19/04/01/001", "ward"],
        ["PU Beta", null, null, "01", "19/04/01/002", null],
        ["PU Gamma", 8.32, "bad", "02", "19/04/02/001", "lga"],
      ],
    });
    expect(entries).toHaveLength(3);
    expect(entries[0]).toEqual({
      code: "19/04/01/001",
      name: "PU Alpha",
      wardCode: "01",
      lat: 11.468,
      lon: 8.314,
      tier: "ward",
      src: "ward",
      loc: "ward",
    });
    expect(entries[1]?.lat).toBeNull();
    expect(entries[2]?.lat).toBeNull();
    expect(entries[2]?.tier).toBeNull();

    const cov = computePuCoverage(entries);
    expect(cov.total).toBe(3);
    expect(cov.located).toBe(1);
    expect(cov.unlocated).toBe(2);
    expect(cov.byTier.ward).toBe(1);
  });

  it("formats tier-breakdown coverage text and tooltip labels", () => {
    expect(
      formatPuCoverageText({
        total: 161,
        located: 161,
        unlocated: 0,
        hasOsmPlace: true,
        byTier: { verified: 92, corrected: 3, place: 30, ward: 36, lga: 0 },
      })
    ).toBe(
      "161 of 161 polling units shown: 92 verified, 3 corrected, 30 place-name estimates, 36 ward-only estimates."
    );
    expect(
      formatPuCoverageText({
        total: 10,
        located: 0,
        unlocated: 10,
        hasOsmPlace: false,
        byTier: { verified: 0, corrected: 0, place: 0, ward: 0, lga: 0 },
      })
    ).toBe("0 of 10 polling units shown.");
    expect(formatPuCoverageText(0, 0)).toBe("No polling units listed in the INEC directory.");

    expect(formatPuTierTooltipText("verified", "inec")).toBe("Location: INEC locator (verified)");
    expect(formatPuTierTooltipText("corrected", "inec-swap")).toBe(
      "Location: INEC locator, corrected (lat/lon were swapped)"
    );
    expect(formatPuTierTooltipText("place", "school")).toBe(
      "Location: estimated from place name (school)"
    );
    expect(formatPuTierTooltipText("place", "health")).toBe(
      "Location: estimated from place name (health facility)"
    );
    expect(formatPuTierTooltipText("place", "osm")).toBe(
      "Location: estimated from place name (OpenStreetMap)"
    );
    expect(formatPuTierTooltipText("ward", "ward")).toBe(
      "Location: estimated, somewhere in this ward"
    );
    expect(formatPuTierTooltipText("lga", "lga")).toBe(
      "Location: estimated, somewhere in this LGA"
    );
  });

  it("returns distinct dot styles per tier and sorts estimates beneath verified dots", () => {
    const verified = getPuDotStyle("verified");
    const corrected = getPuDotStyle("corrected");
    const place = getPuDotStyle("place");
    const ward = getPuDotStyle("ward");
    const lga = getPuDotStyle("lga");

    expect(verified.fill).toBe("#333333");
    expect(verified.hasRing).toBe(false);
    expect(corrected.hasRing).toBe(true);
    expect(place.fill).toBe("#767676");
    expect(ward.fill).toBe("#FFFFFF");
    expect(ward.radius).toBeLessThan(verified.radius);
    expect(lga.fill).toBe("#FFFFFF");
    expect(lga.radius).toBeLessThan(verified.radius);

    const parsed = parsePuDirectoryJson({
      fields: ["code", "name", "ward_code", "lat", "lon", "tier", "src"],
      rows: [
        ["01/01/01/001", "Verified PU", "01", 11.4, 8.3, "verified", "inec"],
        ["01/01/01/002", "Ward PU", "01", 11.41, 8.31, "ward", "ward"],
        ["01/01/01/003", "Place PU", "01", 11.42, 8.32, "place", "school"],
        ["01/01/01/004", "LGA PU", "01", 11.43, 8.33, "lga", "lga"],
      ],
    });
    const sorted = sortPusForDrawing(parsed);
    expect(sorted.map((p) => p.tier)).toEqual(["lga", "ward", "place", "verified"]);
  });

  it("converts INEC PU codes between slash and dash URL slugs", () => {
    expect(puCodeToSlug("19/04/01/001")).toBe("19-04-01-001");
    expect(puSlugToCode("19-04-01-001")).toBe("19/04/01/001");
  });
});
