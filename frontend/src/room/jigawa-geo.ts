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

type PuRow = [
  string,
  string,
  string,
  number | null,
  number | null,
  string,
  string,
];

let shapes: Promise<FeatureCollection<Geometry, LgaProps>> | null = null;
const entries = new Map<string, Promise<PuEntry[]>>();

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  return (await res.json()) as T;
}

/** The 27 LGA outlines, rewound for d3-geo. `properties.slug` is the LGA slug. */
export function loadLgaShapes(): Promise<
  FeatureCollection<Geometry, LgaProps>
> {
  if (!shapes) {
    shapes = getJson<FeatureCollection<Geometry, LgaProps>>(
      "/geo/states/jigawa.geojson",
    )
      .then((fc) => rewindGeoJsonForD3(fc))
      .catch((err) => {
        shapes = null;
        throw err;
      });
  }
  return shapes;
}

export interface WardProps {
  name: string;
  slug: string;
  /** INEC ward code, e.g. "17/06/01". */
  inec_code: string;
}

const wardShapes = new Map<
  string,
  Promise<FeatureCollection<Geometry, WardProps>>
>();

/** One LGA's ward outlines, rewound for d3-geo. `properties.inec_code` is the ward code. */
export function loadWardShapes(
  lgaSlug: string,
): Promise<FeatureCollection<Geometry, WardProps>> {
  let entry = wardShapes.get(lgaSlug);
  if (!entry) {
    entry = getJson<FeatureCollection<Geometry, WardProps>>(
      `/geo/wards/jigawa/${lgaSlug}.geojson`,
    )
      .then((fc) => rewindGeoJsonForD3(fc))
      .catch((err) => {
        wardShapes.delete(lgaSlug);
        throw err;
      });
    wardShapes.set(lgaSlug, entry);
  }
  return entry;
}

/** Every polling unit of an LGA, with or without coordinates. */
export interface PuEntry {
  code: string;
  name: string;
  lgaSlug: string;
  lat: number | null;
  lon: number | null;
}

function loadLgaEntries(slug: string): Promise<PuEntry[]> {
  let pending = entries.get(slug);
  if (!pending) {
    pending = getJson<{ rows: PuRow[] }>(`/geo/pus/jigawa/${slug}.json`)
      .then((body) =>
        body.rows.map(([code, name, , lat, lon]) => ({
          code,
          name,
          lgaSlug: slug,
          lat: typeof lat === "number" && Number.isFinite(lat) ? lat : null,
          lon: typeof lon === "number" && Number.isFinite(lon) ? lon : null,
        })),
      )
      .catch((err) => {
        entries.delete(slug);
        throw err;
      });
    entries.set(slug, pending);
  }
  return pending;
}

/** The polling-unit directory (names and codes) for the given LGAs. */
export async function loadPuDirectory(lgaSlugs: string[]): Promise<PuEntry[]> {
  const perLga = await Promise.all(lgaSlugs.map(loadLgaEntries));
  return perLga.flat();
}

/** Polling-unit points for the given LGAs; units with no known coordinates are skipped. */
export async function loadPuPoints(lgaSlugs: string[]): Promise<PuPoint[]> {
  const all = await loadPuDirectory(lgaSlugs);
  return all.flatMap((e) =>
    e.lat !== null && e.lon !== null
      ? [{ code: e.code, name: e.name, lat: e.lat, lon: e.lon }]
      : [],
  );
}
