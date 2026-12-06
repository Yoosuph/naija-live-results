import fs from "node:fs";
import path from "node:path";
import { geoArea, geoMercator, geoPath } from "d3-geo";
import type { FeatureCollection, Geometry, Position } from "geojson";
import { describe, expect, it } from "vitest";
import { isClockwiseRing, rewindGeoJsonForD3 } from "../geo";
import type { GeoFeatureProperties } from "../types";

const GEO_DIR = path.resolve(__dirname, "../../../public/geo");

function loadGeoJson(relPath: string): FeatureCollection<Geometry, GeoFeatureProperties> {
  const raw = fs.readFileSync(path.join(GEO_DIR, relPath), "utf8");
  return JSON.parse(raw) as FeatureCollection<Geometry, GeoFeatureProperties>;
}

function getExteriorRings(geometry: Geometry): Position[][] {
  if (geometry.type === "Polygon") {
    const outer = geometry.coordinates[0];
    return outer ? [outer] : [];
  }
  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates
      .map((poly) => poly[0])
      .filter((ring): ring is Position[] => Boolean(ring));
  }
  return [];
}

function getHoleRings(geometry: Geometry): Position[][] {
  if (geometry.type === "Polygon") {
    return geometry.coordinates.slice(1);
  }
  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates.flatMap((poly) => poly.slice(1));
  }
  return [];
}

describe("GeoJSON d3-geo winding order & projection bounds", () => {
  it("rewinds all 37 state exterior rings to clockwise and fits each state inside the SVG extent", () => {
    const raw = loadGeoJson("nigeria-states.geojson");
    expect(raw.features).toHaveLength(37);
    const firstFeature = raw.features[0];
    expect(firstFeature).toBeDefined();
    const firstRing = firstFeature ? getExteriorRings(firstFeature.geometry)[0] : undefined;
    expect(firstRing).toBeDefined();
    // Raw GeoJSON is RFC 7946 CCW
    expect(isClockwiseRing(firstRing!)).toBe(false);

    const rewound = rewindGeoJsonForD3(raw);
    const width = 780;
    const height = 560;
    const projection = geoMercator().fitExtent(
      [
        [18, 18],
        [width - 18, height - 18],
      ],
      rewound
    );
    const pathGenerator = geoPath(projection);

    const distinctPaths = new Set<string>();
    for (const feature of rewound.features) {
      for (const ring of getExteriorRings(feature.geometry)) {
        expect(isClockwiseRing(ring)).toBe(true);
      }
      // Spherical area on unit sphere must be small (< 0.05 sr), not 4*pi minus the shape
      const area = geoArea(feature);
      expect(area).toBeGreaterThan(0);
      expect(area).toBeLessThan(0.05);

      const bounds = pathGenerator.bounds(feature);
      const [[x0, y0], [x1, y1]] = bounds;
      const boxWidth = x1 - x0;
      const boxHeight = y1 - y0;

      // Each individual state must be strictly smaller than the full SVG extent
      expect(boxWidth).toBeGreaterThan(2);
      expect(boxHeight).toBeGreaterThan(2);
      expect(boxWidth).toBeLessThan(width * 0.5);
      expect(boxHeight).toBeLessThan(height * 0.5);

      const d = pathGenerator(feature) ?? "";
      expect(d.length).toBeGreaterThan(10);
      distinctPaths.add(d);
    }

    expect(distinctPaths.size).toBe(37);
  });

  it("rewinds all 44 Kano LGAs to clockwise and produces 44 distinct bounded shapes", () => {
    const raw = loadGeoJson("states/kano.geojson");
    expect(raw.features).toHaveLength(44);

    const rewound = rewindGeoJsonForD3(raw);
    const width = 780;
    const height = 560;
    const projection = geoMercator().fitExtent(
      [
        [18, 18],
        [width - 18, height - 18],
      ],
      rewound
    );
    const pathGenerator = geoPath(projection);

    const distinctPaths = new Set<string>();
    for (const feature of rewound.features) {
      for (const ring of getExteriorRings(feature.geometry)) {
        expect(isClockwiseRing(ring)).toBe(true);
      }
      expect(geoArea(feature)).toBeLessThan(0.01);

      const [[x0, y0], [x1, y1]] = pathGenerator.bounds(feature);
      expect(x1 - x0).toBeGreaterThan(2);
      expect(y1 - y0).toBeGreaterThan(2);
      expect(x1 - x0).toBeLessThan(width * 0.5);
      expect(y1 - y0).toBeLessThan(height * 0.5);

      const d = pathGenerator(feature) ?? "";
      expect(d.length).toBeGreaterThan(10);
      distinctPaths.add(d);
    }

    expect(distinctPaths.size).toBe(44);
  });

  it("keeps interior holes counter-clockwise for d3-geo", () => {
    const raw = loadGeoJson("states/niger.geojson");
    const rewound = rewindGeoJsonForD3(raw);
    const holes = rewound.features.flatMap((f) => getHoleRings(f.geometry));
    expect(holes.length).toBeGreaterThan(0);
    for (const hole of holes) {
      expect(isClockwiseRing(hole)).toBe(false);
    }
    for (const feature of rewound.features) {
      expect(geoArea(feature)).toBeLessThan(0.02);
    }
  });
});
