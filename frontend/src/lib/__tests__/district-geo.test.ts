import { describe, expect, it } from "vitest";
import { geoMercator } from "d3-geo";
import type { Feature, Geometry } from "geojson";
import {
  buildFeatureDistrictGroupMap,
  buildLgaDistrictGroupMap,
  computeConstituencyBoundaryPaths,
  resolveFeatureDistricts,
} from "../district-geo";
import type { GeoFeatureProperties, LgaConstituencyRef } from "../types";

function makeSquareLga(
  slug: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): Feature<Geometry, GeoFeatureProperties> {
  return {
    type: "Feature",
    properties: { name: slug, slug },
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
          [x0, y0],
        ],
      ],
    },
  };
}

function makeRef(slug: string, isSplit = false): LgaConstituencyRef {
  return {
    slug,
    name: slug,
    race_id: 1,
    leader_party: "APC",
    leader_color: "#2F6EA6",
    leader_tint: "#D6E3F0",
    leader_pct: 55,
    margin_pct: 10,
    reporting_pct: 90,
    call_status: "called",
    is_ward_split: isSplit,
    votes_by_party: { APC: 550, PDP: 450 },
    valid_votes: 1000,
    registered_voters: 2000,
  };
}

describe("district-geo boundary dissolution", () => {
  it("groups single-constituency LGAs and marks ward-split LGAs separately", () => {
    const map = buildLgaDistrictGroupMap({
      "lga-a": [makeRef("dist-1")],
      "lga-b": [makeRef("dist-1")],
      "lga-c": [makeRef("dist-2", true), makeRef("dist-3", true)],
    });

    expect(map.get("lga-a")).toBe("dist-1");
    expect(map.get("lga-b")).toBe("dist-1");
    expect(map.get("lga-c")).toBe("split:lga-c");
  });

  it("cancels shared edges between LGAs in the same constituency and keeps outer borders", () => {
    // Two adjacent squares sharing edge x = 8.0: [7.0..8.0] and [8.0..9.0],
    // plus a third square in dist-2 sharing edge x = 9.0: [9.0..10.0]
    const features = [
      makeSquareLga("lga-a", 7, 10, 8, 11),
      makeSquareLga("lga-b", 8, 10, 9, 11),
      makeSquareLga("lga-c", 9, 10, 10, 11),
    ];
    const groupMap = new Map<string, string>([
      ["lga-a", "dist-1"],
      ["lga-b", "dist-1"],
      ["lga-c", "dist-2"],
    ]);
    const proj = geoMercator().fitExtent(
      [
        [10, 10],
        [390, 290],
      ],
      { type: "FeatureCollection", features },
    );

    const { outerBoundaryPath, byDistrictPath } =
      computeConstituencyBoundaryPaths(features, groupMap, proj);

    // Total edges: 12 raw segments - 2 shared pairs:
    // x=8 (same group dist-1 -> cancelled, 0 segments)
    // x=9 (diff groups dist-1 vs dist-2 -> kept once, 1 segment)
    // Outer perimeter: 3 top + 3 bottom + 1 left + 1 right = 8 segments + 1 border = 9 M..L segments
    const totalSegments = (outerBoundaryPath.match(/M/g) ?? []).length;
    expect(totalSegments).toBe(9);

    // dist-1 outline has 6 outer edges (2 top, 2 bottom, 1 left, 1 shared with dist-2)
    expect((byDistrictPath["dist-1"]?.match(/M/g) ?? []).length).toBe(6);
    // dist-2 outline has 4 outer edges
    expect((byDistrictPath["dist-2"]?.match(/M/g) ?? []).length).toBe(4);
  });
});

describe("split LGA district base maps", () => {
  const ref = (slug: string) => ({
    slug,
    name: slug,
    race_id: 1,
    leader_party: "APC",
    leader_color: "#000",
    leader_tint: "#eee",
    leader_pct: 50,
    margin_pct: 5,
  });
  const lgaConstituencies = {
    "lagos-island": [ref("lagos-island-i"), ref("lagos-island-ii")],
    ikeja: [ref("ikeja")],
  } as unknown as Record<string, LgaConstituencyRef[]>;

  it("resolves a ward-built piece to its own constituency only", () => {
    const piece = resolveFeatureDistricts(
      {
        name: "Lagos Island (Lagos Island II)",
        slug: "lagos-island--lagos-island-ii",
        lga_slug: "lagos-island",
        district_slug: "lagos-island-ii",
      },
      lgaConstituencies,
    );
    expect(piece.lgaSlug).toBe("lagos-island");
    expect(piece.refs.map((r) => r.slug)).toEqual(["lagos-island-ii"]);
    const whole = resolveFeatureDistricts(
      { name: "Ikeja", slug: "ikeja" },
      lgaConstituencies,
    );
    expect(whole.refs.map((r) => r.slug)).toEqual(["ikeja"]);
  });

  it("groups pieces by constituency for dissolved boundaries", () => {
    const features = [
      {
        type: "Feature",
        properties: {
          name: "a",
          slug: "lagos-island--lagos-island-i",
          lga_slug: "lagos-island",
          district_slug: "lagos-island-i",
        },
        geometry: { type: "Point", coordinates: [0, 0] },
      },
      {
        type: "Feature",
        properties: { name: "Ikeja", slug: "ikeja" },
        geometry: { type: "Point", coordinates: [0, 0] },
      },
    ] as unknown as Parameters<typeof buildFeatureDistrictGroupMap>[0];
    const groups = buildFeatureDistrictGroupMap(features, lgaConstituencies);
    expect(groups.get("lagos-island--lagos-island-i")).toBe("lagos-island-i");
    expect(groups.get("ikeja")).toBe("ikeja");
  });
});
