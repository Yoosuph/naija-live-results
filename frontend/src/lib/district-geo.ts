import type { GeoProjection } from "d3-geo";
import type { Feature, Geometry, Position } from "geojson";
import type { GeoFeatureProperties, LgaConstituencyRef } from "./types";

function quantizePoint(pt: Position): string {
  const lon = Math.round((pt[0] ?? 0) * 10_000);
  const lat = Math.round((pt[1] ?? 0) * 10_000);
  return `${lon},${lat}`;
}

function makeEdgeKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export interface ConstituencyBoundaryPaths {
  /** SVG path string for all inter-constituency and outer state boundaries. */
  outerBoundaryPath: string;
  /** Map from constituency slug -> SVG path string for its dissolved outer outline. */
  byDistrictPath: Record<string, string>;
}

/**
 * Group LGAs into constituency keys for boundary extraction and map colouring.
 * If an LGA is split at the ward level across multiple constituencies, it keeps its
 * own split key (`split:<lgaSlug>`) so its outer LGA border stays distinct.
 */
export function buildLgaDistrictGroupMap(
  lgaConstituencies: Record<string, LgaConstituencyRef[]>
): Map<string, string> {
  const map = new Map<string, string>();
  for (const [lgaSlug, refs] of Object.entries(lgaConstituencies)) {
    if (refs.length === 1 && refs[0]) {
      map.set(lgaSlug, refs[0].slug);
    } else if (refs.length > 1) {
      map.set(lgaSlug, `split:${lgaSlug}`);
    }
  }
  return map;
}

/**
 * District base maps (geo/districts/<office>/<state>.geojson) replace a split LGA with one
 * piece per constituency, built from ward polygons. Each piece carries `lga_slug` and
 * `district_slug`; this resolves the constituency refs and group key for every feature.
 */
export function resolveFeatureDistricts(
  props: GeoFeatureProperties,
  lgaConstituencies: Record<string, LgaConstituencyRef[]>
): { lgaSlug: string | null; refs: LgaConstituencyRef[] } {
  if (props.district_slug && props.lga_slug) {
    const refs = (lgaConstituencies[props.lga_slug] ?? []).filter(
      (r) => r.slug === props.district_slug
    );
    return { lgaSlug: props.lga_slug, refs };
  }
  return { lgaSlug: props.slug, refs: props.slug ? lgaConstituencies[props.slug] ?? [] : [] };
}

export function buildFeatureDistrictGroupMap(
  features: Array<Feature<Geometry, GeoFeatureProperties>>,
  lgaConstituencies: Record<string, LgaConstituencyRef[]>
): Map<string, string> {
  const base = buildLgaDistrictGroupMap(lgaConstituencies);
  for (const feat of features) {
    const props = feat.properties;
    if (props?.slug && props.district_slug) base.set(props.slug, props.district_slug);
  }
  return base;
}

/**
 * Compute dissolved constituency boundary SVG paths from shared-vertex LGA polygons.
 * Shared edges between two LGAs in the SAME constituency cancel out; edges between
 * different constituencies or on the outer state border remain.
 */
export function computeConstituencyBoundaryPaths(
  features: Array<Feature<Geometry, GeoFeatureProperties>>,
  lgaToGroup: Map<string, string>,
  projection: GeoProjection
): ConstituencyBoundaryPaths {
  interface EdgeRecord {
    p1: [number, number];
    p2: [number, number];
    groups: string[];
  }

  const edges = new Map<string, EdgeRecord>();

  const addRing = (ring: Position[], groupKey: string) => {
    for (let i = 0; i < ring.length - 1; i++) {
      const a = ring[i];
      const b = ring[i + 1];
      if (!a || !b) continue;
      const qa = quantizePoint(a);
      const qb = quantizePoint(b);
      if (qa === qb) continue;
      const key = makeEdgeKey(qa, qb);
      const existing = edges.get(key);
      if (existing) {
        existing.groups.push(groupKey);
      } else {
        edges.set(key, {
          p1: [a[0] ?? 0, a[1] ?? 0],
          p2: [b[0] ?? 0, b[1] ?? 0],
          groups: [groupKey],
        });
      }
    }
  };

  for (let idx = 0; idx < features.length; idx++) {
    const feat = features[idx];
    if (!feat?.geometry) continue;
    const slug = feat.properties?.slug ?? `unknown-${idx}`;
    const groupKey = lgaToGroup.get(slug) ?? `unassigned:${slug}`;
    const geom = feat.geometry;
    if (geom.type === "Polygon") {
      for (const ring of geom.coordinates) {
        addRing(ring, groupKey);
      }
    } else if (geom.type === "MultiPolygon") {
      for (const poly of geom.coordinates) {
        for (const ring of poly) {
          addRing(ring, groupKey);
        }
      }
    }
  }

  const outerSegments: string[] = [];
  const districtSegments: Record<string, string[]> = {};

  for (const rec of edges.values()) {
    // If an edge is shared by exactly 2 LGAs in the SAME group, it is an internal LGA border
    if (rec.groups.length === 2 && rec.groups[0] === rec.groups[1]) {
      continue;
    }
    const c1 = projection(rec.p1);
    const c2 = projection(rec.p2);
    if (!c1 || !c2) continue;
    const [x1, y1] = c1;
    const [x2, y2] = c2;
    if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) {
      continue;
    }
    const seg = `M${x1.toFixed(1)},${y1.toFixed(1)}L${x2.toFixed(1)},${y2.toFixed(1)}`;
    outerSegments.push(seg);

    const uniqueGroups = new Set(rec.groups);
    for (const grp of uniqueGroups) {
      if (!grp.startsWith("split:") && !grp.startsWith("unassigned:")) {
        if (!districtSegments[grp]) districtSegments[grp] = [];
        districtSegments[grp].push(seg);
      }
    }
  }

  const byDistrictPath: Record<string, string> = {};
  for (const [grp, segs] of Object.entries(districtSegments)) {
    byDistrictPath[grp] = segs.join("");
  }

  return {
    outerBoundaryPath: outerSegments.join(""),
    byDistrictPath,
  };
}
