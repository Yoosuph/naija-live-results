// Jigawa map data from /public: 27 LGA outlines (geoBoundaries) and polling-unit points (GRID3/INEC).

import type { FeatureCollection, Geometry } from "geojson";
import { rewindGeoJsonForD3 } from "@/lib/geo";

export interface LgaProps {
  name: string;
  slug: string;
}

export interface PuPoint {
  code: string;
  name: string;
  lat: number;
  lon: number;
}

type PuRow = [string, string, string, number | null, number | null, string, string];

let shapes: Promise<FeatureCollection<Geometry, LgaProps>> | null = null;
const points = new Map<string, Promise<PuPoint[]>>();

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  return (await res.json()) as T;
}

/** The 27 LGA outlines, rewound for d3-geo. `properties.slug` is the LGA slug. */
export function loadLgaShapes(): Promise<FeatureCollection<Geometry, LgaProps>> {
  if (!shapes) {
    shapes = getJson<FeatureCollection<Geometry, LgaProps>>("/geo/states/jigawa.geojson")
      .then((fc) => rewindGeoJsonForD3(fc))
      .catch((err) => {
        shapes = null;
        throw err;
      });
  }
  return shapes;
}

function loadLgaPoints(slug: string): Promise<PuPoint[]> {
  let pending = points.get(slug);
  if (!pending) {
    pending = getJson<{ rows: PuRow[] }>(`/geo/pus/jigawa/${slug}.json`)
      .then((body) =>
        body.rows.flatMap(([code, name, , lat, lon]) =>
          typeof lat === "number" && typeof lon === "number" && Number.isFinite(lat) && Number.isFinite(lon)
            ? [{ code, name, lat, lon }]
            : []
        )
      )
      .catch((err) => {
        points.delete(slug);
        throw err;
      });
    points.set(slug, pending);
  }
  return pending;
}

/** Polling-unit points for the given LGAs; units with no known coordinates are skipped. */
export async function loadPuPoints(lgaSlugs: string[]): Promise<PuPoint[]> {
  const perLga = await Promise.all(lgaSlugs.map(loadLgaPoints));
  return perLga.flat();
}
