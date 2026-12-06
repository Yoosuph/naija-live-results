"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { geoMercator, geoPath } from "d3-geo";
import type { FeatureCollection, Geometry } from "geojson";
import { NO_RESULTS_FILL, getUnitFillColor, resolvePartyColors } from "@/lib/colors";
import {
  buildFeatureDistrictGroupMap,
  buildLgaDistrictGroupMap,
  computeConstituencyBoundaryPaths,
  resolveFeatureDistricts,
} from "@/lib/district-geo";
import { callStatusLabel, formatNumber, formatPct } from "@/lib/format";
import { rewindGeoJsonForD3 } from "@/lib/geo";
import {
  DEFAULT_MAP_TRANSFORM,
  KEYBOARD_ZOOM_STEP,
  MAX_MAP_ZOOM,
  MIN_MAP_ZOOM,
  clampMapTransform,
  formatMapTransform,
  panMapBy,
  zoomAtPoint,
  type MapTransform,
} from "@/lib/map-zoom";
import { placeTooltip, type TooltipPlacement } from "@/lib/tooltip-position";
import type {
  ChamberConstituencyEntry,
  GeoFeatureProperties,
  LgaConstituencyRef,
  PartyMeta,
} from "@/lib/types";

interface DistrictChoroplethMapProps {
  title: string;
  electionSlug: string;
  office: string;
  stateSlug: string;
  constituencies: ChamberConstituencyEntry[];
  lgaConstituencies: Record<string, LgaConstituencyRef[]>;
  partiesMap?: Record<string, PartyMeta>;
  onSelectDistrict: (districtSlug: string) => void;
}

const geoCache = new Map<string, FeatureCollection<Geometry, GeoFeatureProperties>>();

export function DistrictChoroplethMap({
  title,
  electionSlug,
  office,
  stateSlug,
  constituencies,
  lgaConstituencies,
  partiesMap,
  onSelectDistrict,
}: DistrictChoroplethMapProps) {
  // Where a constituency splits an LGA, use the district base map rebuilt from ward polygons
  const hasSplitLga = useMemo(
    () => Object.values(lgaConstituencies).some((refs) => refs.length > 1),
    [lgaConstituencies]
  );
  const geojsonUrl =
    hasSplitLga && office === "house_of_reps"
      ? `/geo/districts/${encodeURIComponent(office)}/${encodeURIComponent(stateSlug)}.geojson`
      : `/geo/states/${encodeURIComponent(stateSlug)}.geojson`;
  const isDemoMapping = useMemo(
    () => constituencies.some((c) => c.is_demo_mapping),
    [constituencies]
  );
  const [geoData, setGeoData] = useState<FeatureCollection<Geometry, GeoFeatureProperties> | null>(
    () => geoCache.get(geojsonUrl) ?? null
  );
  const [geoError, setGeoError] = useState<string | null>(null);
  const [hoveredLga, setHoveredLga] = useState<string | null>(null);
  const [selectedLga, setSelectedLga] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"map" | "table">("map");
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [transform, setTransform] = useState<MapTransform>(DEFAULT_MAP_TRANSFORM);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const mapStageRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const pointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const [tooltipPos, setTooltipPos] = useState<TooltipPlacement | null>(null);
  const transformRef = useRef<MapTransform>(transform);
  transformRef.current = transform;

  const lastPointerTypeRef = useRef<string>("mouse");
  const didDragRef = useRef<boolean>(false);
  const dragStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startTransform: MapTransform;
  } | null>(null);

  const svgWidth = isMobileViewport ? 440 : 820;
  const svgHeight = isMobileViewport ? 520 : 540;

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 639px)");
    const update = () => setIsMobileViewport(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    setTransform((cur) => clampMapTransform(cur, svgWidth, svgHeight));
  }, [svgWidth, svgHeight]);

  useEffect(() => {
    let cancelled = false;
    setHoveredLga(null);
    setSelectedLga(null);
    const cached = geoCache.get(geojsonUrl);
    if (cached) {
      setGeoData(cached);
      setGeoError(null);
      return;
    }
    fetch(geojsonUrl)
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load LGA map (${res.status})`);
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
        setGeoError(err instanceof Error ? err.message : "Unable to load map geometry");
      });
    return () => {
      cancelled = true;
    };
  }, [geojsonUrl]);

  const lgaToGroup = useMemo(
    () =>
      geoData
        ? buildFeatureDistrictGroupMap(geoData.features, lgaConstituencies)
        : buildLgaDistrictGroupMap(lgaConstituencies),
    [geoData, lgaConstituencies]
  );

  const { lgaPaths, boundaryPaths } = useMemo(() => {
    if (!geoData) {
      return {
        lgaPaths: [] as Array<{
          lgaSlug: string;
          lgaName: string;
          d: string;
          primaryDistrict: LgaConstituencyRef | null;
          allDistricts: LgaConstituencyRef[];
        }>,
        boundaryPaths: { outerBoundaryPath: "", byDistrictPath: {} as Record<string, string> },
      };
    }

    const pad = 16;
    const projection = geoMercator().fitExtent(
      [
        [pad, pad],
        [svgWidth - pad, svgHeight - pad],
      ],
      geoData
    );
    const pathGen = geoPath(projection);
    const boundaries = computeConstituencyBoundaryPaths(
      geoData.features,
      lgaToGroup,
      projection
    );

    const mapped = geoData.features.map((feat, idx) => {
      const props = feat.properties;
      const lgaSlug = props.slug ?? `lga-${idx}`;
      const { refs } = resolveFeatureDistricts(props, lgaConstituencies);
      const primary = refs[0] ?? null;
      return {
        lgaSlug,
        lgaName: props.name || lgaSlug,
        d: pathGen(feat) ?? "",
        primaryDistrict: primary,
        allDistricts: refs,
      };
    });

    return { lgaPaths: mapped, boundaryPaths: boundaries };
  }, [geoData, lgaConstituencies, lgaToGroup, svgWidth, svgHeight]);

  const activeLgaSlug = selectedLga ?? hoveredLga;
  const activeLgaItem = useMemo(
    () => (activeLgaSlug ? lgaPaths.find((p) => p.lgaSlug === activeLgaSlug) ?? null : null),
    [activeLgaSlug, lgaPaths]
  );

  const updateTooltipPosition = useCallback(
    (clientX?: number, clientY?: number, lgaSlugOverride?: string | null) => {
      const stage = mapStageRef.current;
      if (!stage) return;
      const stageRect = stage.getBoundingClientRect();
      if (stageRect.width <= 0 || stageRect.height <= 0) return;

      if (clientX != null && clientY != null) {
        pointerPosRef.current = { x: clientX, y: clientY };
      }

      const tip = tooltipRef.current;
      const tipWidth = tip?.offsetWidth || 240;
      const tipHeight = tip?.offsetHeight || 180;
      const targetSlug = lgaSlugOverride ?? selectedLga ?? hoveredLga;
      let shape: { x: number; y: number; width: number; height: number } | undefined;
      if (targetSlug) {
        const el = stage.querySelector(`[data-lga-slug="${targetSlug}"]`);
        if (el) {
          const r = el.getBoundingClientRect();
          shape = {
            x: r.left - stageRect.left,
            y: r.top - stageRect.top,
            width: r.width,
            height: r.height,
          };
        }
      }

      const pointer = pointerPosRef.current;
      const point = pointer
        ? { x: pointer.x - stageRect.left, y: pointer.y - stageRect.top }
        : undefined;

      setTooltipPos(
        placeTooltip({
          containerWidth: stageRect.width,
          containerHeight: stageRect.height,
          tipWidth,
          tipHeight,
          point,
          shape,
        })
      );
    },
    [hoveredLga, selectedLga]
  );

  useLayoutEffect(() => {
    if (!activeLgaSlug) {
      pointerPosRef.current = null;
      setTooltipPos(null);
      return;
    }
    updateTooltipPosition(undefined, undefined, activeLgaSlug);
  }, [activeLgaSlug, transform, viewMode, isFullScreen, updateTooltipPosition]);

  const activeParties = useMemo(() => {
    const seen = new Map<string, { party: string; color: string; tint: string }>();
    for (const c of constituencies) {
      if (c.leader_party && c.call_status !== "no_results" && !seen.has(c.leader_party)) {
        const resolved = resolvePartyColors(
          c.leader_party,
          partiesMap,
          c.leader_color,
          c.leader_tint
        );
        seen.set(c.leader_party, {
          party: c.leader_party,
          color: resolved.color,
          tint: resolved.tint,
        });
      }
    }
    return Array.from(seen.values());
  }, [constituencies, partiesMap]);

  const zoomIn = useCallback(() => {
    setTransform((cur) =>
      zoomAtPoint(cur, cur.k * KEYBOARD_ZOOM_STEP, svgWidth / 2, svgHeight / 2, svgWidth, svgHeight)
    );
  }, [svgWidth, svgHeight]);

  const zoomOut = useCallback(() => {
    setTransform((cur) =>
      zoomAtPoint(cur, cur.k / KEYBOARD_ZOOM_STEP, svgWidth / 2, svgHeight / 2, svgWidth, svgHeight)
    );
  }, [svgWidth, svgHeight]);

  const resetZoom = useCallback(() => setTransform(DEFAULT_MAP_TRANSFORM), []);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (dragStateRef.current?.pointerId !== e.pointerId) return;
      const dx = e.clientX - dragStateRef.current.startClientX;
      const dy = e.clientY - dragStateRef.current.startClientY;
      if (Math.hypot(dx, dy) > 5) didDragRef.current = true;
      if (dragStateRef.current.startTransform.k > MIN_MAP_ZOOM) {
        const rect = svgRef.current?.getBoundingClientRect();
        const sx = rect && rect.width > 0 ? svgWidth / rect.width : 1;
        const sy = rect && rect.height > 0 ? svgHeight / rect.height : 1;
        setTransform(
          panMapBy(dragStateRef.current.startTransform, dx * sx, dy * sy, svgWidth, svgHeight)
        );
      }
    };
    const onUp = (e: PointerEvent) => {
      if (dragStateRef.current?.pointerId === e.pointerId) dragStateRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [svgWidth, svgHeight]);

  const activeDistrictSlug =
    activeLgaItem && activeLgaItem.allDistricts.length === 1
      ? activeLgaItem.primaryDistrict?.slug ?? null
      : null;

  const activeHighlightPath = activeDistrictSlug
    ? boundaryPaths.byDistrictPath[activeDistrictSlug] ?? activeLgaItem?.d ?? ""
    : activeLgaItem?.d ?? "";

  const isAtDefaultZoom =
    transform.k <= MIN_MAP_ZOOM && transform.x === 0 && transform.y === 0;

  return (
    <section
      aria-label={title}
      className={
        isFullScreen
          ? "fixed inset-0 z-50 bg-white flex flex-col p-3 sm:p-5 overflow-y-auto"
          : undefined
      }
    >
      <div className="dotted-line pb-1 mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-[19.6px] font-bold text-[#333333]">{title}</h3>
          <p className="text-[11.5px] text-[#787878] mt-0.5">
            {isDemoMapping
              ? "Demo LGA-to-constituency groupings with dissolved constituency boundaries"
              : "Constituency boundaries from INEC polling unit assignments; LGAs split between constituencies are drawn from ward boundaries"}
          </p>
        </div>

        <div role="tablist" aria-label="Display mode" className="flex items-center gap-3 text-[13px]">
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
            onClick={() => {
              setIsFullScreen(false);
              setViewMode("table");
            }}
            className={`cursor-pointer ${
              viewMode === "table"
                ? "font-bold text-[#333333] underline underline-offset-4"
                : "text-[#4774CC] hover:underline"
            }`}
          >
            Table ({constituencies.length})
          </button>
        </div>
      </div>

      {viewMode === "map" ? (
        <div className="flex flex-col md:flex-row md:items-center gap-5">
          <div
            tabIndex={0}
            role="region"
            aria-label={`${title} interactive district map`}
            onKeyDown={(e) => {
              if (e.key === "+" || e.key === "=") {
                e.preventDefault();
                zoomIn();
              } else if (e.key === "-" || e.key === "_") {
                e.preventDefault();
                zoomOut();
              } else if (e.key === "0") {
                e.preventDefault();
                resetZoom();
              } else if (e.key === "Escape") {
                setSelectedLga(null);
                setHoveredLga(null);
                setIsFullScreen(false);
              }
            }}
            className="relative flex-1 min-w-0 bg-white focus:outline-none"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-1.5" role="group" aria-label="Map zoom controls">
                <button
                  type="button"
                  onClick={zoomIn}
                  disabled={transform.k >= MAX_MAP_ZOOM}
                  aria-label="Zoom in"
                  className="px-2.5 py-0.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[12px] font-bold text-[#333333] disabled:opacity-40 cursor-pointer"
                >
                  +
                </button>
                <button
                  type="button"
                  onClick={zoomOut}
                  disabled={transform.k <= MIN_MAP_ZOOM}
                  aria-label="Zoom out"
                  className="px-2.5 py-0.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[12px] font-bold text-[#333333] disabled:opacity-40 cursor-pointer"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={resetZoom}
                  disabled={isAtDefaultZoom}
                  aria-label="Reset map zoom"
                  className="px-2.5 py-0.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[12px] font-semibold text-[#333333] disabled:opacity-40 cursor-pointer"
                >
                  Reset
                </button>
                <span className="text-[11px] text-[#666666] tabular-nums ml-1">
                  {transform.k.toFixed(1)}×
                </span>
              </div>

              <button
                type="button"
                onClick={() => setIsFullScreen((v) => !v)}
                className="px-2.5 py-0.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[12px] font-semibold text-[#333333] cursor-pointer"
              >
                {isFullScreen ? "Exit full screen" : "Full screen map"}
              </button>
            </div>

            {geoError ? (
              <div className="p-6 text-center text-[13px] text-[#B5443B] border border-[#EEEEEE]">
                {geoError}
              </div>
            ) : !geoData ? (
              <div className="h-[440px] flex items-center justify-center bg-[#EEEEEE] text-[13px] text-[#666666]">
                Loading boundary geometry…
              </div>
            ) : (
              <div
                ref={mapStageRef}
                data-testid="district-map-stage"
                className="relative border border-[#EEEEEE] bg-white overflow-hidden"
              >
                <svg
                  ref={svgRef}
                  viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                  preserveAspectRatio="xMidYMid meet"
                  onPointerDown={(e) => {
                    lastPointerTypeRef.current = e.pointerType || "mouse";
                    didDragRef.current = false;
                    dragStateRef.current = {
                      pointerId: e.pointerId,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      startTransform: transformRef.current,
                    };
                  }}
                  className="w-full h-auto block select-none touch-none"
                  role="img"
                  aria-label={`${title} constituency map`}
                >
                  <defs>
                    <pattern
                      id="district-hatch-too-early"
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

                  <g transform={formatMapTransform(transform)}>
                    <g>
                      {lgaPaths.map((item) => {
                        const dRef = item.primaryDistrict;
                        let fill = NO_RESULTS_FILL;
                        let showHatch = false;
                        if (dRef) {
                          const resolved = resolvePartyColors(
                            dRef.leader_party,
                            partiesMap,
                            dRef.leader_color,
                            dRef.leader_tint
                          );
                          fill = getUnitFillColor({
                            leaderColor: dRef.leader_party ? resolved.color : null,
                            leaderTint: dRef.leader_party ? resolved.tint : null,
                            callStatus: dRef.call_status,
                          });
                          showHatch = dRef.call_status === "too_early_to_call";
                        }

                        return (
                          <g key={item.lgaSlug}>
                            <path
                              d={item.d}
                              data-lga-slug={item.lgaSlug}
                              fill={fill}
                              stroke="#FFFFFF"
                              strokeWidth={0.45}
                              strokeOpacity={0.55}
                              vectorEffect="non-scaling-stroke"
                              tabIndex={0}
                              role="button"
                              aria-label={`${item.lgaName}${
                                dRef ? ` (${dRef.name}: ${dRef.leader_party ?? "No results"})` : ""
                              }`}
                              className="cursor-pointer focus:outline-none"
                              onPointerEnter={(e) => {
                                if (e.pointerType === "mouse") {
                                  setHoveredLga(item.lgaSlug);
                                  updateTooltipPosition(e.clientX, e.clientY, item.lgaSlug);
                                }
                              }}
                              onPointerMove={(e) => {
                                if (e.pointerType === "mouse") {
                                  updateTooltipPosition(e.clientX, e.clientY, item.lgaSlug);
                                }
                              }}
                              onPointerLeave={(e) => {
                                if (e.pointerType === "mouse") {
                                  pointerPosRef.current = null;
                                  setHoveredLga((cur) => (cur === item.lgaSlug ? null : cur));
                                }
                              }}
                              onFocus={() => {
                                pointerPosRef.current = null;
                                setHoveredLga(item.lgaSlug);
                              }}
                              onBlur={() =>
                                setHoveredLga((cur) => (cur === item.lgaSlug ? null : cur))
                              }
                              onClick={() => {
                                if (didDragRef.current) return;
                                if (item.allDistricts.length === 1 && dRef) {
                                  if (
                                    lastPointerTypeRef.current === "touch" &&
                                    selectedLga !== item.lgaSlug
                                  ) {
                                    setSelectedLga(item.lgaSlug);
                                    setHoveredLga(item.lgaSlug);
                                  } else {
                                    onSelectDistrict(dRef.slug);
                                  }
                                } else if (item.allDistricts.length > 1) {
                                  setSelectedLga(item.lgaSlug);
                                  setHoveredLga(item.lgaSlug);
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  if (item.allDistricts.length === 1 && dRef) {
                                    onSelectDistrict(dRef.slug);
                                  } else if (item.allDistricts.length > 1) {
                                    setSelectedLga(item.lgaSlug);
                                  }
                                }
                              }}
                            />
                            {showHatch && (
                              <path
                                d={item.d}
                                fill="url(#district-hatch-too-early)"
                                pointerEvents="none"
                              />
                            )}
                          </g>
                        );
                      })}
                    </g>

                    {/* Dissolved outer constituency boundaries */}
                    {boundaryPaths.outerBoundaryPath && (
                      <>
                        <path
                          d={boundaryPaths.outerBoundaryPath}
                          fill="none"
                          stroke="#FFFFFF"
                          strokeWidth={1.8}
                          strokeLinejoin="round"
                          vectorEffect="non-scaling-stroke"
                          pointerEvents="none"
                        />
                        <path
                          d={boundaryPaths.outerBoundaryPath}
                          fill="none"
                          stroke="#333333"
                          strokeOpacity={0.28}
                          strokeWidth={0.7}
                          strokeLinejoin="round"
                          vectorEffect="non-scaling-stroke"
                          pointerEvents="none"
                        />
                      </>
                    )}

                    {/* Active hovered/selected constituency outline */}
                    {activeHighlightPath && (
                      <path
                        d={activeHighlightPath}
                        fill="none"
                        stroke="#333333"
                        strokeWidth={1.8}
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                        pointerEvents="none"
                      />
                    )}
                  </g>
                </svg>

                {activeLgaItem && (
                  <div
                    ref={tooltipRef}
                    role="status"
                    aria-live="polite"
                    data-testid="district-map-tooltip"
                    className={`absolute z-20 w-64 max-w-[calc(100%-16px)] bg-white border border-[#CCCCCC] p-3 text-[#333333] ${
                      selectedLga ? "pointer-events-auto" : "pointer-events-none"
                    }`}
                    style={{
                      left: tooltipPos?.left ?? 8,
                      top: tooltipPos?.top ?? 8,
                      visibility: tooltipPos ? "visible" : "hidden",
                    }}
                  >
                    <div className="flex items-start justify-between gap-2 border-b border-[#EEEEEE] pb-1 mb-1.5">
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold uppercase tracking-[0.04em] text-[#333333] break-words">
                          {activeLgaItem.allDistricts.length === 1 && activeLgaItem.primaryDistrict
                            ? activeLgaItem.primaryDistrict.name
                            : `${activeLgaItem.lgaName} (${activeLgaItem.allDistricts.length} constituencies)`}
                        </p>
                        <p className="text-[10.5px] text-[#666666]">
                          LGA: {activeLgaItem.lgaName}
                        </p>
                      </div>
                      {selectedLga && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedLga(null);
                            setHoveredLga(null);
                          }}
                          className="text-[11px] text-[#666666] hover:text-[#000000] cursor-pointer"
                          aria-label="Close tooltip"
                        >
                          ×
                        </button>
                      )}
                    </div>

                    {activeLgaItem.allDistricts.length > 1 ? (
                      <div className="space-y-1.5 text-[11.5px]">
                        <p className="text-[10.5px] text-[#787878]">
                          {isDemoMapping
                            ? "LGA divided at ward level (demo mapping):"
                            : "LGA divided at ward level:"}
                        </p>
                        {activeLgaItem.allDistricts.map((dist) => (
                          <div
                            key={dist.slug}
                            className="flex items-center justify-between gap-2 border-t border-[#EEEEEE] pt-1"
                          >
                            <Link
                              href={`/${encodeURIComponent(electionSlug)}/${encodeURIComponent(
                                office
                              )}/state/${encodeURIComponent(stateSlug)}/district/${encodeURIComponent(
                                dist.slug
                              )}`}
                              className="text-[#4774CC] hover:underline font-semibold truncate"
                            >
                              {dist.name.replace(" (Demo)", "")}
                            </Link>
                            <span className="tabular-nums text-[11px] shrink-0">
                              {dist.leader_party ? `${dist.leader_party} ${formatPct(dist.leader_pct)}` : "—"}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : activeLgaItem.primaryDistrict &&
                      activeLgaItem.primaryDistrict.call_status !== "no_results" ? (
                      <div className="space-y-1 text-[12px]">
                        {Object.entries(activeLgaItem.primaryDistrict.votes_by_party)
                          .sort((a, b) => b[1] - a[1])
                          .slice(0, 3)
                          .map(([party, votes]) => {
                            const total = Math.max(1, activeLgaItem.primaryDistrict!.valid_votes);
                            const { color } = resolvePartyColors(party, partiesMap);
                            return (
                              <div key={party} className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1.5">
                                  <span
                                    className="w-2.5 h-2.5 shrink-0"
                                    style={{ backgroundColor: color }}
                                  />
                                  <span>{party}</span>
                                </span>
                                <span className="tabular-nums font-semibold">
                                  {formatPct((votes / total) * 100)}
                                </span>
                              </div>
                            );
                          })}
                        <div className="flex items-center justify-between pt-1 mt-1 border-t border-[#EEEEEE] text-[11px] italic text-[#999999]">
                          <span>{formatPct(activeLgaItem.primaryDistrict.reporting_pct, 0)} in</span>
                          <span className="not-italic text-[#666666]">
                            {callStatusLabel(activeLgaItem.primaryDistrict.call_status)}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] text-[#787878]">No results collated yet</p>
                    )}
                  </div>
                )}
              </div>
            )}

            <p className="text-[11px] text-[#787878] mt-1.5">
              Click an LGA to open its constituency page · Bold outlines mark dissolved constituency
              boundaries.
            </p>
          </div>

          {/* Square-swatch legend */}
          <aside aria-label="Map legend" className="md:w-44 shrink-0 text-[12px] text-[#666666] space-y-2.5">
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
          </aside>
        </div>
      ) : (
        <div className="table-scroll overflow-x-auto">
          <table className="w-full text-left border-collapse text-[12px]">
            <thead>
              <tr className="border-b-2 border-[#EEEEEE] text-[10.5px] uppercase tracking-[0.05em] text-[#666666]">
                <th className="py-1.5 pr-2 font-normal">Constituency</th>
                <th className="py-1.5 px-2 font-normal">LGAs / Wards</th>
                <th className="py-1.5 px-2 text-right font-normal">% in</th>
                <th className="py-1.5 px-2 font-normal">Leader</th>
                <th className="py-1.5 pl-2 text-right font-normal">Votes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEEEEE]">
              {constituencies.map((c) => (
                <tr key={c.slug} className="news-row hover:bg-[#FAFAFA]">
                  <td className="py-1.5 pr-2 font-semibold">
                    <Link
                      href={`/${encodeURIComponent(electionSlug)}/${encodeURIComponent(
                        office
                      )}/state/${encodeURIComponent(stateSlug)}/district/${encodeURIComponent(
                        c.slug
                      )}`}
                      className="text-[#4774CC] hover:underline"
                    >
                      {c.name}
                    </Link>
                  </td>
                  <td className="py-1.5 px-2 text-[#666666]">{c.coverage_label}</td>
                  <td className="py-1.5 px-2 text-right tabular-nums text-[#999999]">
                    {formatPct(c.reporting_pct, 0)} in
                  </td>
                  <td className="py-1.5 px-2 font-semibold text-[#333333] tabular-nums">
                    {c.leader_party ? `${c.leader_party} ${formatPct(c.leader_pct)}` : "No results"}
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums text-[#333333]">
                    {formatNumber(c.valid_votes)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
