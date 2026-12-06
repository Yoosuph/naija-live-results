"use client";

import { useEffect, useMemo, useState } from "react";
import { geoMercator, geoPath } from "d3-geo";
import type { FeatureCollection, Geometry } from "geojson";
import { ArrowUpDown, Map as MapIcon, Table as TableIcon, ChevronRight } from "lucide-react";
import {
  MARGIN_LEGEND_STOPS,
  NO_RESULTS_FILL,
  getUnitFillColor,
  tintHexColor,
} from "@/lib/colors";
import { callStatusLabel, formatNumber, formatPct } from "@/lib/format";
import { rewindGeoJsonForD3 } from "@/lib/geo";
import type {
  GeoFeatureProperties,
  PresidentialRuleCandidate,
  UnitResult,
} from "@/lib/types";
import { CallStatusBadge, PartyChip } from "./StatusBadges";

interface ChoroplethMapProps {
  title: string;
  eyebrow: string;
  geojsonUrl: string;
  units: UnitResult[];
  onSelectUnit: (slug: string) => void;
  unitKindLabel?: "State" | "LGA";
  highlight25Candidate?: PresidentialRuleCandidate | null;
  width?: number;
  height?: number;
}

const geoCache = new Map<string, FeatureCollection<Geometry, GeoFeatureProperties>>();

type TableSortField = "name" | "leader_pct" | "margin_pct" | "reporting_pct" | "valid_votes";

export function ChoroplethMap({
  title,
  eyebrow,
  geojsonUrl,
  units,
  onSelectUnit,
  unitKindLabel = "State",
  highlight25Candidate = null,
  width = 780,
  height = 560,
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
        [18, 18],
        [width - 18, height - 18],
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
    const seen = new Map<string, { party: string; color: string }>();
    for (const u of units) {
      if (u.leader_party && u.call_status !== "no_results") {
        if (!seen.has(u.leader_party)) {
          seen.set(u.leader_party, { party: u.leader_party, color: u.leader_color });
        }
      }
    }
    return Array.from(seen.values());
  }, [units]);

  const hoveredPath = hoveredSlug ? paths.find((p) => p.slug === hoveredSlug) ?? null : null;
  const hoveredUnit = hoveredSlug ? unitBySlug.get(hoveredSlug) ?? null : null;
  const hoveredFeatureName = hoveredPath?.name ?? hoveredUnit?.name ?? "";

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
    <section className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="eyebrow text-[#E0221E]">{eyebrow}</p>
          <h2 className="text-lg sm:text-xl font-bold text-[#0E1F35] mt-0.5">{title}</h2>
          {highlight25Candidate && (
            <p className="text-xs text-slate-600 mt-0.5">
              Highlighting units where{" "}
              <span className="font-bold text-[#0E1F35]">
                {highlight25Candidate.name} ({highlight25Candidate.party})
              </span>{" "}
              has ≥25% of valid votes ({highlight25Candidate.states_25pct_count} of 37).
            </p>
          )}
        </div>

        <div
          role="tablist"
          aria-label="Results display mode"
          className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "map"}
            onClick={() => setViewMode("map")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              viewMode === "map"
                ? "bg-[#0E1F35] text-white shadow-xs"
                : "text-slate-600 hover:text-[#0E1F35]"
            }`}
          >
            <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
            Map
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "table"}
            onClick={() => setViewMode("table")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              viewMode === "table"
                ? "bg-[#0E1F35] text-white shadow-xs"
                : "text-slate-600 hover:text-[#0E1F35]"
            }`}
          >
            <TableIcon className="w-3.5 h-3.5" aria-hidden="true" />
            Accessible Table ({units.length})
          </button>
        </div>
      </div>

      {viewMode === "map" ? (
        <div className="p-4 sm:p-5">
          <div className="relative bg-[#F9F8FA] rounded-2xl border border-slate-200/80 overflow-hidden">
            {geoError ? (
              <div className="p-8 text-center text-sm text-red-700">{geoError}</div>
            ) : !geoData ? (
              <div className="h-[380px] sm:h-[460px] flex items-center justify-center text-sm text-slate-500">
                Loading boundary geometry…
              </div>
            ) : (
              <svg
                viewBox={`0 0 ${width} ${height}`}
                className="w-full h-auto max-h-[540px] block select-none"
                role="img"
                aria-label={`${title}. Interactive choropleth map. Use Tab and Enter to open a ${unitKindLabel}.`}
              >
                <defs>
                  <pattern
                    id="hatch-too-early"
                    width="8"
                    height="8"
                    patternTransform="rotate(45 0 0)"
                    patternUnits="userSpaceOnUse"
                  >
                    <line
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="8"
                      stroke="#0E1F35"
                      strokeWidth="2"
                      strokeOpacity="0.32"
                    />
                  </pattern>
                </defs>

                <g>
                  {paths.map((item) => {
                    const u = item.unit;
                    const isHovered = hoveredSlug === item.slug;

                    let fill = NO_RESULTS_FILL;
                    let showHatch = false;
                    let strokeColor = "#FFFFFF";
                    let strokeWidth = 1.1;

                    if (qualifying25Set && highlight25Candidate) {
                      const has25 = qualifying25Set.has(item.slug);
                      if (!u || u.call_status === "no_results") {
                        fill = NO_RESULTS_FILL;
                      } else if (has25) {
                        fill = highlight25Candidate.party_color;
                        strokeColor = "#0E1F35";
                        strokeWidth = 1.5;
                      } else {
                        fill = "#E2E8F0";
                      }
                    } else if (u) {
                      fill = getUnitFillColor({
                        leaderColor: u.leader_color,
                        marginPct: u.margin_pct,
                        callStatus: u.call_status,
                      });
                      showHatch = u.call_status === "too_early_to_call";
                    }

                    if (isHovered) {
                      strokeColor = "#0E1F35";
                      strokeWidth = 2.4;
                    }

                    const ariaDesc = u
                      ? `${item.name}: ${
                          u.call_status === "no_results"
                            ? "No results yet"
                            : `${u.leader_party ?? "Leader"} ${formatPct(u.leader_pct)}, margin ${formatPct(u.margin_pct)}, ${formatPct(u.reporting_pct, 0)} reporting, ${callStatusLabel(u.call_status)}`
                        }. Press Enter to inspect.`
                      : `${item.name}. Press Enter to inspect.`;

                    return (
                      <g key={item.slug}>
                        <path
                          d={item.d}
                          data-unit-slug={item.slug}
                          fill={fill}
                          stroke={strokeColor}
                          strokeWidth={strokeWidth}
                          tabIndex={0}
                          role="button"
                          aria-label={ariaDesc}
                          className="cursor-pointer transition-opacity focus:outline-none focus-visible:stroke-[#E0221E] focus-visible:stroke-[3px]"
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
                            stroke="none"
                          />
                        )}
                      </g>
                    );
                  })}
                </g>

                {hoveredPath && (
                  <path
                    d={hoveredPath.d}
                    fill="none"
                    stroke="#0E1F35"
                    strokeWidth={2.5}
                    pointerEvents="none"
                  />
                )}

                {/* Highlight selected/hovered FCT or unit marker for small regions */}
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
                        className="text-[9px] font-bold fill-[#0E1F35]"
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

            {/* Hover / Focus Tooltip Card */}
            {hoveredSlug && (
              <div
                role="status"
                aria-live="polite"
                className="sm:absolute sm:top-3 sm:right-3 m-3 sm:m-0 sm:w-72 bg-[#0E1F35]/95 backdrop-blur-sm text-white rounded-2xl p-3.5 shadow-xl border border-white/15 pointer-events-none"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                      {unitKindLabel}
                    </p>
                    <p className="text-sm font-bold text-white">{hoveredFeatureName}</p>
                  </div>
                  {hoveredUnit && (
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-white/15 text-slate-100">
                      {formatPct(hoveredUnit.reporting_pct, 0)} in
                    </span>
                  )}
                </div>

                {hoveredUnit && hoveredUnit.call_status !== "no_results" ? (
                  <div className="mt-2.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-full"
                          style={{ backgroundColor: hoveredUnit.leader_color }}
                        />
                        <span className="font-semibold">
                          {hoveredUnit.leader_party ?? "Leader"}
                        </span>
                        <span className="text-slate-300 truncate max-w-[120px]">
                          {hoveredUnit.leader_name}
                        </span>
                      </span>
                      <span className="font-bold">{formatPct(hoveredUnit.leader_pct)}</span>
                    </div>
                    <div className="flex items-center justify-between text-slate-300">
                      <span>Votes / Margin</span>
                      <span>
                        {formatNumber(hoveredUnit.leader_votes)} (+
                        {formatPct(hoveredUnit.margin_pct)})
                      </span>
                    </div>
                    {highlight25Candidate && (
                      <div className="pt-1 border-t border-white/10 text-[11px]">
                        {qualifying25Set?.has(hoveredSlug) ? (
                          <span className="text-emerald-300 font-semibold">
                            ✓ {highlight25Candidate.party} ≥25% achieved
                          </span>
                        ) : (
                          <span className="text-amber-300 font-semibold">
                            Below 25% threshold for {highlight25Candidate.party}
                          </span>
                        )}
                      </div>
                    )}
                    <div className="pt-1 text-[11px] text-slate-300 flex items-center justify-between">
                      <span>{callStatusLabel(hoveredUnit.call_status)}</span>
                      <span className="text-white font-semibold">Click or Enter →</span>
                    </div>
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-slate-300">
                    No polling unit results collated yet. Press Enter to inspect details.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Always-visible Legend */}
          <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4 text-xs">
            {highlight25Candidate ? (
              <div className="flex flex-wrap items-center gap-4">
                <span className="font-semibold text-[#0E1F35]">
                  25% Threshold Layer ({highlight25Candidate.party}):
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-4 h-4 rounded border border-[#0E1F35]"
                    style={{ backgroundColor: highlight25Candidate.party_color }}
                  />
                  <span>≥25% valid votes</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-4 h-4 rounded bg-[#E2E8F0] border border-slate-300" />
                  <span>&lt;25% valid votes</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-4 h-4 rounded bg-[#CBD5E1] border border-slate-300" />
                  <span>No results</span>
                </span>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                {/* Party colours */}
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="font-semibold text-slate-600">Leader:</span>
                  {activeParties.map((p) => (
                    <span key={p.party} className="inline-flex items-center gap-1.5">
                      <span
                        className="w-3.5 h-3.5 rounded-sm border border-black/10"
                        style={{ backgroundColor: p.color }}
                      />
                      <span className="font-semibold text-[#0E1F35]">{p.party}</span>
                    </span>
                  ))}
                </div>

                {/* Margin shading intensity */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-slate-600 mr-1">Margin shade:</span>
                  {MARGIN_LEGEND_STOPS.map((stop) => (
                    <span key={stop.label} className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                      <span
                        className="w-3.5 h-3.5 rounded-sm border border-slate-300"
                        style={{
                          backgroundColor: tintHexColor(
                            activeParties[0]?.color ?? "#1F6FB2",
                            stop.intensity
                          ),
                        }}
                      />
                      <span>{stop.label}</span>
                    </span>
                  ))}
                </div>

                {/* Pattern + Grey */}
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-700">
                    <span
                      className="w-4 h-4 rounded-sm border border-slate-400"
                      style={{
                        backgroundImage:
                          "repeating-linear-gradient(45deg, rgba(14,31,53,0.35) 0 2px, #E2E8F0 2px 6px)",
                      }}
                    />
                    Too early (&lt;15% in)
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-700">
                    <span className="w-4 h-4 rounded-sm bg-[#CBD5E1] border border-slate-300" />
                    No results
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Accessible Table Alternative */
        <div className="p-4 sm:p-5">
          <div className="table-scroll overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 pr-3">
                    <button
                      type="button"
                      onClick={() => handleSort("name")}
                      className="inline-flex items-center gap-1 font-bold hover:text-[#0E1F35]"
                    >
                      {unitKindLabel}
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-2.5 px-3">Leader</th>
                  <th className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort("leader_pct")}
                      className="inline-flex items-center gap-1 font-bold hover:text-[#0E1F35]"
                    >
                      Lead %
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort("margin_pct")}
                      className="inline-flex items-center gap-1 font-bold hover:text-[#0E1F35]"
                    >
                      Margin
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort("valid_votes")}
                      className="inline-flex items-center gap-1 font-bold hover:text-[#0E1F35]"
                    >
                      Valid Votes
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort("reporting_pct")}
                      className="inline-flex items-center gap-1 font-bold hover:text-[#0E1F35]"
                    >
                      Reporting
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-2.5 pl-3">Call Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedUnits.map((u) => (
                  <tr key={u.slug} className="hover:bg-slate-50 transition-colors">
                    <td className="py-2.5 pr-3 font-semibold text-[#0E1F35]">
                      <button
                        type="button"
                        onClick={() => onSelectUnit(u.slug)}
                        className="inline-flex items-center gap-1 text-left hover:text-[#E0221E] underline-offset-2 hover:underline"
                      >
                        {u.name}
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                      </button>
                    </td>
                    <td className="py-2.5 px-3">
                      {u.leader_party ? (
                        <span className="inline-flex items-center gap-2">
                          <PartyChip party={u.leader_party} color={u.leader_color} size="xs" />
                          <span className="text-slate-600 hidden md:inline">{u.leader_name}</span>
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold tabular-nums">
                      {u.call_status === "no_results" ? "—" : formatPct(u.leader_pct)}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-slate-600">
                      {u.call_status === "no_results" ? "—" : `+${formatPct(u.margin_pct)}`}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums">
                      {formatNumber(u.valid_votes)}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums">
                      {formatPct(u.reporting_pct, 0)}
                    </td>
                    <td className="py-2.5 pl-3">
                      <CallStatusBadge status={u.call_status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
