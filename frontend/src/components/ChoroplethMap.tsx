"use client";

import { useEffect, useMemo, useState } from "react";
import { geoMercator, geoPath } from "d3-geo";
import type { FeatureCollection, Geometry } from "geojson";
import {
  NO_RESULTS_FILL,
  getUnitFillColor,
  resolvePartyColors,
} from "@/lib/colors";
import { callStatusLabel, formatNumber, formatPct } from "@/lib/format";
import { rewindGeoJsonForD3 } from "@/lib/geo";
import type {
  GeoFeatureProperties,
  PartyMeta,
  PresidentialRuleCandidate,
  UnitResult,
} from "@/lib/types";
import { CallStatusText } from "./StatusBadges";

interface ChoroplethMapProps {
  title: string;
  geojsonUrl: string;
  units: UnitResult[];
  onSelectUnit: (slug: string) => void;
  unitKindLabel?: "State" | "LGA";
  highlight25Candidate?: PresidentialRuleCandidate | null;
  onClearHighlight25?: () => void;
  partiesMap?: Record<string, PartyMeta>;
  width?: number;
  height?: number;
}

const geoCache = new Map<string, FeatureCollection<Geometry, GeoFeatureProperties>>();

type TableSortField = "name" | "leader_pct" | "margin_pct" | "reporting_pct" | "valid_votes";

export function ChoroplethMap({
  title,
  geojsonUrl,
  units,
  onSelectUnit,
  unitKindLabel = "State",
  highlight25Candidate = null,
  onClearHighlight25,
  partiesMap,
  width = 820,
  height = 580,
}: ChoroplethMapProps) {
  const [geoData, setGeoData] = useState<FeatureCollection<Geometry, GeoFeatureProperties> | null>(
    () => geoCache.get(geojsonUrl) ?? null
  );
  const [geoError, setGeoError] = useState<string | null>(null);
  const [hoveredSlug, setHoveredSlug] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"map" | "table">("map");
  const [sortField, setSortField] = useState<TableSortField>("name");
  const [sortAsc, setSortAsc] = useState<boolean>(true);

  useEffect(() => {
    let cancelled = false;
    setHoveredSlug(null);
    const cached = geoCache.get(geojsonUrl);
    if (cached) {
      setGeoData(cached);
      setGeoError(null);
      return;
    }

    fetch(geojsonUrl)
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load map geometry (${res.status})`);
        return res.json() as Promise<FeatureCollection<Geometry, GeoFeatureProperties>>;
      })
      .then((fc) => {
        if (cancelled) return;
        const rewound = rewindGeoJsonForD3(fc);
        geoCache.set(geojsonUrl, rewound);
        setGeoData(rewound);
        setGeoError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setGeoError(err instanceof Error ? err.message : "Unable to load map boundaries");
      });

    return () => {
      cancelled = true;
    };
  }, [geojsonUrl]);

  const unitBySlug = useMemo(() => {
    const map = new Map<string, UnitResult>();
    for (const u of units) {
      map.set(u.slug, u);
    }
    return map;
  }, [units]);

  const qualifying25Set = useMemo(() => {
    if (!highlight25Candidate) return null;
    return new Set(highlight25Candidate.states_25pct_slugs);
  }, [highlight25Candidate]);

  const paths = useMemo(() => {
    if (!geoData) return [];
    const projection = geoMercator().fitExtent(
      [
        [14, 14],
        [width - 14, height - 14],
      ],
      geoData
    );
    const pathGenerator = geoPath(projection);

    return geoData.features.map((feature) => {
      const props = feature.properties;
      const slug = props.slug;
      const unit = unitBySlug.get(slug);
      const d = pathGenerator(feature) ?? "";
      const centroid = pathGenerator.centroid(feature);
      return {
        slug,
        name: unit?.name ?? props.name,
        d,
        centroid,
        unit,
      };
    });
  }, [geoData, unitBySlug, width, height]);

  const activeParties = useMemo(() => {
    const seen = new Map<string, { party: string; color: string; tint: string }>();
    for (const u of units) {
      if (u.leader_party && u.call_status !== "no_results") {
        if (!seen.has(u.leader_party)) {
          const resolved = resolvePartyColors(
            u.leader_party,
            partiesMap,
            u.leader_color,
            u.leader_tint
          );
          seen.set(u.leader_party, {
            party: u.leader_party,
            color: resolved.color,
            tint: resolved.tint,
          });
        }
      }
    }
    return Array.from(seen.values());
  }, [units, partiesMap]);

  const hoveredPath = hoveredSlug ? paths.find((p) => p.slug === hoveredSlug) ?? null : null;
  const hoveredUnit = hoveredSlug ? unitBySlug.get(hoveredSlug) ?? null : null;
  const hoveredFeatureName = hoveredPath?.name ?? hoveredUnit?.name ?? "";

  const hoveredPartyRows = useMemo(() => {
    if (!hoveredUnit || hoveredUnit.call_status === "no_results" || hoveredUnit.valid_votes <= 0) {
      return [];
    }
    const entries = Object.entries(hoveredUnit.votes_by_party ?? {})
      .filter(([, votes]) => votes > 0)
      .sort((a, b) => b[1] - a[1]);

    if (entries.length === 0 && hoveredUnit.leader_party) {
      const resolved = resolvePartyColors(
        hoveredUnit.leader_party,
        partiesMap,
        hoveredUnit.leader_color,
        hoveredUnit.leader_tint
      );
      return [
        {
          party: hoveredUnit.leader_party,
          pct: hoveredUnit.leader_pct,
          color: resolved.color,
        },
      ];
    }

    return entries.slice(0, 3).map(([party, votes]) => {
      const resolved = resolvePartyColors(party, partiesMap);
      return {
        party,
        pct: (votes / hoveredUnit.valid_votes) * 100,
        color: resolved.color,
      };
    });
  }, [hoveredUnit, partiesMap]);

  const sortedUnits = useMemo(() => {
    const copy = [...units];
    copy.sort((a, b) => {
      let cmp = 0;
      if (sortField === "name") {
        cmp = a.name.localeCompare(b.name);
      } else {
        cmp = (a[sortField] ?? 0) - (b[sortField] ?? 0);
      }
      return sortAsc ? cmp : -cmp;
    });
    return copy;
  }, [units, sortField, sortAsc]);

  function handleSort(field: TableSortField) {
    if (sortField === field) {
      setSortAsc((prev) => !prev);
    } else {
      setSortField(field);
      setSortAsc(field === "name");
    }
  }

  return (
    <section aria-label={title}>
      <div className="dotted-line pb-1 mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-[19.6px] font-bold text-[#333333]">{title}</h3>
          {highlight25Candidate && (
            <p className="text-[12px] text-[#666666] mt-0.5">
              Showing ≥25% threshold for{" "}
              <strong className="text-[#333333]">
                {highlight25Candidate.name} ({highlight25Candidate.party})
              </strong>{" "}
              ({highlight25Candidate.states_25pct_count} of 37 units).{" "}
              {onClearHighlight25 && (
                <button
                  type="button"
                  onClick={onClearHighlight25}
                  className="text-[#4774CC] hover:underline cursor-pointer ml-1"
                >
                  Clear highlight
                </button>
              )}
            </p>
          )}
        </div>

        <div role="tablist" aria-label="Results display mode" className="flex items-center gap-3 text-[13px]">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "map"}
            onClick={() => setViewMode("map")}
            className={`cursor-pointer ${
              viewMode === "map"
                ? "font-bold text-[#333333] underline underline-offset-4"
                : "text-[#4774CC] hover:underline"
            }`}
          >
            Map
          </button>
          <span className="text-[#CCCCCC]" aria-hidden="true">|</span>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "table"}
            onClick={() => setViewMode("table")}
            className={`cursor-pointer ${
              viewMode === "table"
                ? "font-bold text-[#333333] underline underline-offset-4"
                : "text-[#4774CC] hover:underline"
            }`}
          >
            Accessible table ({units.length})
          </button>
        </div>
      </div>

      {viewMode === "map" ? (
        <div className="flex flex-col md:flex-row md:items-center gap-5">
          {/* Map SVG container */}
          <div className="relative flex-1 min-w-0 bg-white">
            {geoError ? (
              <div className="p-6 text-center text-[13px] text-[#B5443B] border border-[#EEEEEE]">
                {geoError}
              </div>
            ) : !geoData ? (
              <div className="h-[340px] sm:h-[460px] flex items-center justify-center text-[13px] text-[#787878]">
                Loading boundary geometry…
              </div>
            ) : (
              <svg
                viewBox={`0 0 ${width} ${height}`}
                className="w-full h-auto block select-none"
                role="img"
                aria-label={`${title}. Interactive choropleth map. Use Tab and Enter to open a ${unitKindLabel}.`}
              >
                <defs>
                  <pattern
                    id="hatch-too-early"
                    width="6"
                    height="6"
                    patternTransform="rotate(45 0 0)"
                    patternUnits="userSpaceOnUse"
                  >
                    <line
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="6"
                      stroke="#999999"
                      strokeWidth="1.2"
                      strokeOpacity="0.65"
                    />
                  </pattern>
                </defs>

                <g>
                  {paths.map((item) => {
                    const u = item.unit;

                    let fill = NO_RESULTS_FILL;
                    let showHatch = false;

                    if (qualifying25Set && highlight25Candidate) {
                      const has25 = qualifying25Set.has(item.slug);
                      if (!u || u.call_status === "no_results") {
                        fill = NO_RESULTS_FILL;
                      } else if (has25) {
                        fill = resolvePartyColors(
                          highlight25Candidate.party,
                          partiesMap,
                          highlight25Candidate.party_color,
                          highlight25Candidate.party_tint
                        ).color;
                      } else {
                        fill = "#EFEFEF";
                      }
                    } else if (u) {
                      const resolved = resolvePartyColors(
                        u.leader_party,
                        partiesMap,
                        u.leader_color,
                        u.leader_tint
                      );
                      fill = getUnitFillColor({
                        leaderColor: u.leader_party ? resolved.color : null,
                        leaderTint: u.leader_party ? resolved.tint : null,
                        callStatus: u.call_status,
                      });
                      showHatch = u.call_status === "too_early_to_call";
                    }

                    const ariaDesc = u
                      ? `${item.name}: ${
                          u.call_status === "no_results"
                            ? "No results yet"
                            : `${u.leader_party ?? "Leader"} ${formatPct(u.leader_pct)}, margin ${formatPct(u.margin_pct)}, ${formatPct(u.reporting_pct, 0)} in, ${callStatusLabel(u.call_status)}`
                        }. Press Enter to inspect.`
                      : `${item.name}. Press Enter to inspect.`;

                    return (
                      <g key={item.slug}>
                        <path
                          d={item.d}
                          data-unit-slug={item.slug}
                          fill={fill}
                          stroke="#FFFFFF"
                          strokeWidth={1}
                          tabIndex={0}
                          role="button"
                          aria-label={ariaDesc}
                          className="cursor-pointer focus:outline-none"
                          onMouseEnter={() => setHoveredSlug(item.slug)}
                          onMouseLeave={() => setHoveredSlug((cur) => (cur === item.slug ? null : cur))}
                          onFocus={() => setHoveredSlug(item.slug)}
                          onBlur={() => setHoveredSlug((cur) => (cur === item.slug ? null : cur))}
                          onClick={() => onSelectUnit(item.slug)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onSelectUnit(item.slug);
                            }
                          }}
                        />
                        {showHatch && (
                          <path
                            d={item.d}
                            fill="url(#hatch-too-early)"
                            pointerEvents="none"
                            stroke="#FFFFFF"
                            strokeWidth={1}
                          />
                        )}
                      </g>
                    );
                  })}
                </g>

                {/* Crisp 1.5px #333333 outline on hovered/focused unit */}
                {hoveredPath && (
                  <path
                    d={hoveredPath.d}
                    fill="none"
                    stroke="#333333"
                    strokeWidth={1.5}
                    pointerEvents="none"
                  />
                )}

                {/* Subtle FCT / small-state labels */}
                {unitKindLabel === "State" &&
                  paths.map((item) => {
                    if (
                      !["lagos", "fct", "abia", "anambra", "imo", "ebonyi", "ekiti"].includes(
                        item.slug
                      ) &&
                      hoveredSlug !== item.slug
                    ) {
                      return null;
                    }
                    const [cx, cy] = item.centroid;
                    if (Number.isNaN(cx) || Number.isNaN(cy)) return null;
                    return (
                      <text
                        key={`lbl-${item.slug}`}
                        x={cx}
                        y={cy}
                        textAnchor="middle"
                        dominantBaseline="central"
                        pointerEvents="none"
                        className="text-[9px] font-bold fill-[#333333]"
                        style={{
                          paintOrder: "stroke",
                          stroke: "#FFFFFF",
                          strokeWidth: 2.5,
                          strokeLinejoin: "round",
                        }}
                      >
                        {item.slug === "fct" ? "FCT" : item.name}
                      </text>
                    );
                  })}
              </svg>
            )}

            {/* Newsroom white tooltip with 1px #CCCCCC border */}
            {hoveredSlug && (
              <div
                role="status"
                aria-live="polite"
                className="sm:absolute sm:top-2 sm:right-2 mt-2 sm:mt-0 w-full sm:w-56 bg-white border border-[#CCCCCC] p-3 text-[#333333] pointer-events-none z-10"
              >
                <p className="text-[11px] font-bold uppercase tracking-[0.04em] text-[#333333] border-b border-[#EEEEEE] pb-1 mb-1.5">
                  {hoveredFeatureName}
                </p>

                {hoveredUnit && hoveredUnit.call_status !== "no_results" ? (
                  <div className="space-y-1 text-[12px]">
                    {hoveredPartyRows.map((row) => (
                      <div key={row.party} className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2.5 h-2.5 shrink-0"
                            style={{ backgroundColor: row.color }}
                          />
                          <span className="text-[#333333] truncate">{row.party}</span>
                        </span>
                        <span className="tabular-nums font-semibold text-[#333333]">
                          {formatPct(row.pct)}
                        </span>
                      </div>
                    ))}

                    <div className="flex items-center justify-between gap-2 pt-1.5 mt-1.5 border-t border-[#EEEEEE] text-[11px] text-[#666666]">
                      <span>Registered voters</span>
                      <span className="tabular-nums">
                        {formatNumber(hoveredUnit.registered_voters)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] italic text-[#999999]">
                      <span>{formatPct(hoveredUnit.reporting_pct, 0)} in</span>
                      <span className="not-italic text-[#666666]">
                        {callStatusLabel(hoveredUnit.call_status)}
                      </span>
                    </div>

                    {highlight25Candidate && (
                      <div className="pt-1 border-t border-[#EEEEEE] text-[11px] text-[#333333]">
                        {qualifying25Set?.has(hoveredSlug)
                          ? `✓ ${highlight25Candidate.party} ≥25%`
                          : `${highlight25Candidate.party} <25%`}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-[11px] text-[#787878]">No results collated yet</p>
                )}
              </div>
            )}
          </div>

          {/* Vertical square-swatch legend to the right on desktop, under on mobile */}
          <aside
            aria-label="Map legend"
            className="md:w-44 shrink-0 text-[12px] text-[#666666] space-y-2.5"
          >
            {highlight25Candidate ? (
              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-[0.04em] text-[#333333]">
                  25% Rule ({highlight25Candidate.party})
                </p>
                <div className="flex items-center gap-2">
                  <span
                    className="w-3 h-3 shrink-0"
                    style={{
                      backgroundColor: resolvePartyColors(
                        highlight25Candidate.party,
                        partiesMap,
                        highlight25Candidate.party_color,
                        highlight25Candidate.party_tint
                      ).color,
                    }}
                  />
                  <span>≥25% valid votes</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 shrink-0 bg-[#EFEFEF] border border-[#DDDDDD]" />
                  <span>&lt;25% valid votes</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 shrink-0 bg-[#E5E5E5]" />
                  <span>No results</span>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap md:flex-col gap-x-5 gap-y-2">
                  {activeParties.map((p) => (
                    <div key={p.party} className="flex items-center gap-2">
                      <span
                        className="w-3 h-3 shrink-0"
                        style={{ backgroundColor: p.tint }}
                        title={`${p.party} leading`}
                      />
                      <span
                        className="w-3 h-3 shrink-0"
                        style={{ backgroundColor: p.color }}
                        title={`${p.party} winner`}
                      />
                      <span className="text-[#333333] font-semibold">{p.party}</span>
                    </div>
                  ))}
                </div>

                <div className="pt-2 border-t border-[#EEEEEE] space-y-1.5 text-[11px] text-[#787878]">
                  <p>Light square = Leading · Solid = Winner</p>
                  <div className="flex items-center gap-2">
                    <span
                      className="w-3 h-3 shrink-0 border border-[#CCCCCC]"
                      style={{
                        backgroundColor: "#E5E5E5",
                        backgroundImage:
                          "repeating-linear-gradient(45deg, rgba(153,153,153,0.65) 0 1.5px, transparent 1.5px 4.5px)",
                      }}
                    />
                    <span>Too early (&lt;15% in)</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 shrink-0 bg-[#E5E5E5]" />
                    <span>No results</span>
                  </div>
                </div>
              </div>
            )}
          </aside>
        </div>
      ) : (
        /* Accessible Table Alternative */
        <div className="table-scroll overflow-x-auto">
          <table className="w-full text-left border-collapse text-[12.6px]">
            <thead>
              <tr className="border-b-2 border-[#EEEEEE] text-[11px] uppercase tracking-[0.05em] text-[#666666]">
                <th className="py-2 pr-3 font-normal">
                  <button
                    type="button"
                    onClick={() => handleSort("name")}
                    className="hover:text-[#000000] cursor-pointer uppercase"
                  >
                    {unitKindLabel} {sortField === "name" ? (sortAsc ? "▲" : "▼") : ""}
                  </button>
                </th>
                <th className="py-2 px-2 font-normal text-right">% in</th>
                <th className="py-2 px-3 font-normal">Leader</th>
                <th className="py-2 px-3 text-right font-normal">
                  <button
                    type="button"
                    onClick={() => handleSort("leader_pct")}
                    className="hover:text-[#000000] cursor-pointer uppercase"
                  >
                    Lead % {sortField === "leader_pct" ? (sortAsc ? "▲" : "▼") : ""}
                  </button>
                </th>
                <th className="py-2 px-3 text-right font-normal">
                  <button
                    type="button"
                    onClick={() => handleSort("margin_pct")}
                    className="hover:text-[#000000] cursor-pointer uppercase"
                  >
                    Margin {sortField === "margin_pct" ? (sortAsc ? "▲" : "▼") : ""}
                  </button>
                </th>
                <th className="py-2 px-3 text-right font-normal">
                  <button
                    type="button"
                    onClick={() => handleSort("valid_votes")}
                    className="hover:text-[#000000] cursor-pointer uppercase"
                  >
                    Votes {sortField === "valid_votes" ? (sortAsc ? "▲" : "▼") : ""}
                  </button>
                </th>
                <th className="py-2 pl-3 font-normal">Call</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEEEEE]">
              {sortedUnits.map((u) => {
                const resolved = resolvePartyColors(
                  u.leader_party,
                  partiesMap,
                  u.leader_color,
                  u.leader_tint
                );
                return (
                  <tr key={u.slug} className="hover:bg-[#F4F4F4]">
                    <td className="py-2 pr-3 font-semibold text-[#333333]">
                      <button
                        type="button"
                        onClick={() => onSelectUnit(u.slug)}
                        className="text-left text-[#4774CC] hover:underline cursor-pointer"
                      >
                        {u.name}
                      </button>
                    </td>
                    <td className="py-2 px-2 text-right text-[10px] text-[#999999] tabular-nums">
                      {formatPct(u.reporting_pct, 0)} in
                    </td>
                    <td className="py-2 px-3">
                      {u.leader_party ? (
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className="w-2.5 h-2.5 shrink-0"
                            style={{ backgroundColor: resolved.color }}
                          />
                          <span className="font-semibold text-[#333333]">{u.leader_party}</span>
                        </span>
                      ) : (
                        <span className="text-[#999999]">—</span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums text-[#333333]">
                      {u.call_status === "no_results" ? "—" : formatPct(u.leader_pct)}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums text-[#666666]">
                      {u.call_status === "no_results" ? "—" : `+${formatPct(u.margin_pct)}`}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums text-[#333333]">
                      {formatNumber(u.valid_votes)}
                    </td>
                    <td className="py-2 pl-3">
                      <CallStatusText status={u.call_status} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
