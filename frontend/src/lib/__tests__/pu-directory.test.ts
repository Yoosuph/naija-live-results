import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  computePuCoverage,
  filterPusByWardCode,
  formatPuCoverageText,
  getLocatedPus,
  parsePuDirectoryJson,
} from "../pu-directory";

const BEBEJI_PU_PATH = path.resolve(
  __dirname,
  "../../../public/geo/pus/kano/bebeji.json"
);

describe("pu-directory", () => {
  it("parses compact {fields, rows} directory JSON and filters by ward code", () => {
    const raw = JSON.parse(fs.readFileSync(BEBEJI_PU_PATH, "utf8")) as unknown;
    const entries = parsePuDirectoryJson(raw);
    expect(entries).toHaveLength(161);

    const located = getLocatedPus(entries);
    expect(located).toHaveLength(92);

    const ward01 = filterPusByWardCode(entries, "19/04/01");
    expect(ward01.length).toBeGreaterThan(0);
    expect(ward01.every((e) => e.wardCode === "01")).toBe(true);
  });

  it("handles reordered fields and invalid/null coordinates safely", () => {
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
      loc: "ward",
    });
    expect(entries[1]?.lat).toBeNull();
    expect(entries[2]?.lat).toBeNull();
    expect(entries[2]?.loc).toBeNull();

    const cov = computePuCoverage(entries);
    expect(cov).toEqual({ total: 3, located: 1, unlocated: 2 });
  });

  it("formats honest coverage text maths", () => {
    expect(formatPuCoverageText(37, 12)).toBe(
      "Locations shown for 12 of 37 polling units. Others have no checked location."
    );
    expect(formatPuCoverageText(10, 0)).toBe(
      "Locations shown for 0 of 10 polling units. Others have no checked location."
    );
    expect(formatPuCoverageText(10, 10)).toBe(
      "Locations shown for 10 of 10 polling units."
    );
    expect(formatPuCoverageText(0, 0)).toBe(
      "No polling units listed in the INEC directory."
    );
  });
});
