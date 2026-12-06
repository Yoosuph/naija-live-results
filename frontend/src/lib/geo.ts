import type {
  Feature,
  FeatureCollection,
  Geometry,
  GeometryCollection,
  Position,
} from "geojson";

/**
 * Compute the signed planar area (shoelace formula) of a GeoJSON ring in lon/lat degrees.
 * Positive values indicate counter-clockwise (RFC 7946 exterior),
 * negative values indicate clockwise (d3-geo spherical exterior).
 */
export function ringSignedArea(ring: Position[]): number {
  if (ring.length < 3) return 0;
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const p1 = ring[j];
    const p2 = ring[i];
    if (!p1 || !p2) continue;
    const x1 = p1[0] ?? 0;
    const y1 = p1[1] ?? 0;
    const x2 = p2[0] ?? 0;
    const y2 = p2[1] ?? 0;
    area += x1 * y2 - x2 * y1;
  }
  return area / 2;
}

/**
 * Return true if the ring is oriented clockwise in lon/lat coordinates
 * (negative signed planar area, as required by d3-geo for exterior rings).
 */
export function isClockwiseRing(ring: Position[]): boolean {
  return ringSignedArea(ring) < 0;
}

/**
 * Return a ring oriented in the requested direction (clockwise=true for exterior rings,
 * clockwise=false for interior holes) as expected by d3-geo.
 */
export function rewindRing(ring: Position[], clockwise: boolean): Position[] {
  if (ring.length < 3) return ring;
  const currentlyClockwise = isClockwiseRing(ring);
  return currentlyClockwise === clockwise ? ring : [...ring].reverse();
}

function rewindPolygonRings(rings: Position[][]): Position[][] {
  return rings.map((ring, idx) => rewindRing(ring, idx === 0));
}

/**
 * Rewind a GeoJSON Geometry so exterior rings are clockwise and holes are counter-clockwise,
 * matching d3-geo's spherical winding convention.
 */
export function rewindGeometry<G extends Geometry>(geometry: G): G {
  if (geometry.type === "Polygon") {
    return {
      ...geometry,
      coordinates: rewindPolygonRings(geometry.coordinates),
    };
  }
  if (geometry.type === "MultiPolygon") {
    return {
      ...geometry,
      coordinates: geometry.coordinates.map((poly) => rewindPolygonRings(poly)),
    };
  }
  if (geometry.type === "GeometryCollection") {
    const gc: GeometryCollection = {
      ...geometry,
      geometries: geometry.geometries.map((child) => rewindGeometry(child)),
    };
    return gc as G;
  }
  return geometry;
}

/**
 * Rewind all features in a GeoJSON FeatureCollection from RFC 7946 winding
 * (CCW exterior, CW holes) to d3-geo winding (CW exterior, CCW holes).
 */
export function rewindGeoJsonForD3<P>(
  fc: FeatureCollection<Geometry, P>
): FeatureCollection<Geometry, P> {
  return {
    ...fc,
    features: fc.features.map(
      (feature): Feature<Geometry, P> => ({
        ...feature,
        geometry: feature.geometry ? rewindGeometry(feature.geometry) : feature.geometry,
      })
    ),
  };
}
