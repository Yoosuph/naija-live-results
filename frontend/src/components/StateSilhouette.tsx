"use client";

import { useEffect, useMemo, useState } from "react";
import { geoMercator, geoPath } from "d3-geo";
import type { FeatureCollection, Geometry } from "geojson";
import { rewindGeoJsonForD3 } from "@/lib/geo";
import type { GeoFeatureProperties } from "@/lib/types";

let statesFcCache: FeatureCollection<Geometry, GeoFeatureProperties> | null = null;

export function StateSilhouette({ stateSlug }: { stateSlug: string }) {
  const [fc, setFc] = useState<FeatureCollection<Geometry, GeoFeatureProperties> | null>(
    statesFcCache
  );

  useEffect(() => {
    if (statesFcCache) {
      setFc(statesFcCache);
      return;
    }
    let cancelled = false;
    fetch("/geo/nigeria-states.geojson")
      .then((r) => (r.ok ? r.json() : null))
      .then((raw: FeatureCollection<Geometry, GeoFeatureProperties> | null) => {
        if (cancelled || !raw) return;
        const rewound = rewindGeoJsonForD3(raw);
        statesFcCache = rewound;
        setFc(rewound);
      })
      .catch(() => {
        // optional silhouette
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const pathD = useMemo(() => {
    if (!fc) return null;
    const feature = fc.features.find((f) => f.properties.slug === stateSlug);
    if (!feature) return null;
    const singleFc: FeatureCollection<Geometry, GeoFeatureProperties> = {
      type: "FeatureCollection",
      features: [feature],
    };
    const projection = geoMercator().fitExtent(
      [
        [4, 4],
        [60, 60],
      ],
      singleFc
    );
    return geoPath(projection)(feature) ?? null;
  }, [fc, stateSlug]);

  if (!pathD) {
    return <div className="h-14" aria-hidden="true" />;
  }

  return (
    <div className="flex justify-center mb-1" aria-hidden="true">
      <svg viewBox="0 0 64 64" className="w-14 h-14 block">
        <path d={pathD} fill="#333333" />
      </svg>
    </div>
  );
}
