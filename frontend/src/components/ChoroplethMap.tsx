"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { geoMercator, geoPath } from "d3-geo";
import type { FeatureCollection, Geometry } from "geojson";
import {
  NO_RESULTS_FILL,
  getUnitFillColor,
  resolvePartyColors,
} from "@/lib/colors";
import { callStatusLabel, formatNumber, formatPct } from "@/lib/format";
import { rewindGeoJsonForD3 } from "@/lib/geo";
import { placeTooltip, type TooltipPlacement } from "@/lib/tooltip-position";
import {
  DEFAULT_MAP_TRANSFORM,
  KEYBOARD_PAN_STEP,
  KEYBOARD_ZOOM_STEP,
  MAX_MAP_ZOOM,
  MIN_MAP_ZOOM,
  clampMapTransform,
  formatMapTransform,
  panMapBy,
  zoomAtPoint,
  type MapTransform,
} from "@/lib/map-zoom";
import type {
  GeoFeatureProperties,
  PartyMeta,
  PresidentialRuleCandidate,
  UnitResult,
} from "@/lib/types";
import {
  PU_TIER_LEGEND_ITEMS,
  computePuCoverage,
  formatPuCoverageText,
  formatPuTierTooltipText,
  getLocatedPus,
  getPuDotStyle,
  sortPusForDrawing,
  type PuDirectoryEntry,
} from "@/lib/pu-directory";
import type { PuSummaryUnit } from "@/lib/types";
import { CallStatusText, DataStatusText } from "./StatusBadges";

interface ChoroplethMapProps {
  title: string;
  geojsonUrl: string;
  units: UnitResult[];
  onSelectUnit: (slug: string) => void;
  unitKindLabel?: "State" | "LGA" | "Ward";
  highlight25Candidate?: PresidentialRuleCandidate | null;
  onClearHighlight25?: () => void;
  partiesMap?: Record<string, PartyMeta>;
  width?: number;
  height?: number;
  focusUnitSlug?: string | null;
  memberUnitSlugs?: string[];
  pollingUnits?: PuDirectoryEntry[];
  seededPollingUnits?: UnitResult[];
  /** Per-unit results for every PU in the LGA, from /api/results/polling-units/summary. */
  puSummary?: Map<string, PuSummaryUnit> | null;
  puSummaryLoading?: boolean;
  showPollingUnitsToggle?: boolean;
  defaultShowPollingUnits?: boolean;
  onSelectPollingUnit?: (pu: PuDirectoryEntry, seededResult: UnitResult | null) => void;
  onGeoFeaturesLoaded?: (
    features: Array<{ slug: string | null; name: string; inecCode: string | null }>
  ) => void;
  hideTableOn404?: boolean;
  mapSourceNote?: string;
}

const geoCache = new Map<string, FeatureCollection<Geometry, GeoFeatureProperties>>();

type TableSortField = "name" | "leader_pct" | "margin_pct" | "reporting_pct" | "valid_votes";

interface PointerPos {
  x: number;
  y: number;
}

type ActiveMapTarget =
  | { kind: "unit"; key: string; slug: string }
  | { kind: "unmatched"; key: string; name: string }
  | { kind: "pu"; key: string; pu: PuDirectoryEntry };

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
  focusUnitSlug = null,
  memberUnitSlugs,
  pollingUnits = [],
  seededPollingUnits = [],
  puSummary = null,
  puSummaryLoading = false,
  showPollingUnitsToggle = false,
  defaultShowPollingUnits = false,
  onSelectPollingUnit,
  onGeoFeaturesLoaded,
  hideTableOn404 = false,
  mapSourceNote,
}: ChoroplethMapProps) {
  const [geoData, setGeoData] = useState<FeatureCollection<Geometry, GeoFeatureProperties> | null>(
    () => geoCache.get(geojsonUrl) ?? null
  );
  const [geoError, setGeoError] = useState<string | null>(null);
  const [geoNotFound, setGeoNotFound] = useState<boolean>(false);
  const [hoveredTarget, setHoveredTarget] = useState<ActiveMapTarget | null>(null);
  const [selectedTarget, setSelectedTarget] = useState<ActiveMapTarget | null>(null);
  const [showPollingUnits, setShowPollingUnits] = useState<boolean>(defaultShowPollingUnits);
  const userToggledPuRef = useRef<boolean>(false);
  const [viewMode, setViewMode] = useState<"map" | "table">("map");
  const [sortField, setSortField] = useState<TableSortField>("name");
  const [sortAsc, setSortAsc] = useState<boolean>(true);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(false);
  const [isFullScreen, setIsFullScreen] = useState<boolean>(false);
  const [transform, setTransform] = useState<MapTransform>(DEFAULT_MAP_TRANSFORM);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const mapStageRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const pointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const [tooltipPos, setTooltipPos] = useState<TooltipPlacement | null>(null);
  const transformRef = useRef<MapTransform>(transform);
  transformRef.current = transform;

  const pointersRef = useRef<Map<number, PointerPos>>(new Map());
  const lastPointerTypeRef = useRef<string>("mouse");
  const didDragRef = useRef<boolean>(false);
  const dragStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startTransform: MapTransform;
  } | null>(null);
  const pinchStateRef = useRef<{
    startDist: number;
    midSvgX: number;
    midSvgY: number;
    startTransform: MapTransform;
  } | null>(null);

  // Use portrait-friendly SVG coordinate box on phones (<640px)
  const svgWidth = isMobileViewport ? 440 : width;
  const svgHeight = isMobileViewport
    ? unitKindLabel === "LGA" || unitKindLabel === "Ward"
      ? 560
      : 470
    : height;

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(max-width: 639px)");
    const update = () => setIsMobileViewport(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  // Re-clamp transform if viewport dimensions change
  useEffect(() => {
    setTransform((cur) => clampMapTransform(cur, svgWidth, svgHeight));
  }, [svgWidth, svgHeight]);

  // Reset zoom and selection when switching boundary file
  useEffect(() => {
    setTransform(DEFAULT_MAP_TRANSFORM);
    setHoveredTarget(null);
    setSelectedTarget(null);
    setTooltipPos(null);
    pointerPosRef.current = null;
    userToggledPuRef.current = false;
    setShowPollingUnits(defaultShowPollingUnits);
  }, [geojsonUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sync automatic PU toggle default (e.g. <400 units) until the user manually toggles
  useEffect(() => {
    if (!userToggledPuRef.current) {
      setShowPollingUnits(defaultShowPollingUnits);
    }
  }, [defaultShowPollingUnits]);

  const updateTooltipPosition = useCallback(
    (clientX?: number, clientY?: number, targetOverride?: ActiveMapTarget | null) => {
      const stage = mapStageRef.current;
      if (!stage) return;
      const stageRect = stage.getBoundingClientRect();
      if (stageRect.width <= 0 || stageRect.height <= 0) {
        setTooltipPos({ left: 8, top: 8, side: "right" });
        return;
      }

      if (clientX != null && clientY != null) {
        pointerPosRef.current = { x: clientX, y: clientY };
      }

      const tip = tooltipRef.current;
      const tipWidth = tip?.offsetWidth || 224;
      const tipHeight = tip?.offsetHeight || 180;
      const target = targetOverride ?? selectedTarget ?? hoveredTarget;
      let shape: { x: number; y: number; width: number; height: number } | undefined;
      if (target) {
        const escapeVal = (v: string) =>
          typeof CSS !== "undefined" && typeof CSS.escape === "function"
            ? CSS.escape(v)
            : v.replace(/["\\]/g, "\\$&");
        const selector =
          target.kind === "unit"
            ? `[data-unit-slug="${escapeVal(target.slug)}"]`
            : target.kind === "unmatched"
              ? `[data-unmatched-key="${escapeVal(target.key)}"]`
              : `[data-pu-code="${escapeVal(target.pu.code)}"]`;
        const el = stage.querySelector(selector);
        if (el) {
          const r = el.getBoundingClientRect();
          if (r.width > 0 || r.height > 0) {
            shape = {
              x: r.left - stageRect.left,
              y: r.top - stageRect.top,
              width: r.width,
              height: r.height,
            };
          }
        }
      }

      const pointer = pointerPosRef.current;
      const point = pointer
        ? { x: pointer.x - stageRect.left, y: pointer.y - stageRect.top }
        : undefined;

      if (!shape && !point) {
        setTooltipPos({ left: 8, top: 8, side: "right" });
        return;
      }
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
    [hoveredTarget, selectedTarget]
  );

  useLayoutEffect(() => {
    const active = selectedTarget ?? hoveredTarget;
    if (!active) {
      pointerPosRef.current = null;
      setTooltipPos(null);
      return;
    }
    updateTooltipPosition(undefined, undefined, active);
  }, [
    hoveredTarget,
    selectedTarget,
    transform,
    viewMode,
    isFullScreen,
    svgWidth,
    svgHeight,
    updateTooltipPosition,
  ]);

  useEffect(() => {
    let cancelled = false;
    setHoveredTarget(null);
    setSelectedTarget(null);
    setGeoNotFound(false);
    const cached = geoCache.get(geojsonUrl);
    if (cached) {
      setGeoData(cached);
      setGeoError(null);
      setGeoNotFound(false);
      return;
    }

    fetch(geojsonUrl)
      .then((res) => {
        if (res.status === 404) {
          const err = new Error("Map geometry not found (404)") as Error & {
            isNotFound?: boolean;
          };
          err.isNotFound = true;
          throw err;
        }
        if (!res.ok) throw new Error(`Failed to load map geometry (${res.status})`);
        return res.json() as Promise<FeatureCollection<Geometry, GeoFeatureProperties>>;
      })
      .then((fc) => {
        if (cancelled) return;
        const rewound = rewindGeoJsonForD3(fc);
        geoCache.set(geojsonUrl, rewound);
        setGeoData(rewound);
        setGeoError(null);
        setGeoNotFound(false);
      })
      .catch((err) => {
        if (cancelled) return;
        const isNotFound = Boolean((err as { isNotFound?: boolean } | null)?.isNotFound);
        setGeoNotFound(isNotFound);
        setGeoError(err instanceof Error ? err.message : "Unable to load map boundaries");
      });

    return () => {
      cancelled = true;
    };
  }, [geojsonUrl]);

  useEffect(() => {
    if (!geoData || !onGeoFeaturesLoaded) return;
    onGeoFeaturesLoaded(
      geoData.features.map((f) => ({
        slug: f.properties.slug ?? null,
        name: f.properties.name,
        inecCode: f.properties.inec_code ?? null,
      }))
    );
  }, [geoData, onGeoFeaturesLoaded]);

  const clientToSvgCoords = useCallback(
    (clientX: number, clientY: number): PointerPos => {
      const svg = svgRef.current;
      if (!svg) return { x: svgWidth / 2, y: svgHeight / 2 };
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return { x: svgWidth / 2, y: svgHeight / 2 };
      }
      return {
        x: ((clientX - rect.left) / rect.width) * svgWidth,
        y: ((clientY - rect.top) / rect.height) * svgHeight,
      };
    },
    [svgWidth, svgHeight]
  );

  // Desktop Ctrl/Cmd + wheel/trackpad zoom without hijacking normal page scroll
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) {
        return;
      }
      e.preventDefault();
      const anchor = clientToSvgCoords(e.clientX, e.clientY);
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      setTransform((cur) =>
        zoomAtPoint(cur, cur.k * factor, anchor.x, anchor.y, svgWidth, svgHeight)
      );
    };

    svg.addEventListener("wheel", handleWheel, { passive: false });
    return () => svg.removeEventListener("wheel", handleWheel);
  }, [clientToSvgCoords, svgWidth, svgHeight, geoData, viewMode, isFullScreen]);

  // Global pointer move/up listeners so panning/pinching stays smooth without stealing path clicks
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (!pointersRef.current.has(e.pointerId)) return;
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      const active = Array.from(pointersRef.current.values());
      if (active.length === 2 && pinchStateRef.current) {
        const [p1, p2] = active;
        if (!p1 || !p2) return;
        const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        if (pinchStateRef.current.startDist > 0) {
          const ratio = dist / pinchStateRef.current.startDist;
          if (Math.abs(ratio - 1) > 0.02) {
            didDragRef.current = true;
          }
          const nextK = pinchStateRef.current.startTransform.k * ratio;
          setTransform(
            zoomAtPoint(
              pinchStateRef.current.startTransform,
              nextK,
              pinchStateRef.current.midSvgX,
              pinchStateRef.current.midSvgY,
              svgWidth,
              svgHeight
            )
          );
        }
        return;
      }

      if (active.length === 1 && dragStateRef.current?.pointerId === e.pointerId) {
        const dxScreen = e.clientX - dragStateRef.current.startClientX;
        const dyScreen = e.clientY - dragStateRef.current.startClientY;
        if (Math.hypot(dxScreen, dyScreen) > 5) {
          didDragRef.current = true;
        }
        if (dragStateRef.current.startTransform.k > MIN_MAP_ZOOM) {
          const svg = svgRef.current;
          const rect = svg?.getBoundingClientRect();
          const scaleX = rect && rect.width > 0 ? svgWidth / rect.width : 1;
          const scaleY = rect && rect.height > 0 ? svgHeight / rect.height : 1;
          setTransform(
            panMapBy(
              dragStateRef.current.startTransform,
              dxScreen * scaleX,
              dyScreen * scaleY,
              svgWidth,
              svgHeight
            )
          );
        }
      }
    };

    const handlePointerEnd = (e: PointerEvent) => {
      if (!pointersRef.current.has(e.pointerId)) return;
      pointersRef.current.delete(e.pointerId);
      if (pointersRef.current.size < 2) {
        pinchStateRef.current = null;
      }
      if (dragStateRef.current?.pointerId === e.pointerId) {
        dragStateRef.current = null;
      }
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerEnd);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);
    };
  }, [svgWidth, svgHeight]);

  // Prevent background scrolling when full-screen map is open
  useEffect(() => {
    if (!isFullScreen || typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isFullScreen]);

  const zoomIn = useCallback(() => {
    setTransform((cur) =>
      zoomAtPoint(
        cur,
        cur.k * KEYBOARD_ZOOM_STEP,
        svgWidth / 2,
        svgHeight / 2,
        svgWidth,
        svgHeight
      )
    );
  }, [svgWidth, svgHeight]);

  const zoomOut = useCallback(() => {
    setTransform((cur) =>
      zoomAtPoint(
        cur,
        cur.k / KEYBOARD_ZOOM_STEP,
        svgWidth / 2,
        svgHeight / 2,
        svgWidth,
        svgHeight
      )
    );
  }, [svgWidth, svgHeight]);

  const resetZoom = useCallback(() => {
    setTransform(DEFAULT_MAP_TRANSFORM);
  }, []);

  const handleSvgPointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      lastPointerTypeRef.current = e.pointerType || "mouse";
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointersRef.current.size === 1) {
        didDragRef.current = false;
        dragStateRef.current = {
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startTransform: transformRef.current,
        };
      } else if (pointersRef.current.size === 2) {
        didDragRef.current = true;
        dragStateRef.current = null;
        const pts = Array.from(pointersRef.current.values());
        const p1 = pts[0];
        const p2 = pts[1];
        if (p1 && p2) {
          const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
          const mid = clientToSvgCoords((p1.x + p2.x) / 2, (p1.y + p2.y) / 2);
          pinchStateRef.current = {
            startDist: dist,
            midSvgX: mid.x,
            midSvgY: mid.y,
            startTransform: transformRef.current,
          };
        }
      }
    },
    [clientToSvgCoords]
  );

  const handleMapKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        zoomIn();
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        zoomOut();
      } else if (e.key === "0") {
        e.preventDefault();
        resetZoom();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setTransform((cur) => panMapBy(cur, KEYBOARD_PAN_STEP, 0, svgWidth, svgHeight));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setTransform((cur) => panMapBy(cur, -KEYBOARD_PAN_STEP, 0, svgWidth, svgHeight));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setTransform((cur) => panMapBy(cur, 0, KEYBOARD_PAN_STEP, svgWidth, svgHeight));
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setTransform((cur) => panMapBy(cur, 0, -KEYBOARD_PAN_STEP, svgWidth, svgHeight));
      } else if (e.key === "Escape") {
        setSelectedTarget(null);
        setHoveredTarget(null);
        setIsFullScreen(false);
      }
    },
    [zoomIn, zoomOut, resetZoom, svgWidth, svgHeight]
  );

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

  const seededPuMap = useMemo(() => {
    const map = new Map<string, UnitResult>();
    for (const pu of seededPollingUnits) {
      const code = pu.pu_code ?? pu.slug;
      if (code) map.set(code, pu);
    }
    return map;
  }, [seededPollingUnits]);

  const puCoverage = useMemo(() => computePuCoverage(pollingUnits), [pollingUnits]);
  const locatedPus = useMemo(() => sortPusForDrawing(getLocatedPus(pollingUnits)), [pollingUnits]);

  const memberUnitSet = useMemo(
    () => (memberUnitSlugs && memberUnitSlugs.length > 0 ? new Set(memberUnitSlugs) : null),
    [memberUnitSlugs]
  );

  const { paths, projection, hasUnmatchedPolygons, missingFocusPolygon } = useMemo(() => {
    if (!geoData) {
      return {
        paths: [] as Array<{
          featureKey: string;
          slug: string | null;
          name: string;
          d: string;
          centroid: [number, number];
          unit: UnitResult | undefined;
          isContext: boolean;
        }>,
        projection: null as ReturnType<typeof geoMercator> | null,
        hasUnmatchedPolygons: false,
        missingFocusPolygon: false,
      };
    }

    const focusedFeatures = focusUnitSlug
      ? geoData.features.filter((f) => f.properties.slug === focusUnitSlug)
      : [];

    const fitTarget: FeatureCollection<Geometry, GeoFeatureProperties> =
      focusedFeatures.length > 0
        ? { type: "FeatureCollection", features: focusedFeatures }
        : geoData;

    const pad = focusedFeatures.length > 0 ? 28 : 14;
    const proj = geoMercator().fitExtent(
      [
        [pad, pad],
        [svgWidth - pad, svgHeight - pad],
      ],
      fitTarget
    );
    const pathGenerator = geoPath(proj);

    let anyUnmatched = false;
    const mapped = geoData.features.map((feature, idx) => {
      const props = feature.properties;
      const slug = props.slug ?? null;
      if (slug === null) anyUnmatched = true;
      const unit = slug ? unitBySlug.get(slug) : undefined;
      const d = pathGenerator(feature) ?? "";
      const centroid = pathGenerator.centroid(feature);
      const featureKey = slug
        ? `${slug}__poly-${idx}`
        : `unmatched-${idx}-${props.grid3_name ?? props.name ?? idx}`;
      const isContext = Boolean(
        (focusUnitSlug && slug !== focusUnitSlug) ||
          (memberUnitSet && (!slug || !memberUnitSet.has(slug)))
      );
      return {
        featureKey,
        slug,
        name: unit?.name ?? props.name,
        d,
        centroid,
        unit,
        isContext,
      };
    });

    return {
      paths: mapped,
      projection: proj,
      hasUnmatchedPolygons: anyUnmatched,
      missingFocusPolygon: Boolean(focusUnitSlug && focusedFeatures.length === 0),
    };
  }, [geoData, unitBySlug, focusUnitSlug, memberUnitSet, svgWidth, svgHeight]);

  const puDots = useMemo(() => {
    if (!projection || !showPollingUnits || locatedPus.length === 0) return [];
    const out: Array<{
      pu: PuDirectoryEntry;
      x: number;
      y: number;
      seeded: UnitResult | null;
    }> = [];
    for (const pu of locatedPus) {
      if (pu.lat === null || pu.lon === null) continue;
      const coords = projection([pu.lon, pu.lat]);
      if (!coords) continue;
      const [x, y] = coords;
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      out.push({
        pu,
        x,
        y,
        seeded: seededPuMap.get(pu.code) ?? null,
      });
    }
    return out;
  }, [projection, showPollingUnits, locatedPus, seededPuMap]);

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

  const activeTarget = selectedTarget ?? hoveredTarget;
  const activeSlug = activeTarget?.kind === "unit" ? activeTarget.slug : null;
  const activePaths = useMemo(() => {
    if (!activeTarget) return [];
    if (activeTarget.kind === "unit") {
      return paths.filter((p) => p.slug === activeTarget.slug);
    }
    if (activeTarget.kind === "unmatched") {
      return paths.filter((p) => p.featureKey === activeTarget.key);
    }
    return [];
  }, [activeTarget, paths]);
  const activePath = activePaths[0] ?? null;
  const activeUnit =
    activeTarget?.kind === "unit"
      ? unitBySlug.get(activeTarget.slug) ?? null
      : activeTarget?.kind === "pu"
        ? seededPuMap.get(activeTarget.pu.code) ?? null
        : null;
  const activePuSummary =
    activeTarget?.kind === "pu" && puSummary ? puSummary.get(activeTarget.pu.code) ?? null : null;
  const activeFeatureName =
    activeTarget?.kind === "pu"
      ? activeTarget.pu.name
      : activeTarget?.kind === "unmatched"
        ? activeTarget.name
        : activePath?.name ?? activeUnit?.name ?? "";

  const activePartyRows = useMemo(() => {
    if (!activeUnit || activeUnit.call_status === "no_results" || activeUnit.valid_votes <= 0) {
      return [];
    }
    const entries = Object.entries(activeUnit.votes_by_party ?? {})
      .filter(([, votes]) => votes > 0)
      .sort((a, b) => b[1] - a[1]);

    if (entries.length === 0 && activeUnit.leader_party) {
      const resolved = resolvePartyColors(
        activeUnit.leader_party,
        partiesMap,
        activeUnit.leader_color,
        activeUnit.leader_tint
      );
      return [
        {
          party: activeUnit.leader_party,
          pct: activeUnit.leader_pct,
          color: resolved.color,
        },
      ];
    }

    return entries.slice(0, 3).map(([party, votes]) => {
      const resolved = resolvePartyColors(party, partiesMap);
      return {
        party,
        pct: (votes / activeUnit.valid_votes) * 100,
        color: resolved.color,
      };
    });
  }, [activeUnit, partiesMap]);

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

  function handleUnitActivate(slug: string) {
    if (didDragRef.current) {
      return;
    }
    const target: ActiveMapTarget = { kind: "unit", key: slug, slug };
    const pointerType = lastPointerTypeRef.current;
    if (pointerType === "touch" || pointerType === "pen") {
      if (selectedTarget?.kind === "unit" && selectedTarget.slug === slug) {
        onSelectUnit(slug);
      } else {
        pointerPosRef.current = null;
        setSelectedTarget(target);
        setHoveredTarget(target);
      }
      return;
    }
    onSelectUnit(slug);
  }

  function handlePuActivate(pu: PuDirectoryEntry, seeded: UnitResult | null) {
    if (didDragRef.current) {
      return;
    }
    const target: ActiveMapTarget = { kind: "pu", key: `pu:${pu.code}`, pu };
    const pointerType = lastPointerTypeRef.current;
    if (pointerType === "touch" || pointerType === "pen") {
      if (selectedTarget?.kind === "pu" && selectedTarget.pu.code === pu.code && onSelectPollingUnit) {
        onSelectPollingUnit(pu, seeded);
      } else {
        pointerPosRef.current = null;
        setSelectedTarget(target);
        setHoveredTarget(target);
      }
      return;
    }
    setSelectedTarget(target);
    setHoveredTarget(target);
    if (onSelectPollingUnit) {
      onSelectPollingUnit(pu, seeded);
    }
  }

  const isAtDefaultZoom =
    transform.k <= MIN_MAP_ZOOM && transform.x === 0 && transform.y === 0;
  const mobileHeightClass =
    unitKindLabel === "LGA" || unitKindLabel === "Ward"
      ? "min-h-[60vh] sm:min-h-0"
      : "min-h-[50vh] sm:min-h-0";
  const svgSizeClass = isFullScreen
    ? "w-full h-[65vh] sm:h-[75vh] block select-none touch-none"
    : unitKindLabel === "LGA" || unitKindLabel === "Ward"
      ? "w-full h-[60vh] sm:h-auto block select-none touch-none"
      : "w-full h-[50vh] sm:h-auto block select-none touch-none";

  const showCoverageLine = pollingUnits.length > 0 && (showPollingUnits || Boolean(focusUnitSlug));
  const activeDotTiers = useMemo(
    () => PU_TIER_LEGEND_ITEMS.filter((item) => puCoverage.byTier[item.tier] > 0),
    [puCoverage.byTier]
  );
  const placeDotsShown = showCoverageLine && puCoverage.byTier.place > 0 && puDots.length > 0;
  const osmAttrib =
    "Place-name estimates: GRID3/NMIS facilities (CC BY 4.0), © OpenStreetMap contributors (ODbL 1.0)";
  const effectiveMapSourceNote = useMemo(() => {
    const base = mapSourceNote?.trim() ?? "";
    if (placeDotsShown && !base.includes("OpenStreetMap")) {
      return base ? `${base} · ${osmAttrib}` : osmAttrib;
    }
    return base;
  }, [mapSourceNote, placeDotsShown]);

  const mapContent = (
    <div className={isFullScreen ? "flex flex-col flex-1 gap-4" : "flex flex-col md:flex-row md:items-center gap-5"}>
      {/* Map SVG container */}
      <div
        tabIndex={0}
        role="region"
        aria-label={`${title} interactive map controls and canvas`}
        onKeyDown={handleMapKeyDown}
        className={`relative flex-1 min-w-0 bg-white focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#333333] ${
          isFullScreen ? "flex flex-col" : mobileHeightClass
        }`}
      >
        {/* Plain 1px #333 zoom/reset/PU-toggle/fullscreen controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Map zoom controls">
            <button
              type="button"
              onClick={zoomIn}
              disabled={transform.k >= MAX_MAP_ZOOM}
              aria-label="Zoom in"
              title="Zoom in (+)"
              className="px-2.5 py-0.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[12px] font-bold text-[#333333] disabled:opacity-40 cursor-pointer"
            >
              +
            </button>
            <button
              type="button"
              onClick={zoomOut}
              disabled={transform.k <= MIN_MAP_ZOOM}
              aria-label="Zoom out"
              title="Zoom out (-)"
              className="px-2.5 py-0.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[12px] font-bold text-[#333333] disabled:opacity-40 cursor-pointer"
            >
              −
            </button>
            <button
              type="button"
              onClick={resetZoom}
              disabled={isAtDefaultZoom}
              aria-label="Reset map zoom"
              title="Reset zoom (0)"
              className="px-2.5 py-0.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[12px] font-semibold text-[#333333] disabled:opacity-40 cursor-pointer"
            >
              Reset
            </button>
            <span
              className="text-[11px] text-[#666666] tabular-nums ml-1"
              data-testid="map-zoom-level"
            >
              {transform.k.toFixed(1)}×
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {showPollingUnitsToggle && (
              <button
                type="button"
                onClick={() => {
                  userToggledPuRef.current = true;
                  setShowPollingUnits((prev) => {
                    if (prev && activeTarget?.kind === "pu") {
                      setSelectedTarget(null);
                      setHoveredTarget(null);
                    }
                    return !prev;
                  });
                }}
                aria-pressed={showPollingUnits}
                className={`px-2.5 py-0.5 border border-[#333333] text-[12px] font-semibold cursor-pointer ${
                  showPollingUnits
                    ? "bg-[#333333] text-white"
                    : "bg-white text-[#333333] hover:bg-[#F4F4F4]"
                }`}
              >
                Polling units{puCoverage.located > 0 ? ` (${formatNumber(puCoverage.located)})` : ""}
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsFullScreen((prev) => !prev)}
              aria-pressed={isFullScreen}
              className="px-2.5 py-0.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[12px] font-semibold text-[#333333] cursor-pointer"
            >
              {isFullScreen ? "Exit full screen" : "Full screen map"}
            </button>
          </div>
        </div>

        {missingFocusPolygon && (
          <p className="bg-[#F4F4F4] border-l-2 border-[#999999] px-3 py-2 text-[12px] text-[#666666] mb-2">
            No matched GRID3 boundary polygon for this INEC ward; showing LGA context.
          </p>
        )}

        {geoError ? (
          <div className="p-6 text-center text-[13px] text-[#B5443B] border border-[#EEEEEE]">
            {geoError}
          </div>
        ) : !geoData ? (
          <div className="h-[50vh] sm:h-[460px] flex items-center justify-center bg-[#EEEEEE] text-[13px] text-[#666666]">
            Loading boundary geometry…
          </div>
        ) : (
          <div
            ref={mapStageRef}
            data-testid="map-stage"
            className="relative border border-[#EEEEEE] bg-white overflow-hidden map-canvas-enter"
          >
            <svg
              ref={svgRef}
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              preserveAspectRatio="xMidYMid meet"
              onPointerDown={handleSvgPointerDown}
              className={svgSizeClass}
              key={geojsonUrl}
              role="img"
              aria-label={`${title}. Interactive choropleth map. Use Tab and Enter to inspect a ${unitKindLabel}, or + / - / 0 and arrow keys to zoom and pan.`}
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

              <g data-testid="map-viewport-group" transform={formatMapTransform(transform)}>
                <g>
                  {paths.map((item) => {
                    if (item.isContext) {
                      return (
                        <path
                          key={item.featureKey}
                          d={item.d}
                          fill="#F5F5F5"
                          stroke="#DDDDDD"
                          strokeWidth={0.8}
                          vectorEffect="non-scaling-stroke"
                          pointerEvents="none"
                        />
                      );
                    }

                    const u = item.unit;
                    const isUnmatched = item.slug === null;

                    let fill = NO_RESULTS_FILL;
                    let showHatch = false;

                    if (isUnmatched) {
                      fill = NO_RESULTS_FILL;
                    } else if (qualifying25Set && highlight25Candidate && item.slug) {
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

                    const targetForItem: ActiveMapTarget = isUnmatched
                      ? { kind: "unmatched", key: item.featureKey, name: item.name }
                      : { kind: "unit", key: item.featureKey, slug: item.slug as string };

                    const ariaDesc = isUnmatched
                      ? `${item.name}: No INEC ward matched`
                      : u
                        ? `${item.name}: ${
                            u.call_status === "no_results"
                              ? "No results yet"
                              : `${u.leader_party ?? "Leader"} ${formatPct(u.leader_pct)}, margin ${formatPct(u.margin_pct)}, ${formatPct(u.reporting_pct, 0)} in, ${callStatusLabel(u.call_status)}`
                          }${focusUnitSlug ? "" : ". Press Enter to inspect."}`
                        : `${item.name}${focusUnitSlug ? "" : ". Press Enter to inspect."}`;

                    return (
                      <g key={item.featureKey}>
                        <path
                          d={item.d}
                          data-unit-slug={item.slug ?? undefined}
                          data-unmatched-key={isUnmatched ? item.featureKey : undefined}
                          fill={fill}
                          stroke={focusUnitSlug ? "#666666" : "#FFFFFF"}
                          strokeWidth={1}
                          vectorEffect="non-scaling-stroke"
                          tabIndex={0}
                          role={isUnmatched || focusUnitSlug ? undefined : "button"}
                          aria-label={ariaDesc}
                          className={`map-unit focus:outline-none ${
                            isUnmatched || focusUnitSlug ? "cursor-default" : "cursor-pointer"
                          }`}
                          onPointerEnter={(e) => {
                            if (e.pointerType === "mouse") {
                              setHoveredTarget(targetForItem);
                              updateTooltipPosition(e.clientX, e.clientY, targetForItem);
                            }
                          }}
                          onPointerMove={(e) => {
                            if (e.pointerType === "mouse") {
                              updateTooltipPosition(e.clientX, e.clientY, targetForItem);
                            }
                          }}
                          onPointerLeave={(e) => {
                            if (e.pointerType === "mouse") {
                              pointerPosRef.current = null;
                              setHoveredTarget((cur) =>
                                cur && cur.key === targetForItem.key ? null : cur
                              );
                            }
                          }}
                          onFocus={() => {
                            pointerPosRef.current = null;
                            setHoveredTarget(targetForItem);
                          }}
                          onBlur={() =>
                            setHoveredTarget((cur) =>
                              cur && cur.key === targetForItem.key ? null : cur
                            )
                          }
                          onClick={
                            isUnmatched || focusUnitSlug || !item.slug
                              ? undefined
                              : () => handleUnitActivate(item.slug as string)
                          }
                          onKeyDown={
                            isUnmatched || focusUnitSlug || !item.slug
                              ? undefined
                              : (e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    onSelectUnit(item.slug as string);
                                  }
                                }
                          }
                        />
                        {showHatch && (
                          <path
                            d={item.d}
                            fill="url(#hatch-too-early)"
                            pointerEvents="none"
                            stroke="#FFFFFF"
                            strokeWidth={1}
                            vectorEffect="non-scaling-stroke"
                          />
                        )}
                      </g>
                    );
                  })}
                </g>

                {/* Crisp 1.5px #333333 outline on hovered/selected unit (all polygons if multi-polygon ward) */}
                {activePaths.map((ap) => (
                  <path
                    key={`active-${ap.featureKey}`}
                    d={ap.d}
                    fill="none"
                    stroke="#333333"
                    strokeWidth={1.5}
                    vectorEffect="non-scaling-stroke"
                    pointerEvents="none"
                  />
                ))}

                {/* Polling Unit location dots (estimates drawn beneath verified dots, zoom-scaled) */}
                {showPollingUnits && puDots.length > 0 && (
                  <g data-testid="pu-dots-layer">
                    {puDots.map((dot) => {
                      const isActiveDot =
                        activeTarget?.kind === "pu" && activeTarget.pu.code === dot.pu.code;
                      const dotTarget: ActiveMapTarget = {
                        kind: "pu",
                        key: `pu:${dot.pu.code}`,
                        pu: dot.pu,
                      };
                      const dotStyle = getPuDotStyle(dot.pu.tier, isActiveDot);
                      const baseR = dotStyle.radius / transform.k;
                      const strokeW = dotStyle.strokeWidth / transform.k;
                      const tierText = formatPuTierTooltipText(dot.pu.tier, dot.pu.src);
                      const dotAria = `${dot.pu.name} (${dot.pu.code}). ${tierText}. ${
                        puSummary?.get(dot.pu.code)
                          ? describePuSummary(puSummary.get(dot.pu.code)!)
                          : dot.seeded
                            ? dot.seeded.call_status === "no_results"
                              ? "No results collated yet."
                              : `Leader ${dot.seeded.leader_party ?? "—"} ${formatPct(dot.seeded.leader_pct)}.`
                            : "Result loads on click."
                      }`;

                      return (
                        <g key={`pu-${dot.pu.code}`}>
                          {dotStyle.hasRing && (
                            <circle
                              data-pu-ring={dot.pu.code}
                              cx={dot.x}
                              cy={dot.y}
                              r={dotStyle.ringRadius / transform.k}
                              fill="none"
                              stroke={dotStyle.ringStroke}
                              strokeWidth={dotStyle.ringStrokeWidth / transform.k}
                              pointerEvents="none"
                            />
                          )}
                          <circle
                            data-pu-code={dot.pu.code}
                            data-pu-tier={dot.pu.tier ?? undefined}
                            cx={dot.x}
                            cy={dot.y}
                            r={baseR}
                            fill={dotStyle.fill}
                            stroke={dotStyle.stroke}
                            strokeWidth={strokeW}
                            tabIndex={0}
                            role="button"
                            aria-label={dotAria}
                            className="cursor-pointer focus:outline-none"
                            onPointerEnter={(e) => {
                              if (e.pointerType === "mouse") {
                                setHoveredTarget(dotTarget);
                                updateTooltipPosition(e.clientX, e.clientY, dotTarget);
                              }
                            }}
                            onPointerMove={(e) => {
                              if (e.pointerType === "mouse") {
                                updateTooltipPosition(e.clientX, e.clientY, dotTarget);
                              }
                            }}
                            onPointerLeave={(e) => {
                              if (e.pointerType === "mouse") {
                                pointerPosRef.current = null;
                                setHoveredTarget((cur) =>
                                  cur && cur.key === dotTarget.key ? null : cur
                                );
                              }
                            }}
                            onFocus={() => {
                              pointerPosRef.current = null;
                              setHoveredTarget(dotTarget);
                            }}
                            onBlur={() =>
                              setHoveredTarget((cur) =>
                                cur && cur.key === dotTarget.key ? null : cur
                              )
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              handlePuActivate(dot.pu, dot.seeded);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                e.stopPropagation();
                                handlePuActivate(dot.pu, dot.seeded);
                              }
                            }}
                          />
                        </g>
                      );
                    })}
                  </g>
                )}

                {/* Subtle FCT / small-state labels */}
                {unitKindLabel === "State" &&
                  paths.map((item) => {
                    if (
                      !item.slug ||
                      (!["lagos", "fct", "abia", "anambra", "imo", "ebonyi", "ekiti"].includes(
                        item.slug
                      ) &&
                        activeSlug !== item.slug)
                    ) {
                      return null;
                    }
                    const [cx, cy] = item.centroid;
                    if (Number.isNaN(cx) || Number.isNaN(cy)) return null;
                    const labelSize = 9 / Math.max(1, Math.sqrt(transform.k));
                    return (
                      <text
                        key={`lbl-${item.featureKey}`}
                        x={cx}
                        y={cy}
                        textAnchor="middle"
                        dominantBaseline="central"
                        pointerEvents="none"
                        fontSize={labelSize}
                        className="font-bold fill-[#333333]"
                        style={{
                          paintOrder: "stroke",
                          stroke: "#FFFFFF",
                          strokeWidth: 2.5 / Math.max(1, Math.sqrt(transform.k)),
                          strokeLinejoin: "round",
                        }}
                      >
                        {item.slug === "fct" ? "FCT" : item.name}
                      </text>
                    );
                  })}
              </g>
            </svg>
        {activeTarget && (
          <div
            ref={tooltipRef}
            role="status"
            aria-live="polite"
            data-testid="map-tooltip"
            data-side={tooltipPos?.side ?? "right"}
            className={`map-tooltip absolute z-20 w-56 max-w-[calc(100%-16px)] bg-white border border-[#CCCCCC] p-3 text-[#333333] shadow-none ${
              selectedTarget ? "pointer-events-auto" : "pointer-events-none"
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
                  {activeFeatureName}
                </p>
                {activeTarget.kind === "pu" && (
                  <p className="text-[10.5px] text-[#666666] tabular-nums mt-0.5">
                    {activeTarget.pu.code}
                  </p>
                )}
              </div>
              {selectedTarget && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTarget(null);
                    setHoveredTarget(null);
                  }}
                  aria-label="Close unit summary"
                  className="text-[11px] text-[#666666] hover:text-[#000000] leading-none cursor-pointer shrink-0"
                >
                  ×
                </button>
              )}
            </div>

            {activeTarget.kind === "unmatched" ? (
              <p className="text-[11px] text-[#787878]">No INEC ward matched</p>
            ) : activeTarget.kind === "pu" ? (
              <div className="space-y-1.5 text-[11.5px]">
                <p className="text-[10.5px] text-[#666666]">
                  {formatPuTierTooltipText(activeTarget.pu.tier, activeTarget.pu.src)}
                </p>
                {activePuSummary ? (
                  <PuSummaryTooltipBody unit={activePuSummary} partiesMap={partiesMap} />
                ) : puSummaryLoading ? (
                  <p
                    data-testid="pu-tooltip-loading"
                    className="text-[11px] text-[#787878] pt-1 border-t border-[#EEEEEE]"
                  >
                    Loading result…
                  </p>
                ) : activeUnit && activeUnit.call_status !== "no_results" ? (
                  <div className="space-y-1 pt-1 border-t border-[#EEEEEE] text-[12px]">
                    {activePartyRows.map((row) => (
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
                    <div className="pt-1 border-t border-[#EEEEEE] flex items-center justify-between text-[11px] text-[#666666]">
                      <span>{formatNumber(activeUnit.valid_votes)} valid votes</span>
                      <DataStatusText status={activeUnit.status} />
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-[#787878] pt-1 border-t border-[#EEEEEE]">
                    Click dot to view this unit&apos;s result
                  </p>
                )}

                {selectedTarget?.kind === "pu" && onSelectPollingUnit && (
                  <div className="pt-1.5 border-t border-[#EEEEEE]">
                    <button
                      type="button"
                      onClick={() => onSelectPollingUnit(selectedTarget.pu, activeUnit)}
                      className="text-[12px] font-semibold text-[#4774CC] hover:underline cursor-pointer"
                    >
                      View PU result ›
                    </button>
                  </div>
                )}
              </div>
            ) : activeUnit && activeUnit.call_status !== "no_results" ? (
              <div className="space-y-1 text-[12px]">
                {activePartyRows.map((row) => (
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
                    {formatNumber(activeUnit.registered_voters)}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] italic text-[#999999]">
                  <span>{formatPct(activeUnit.reporting_pct, 0)} in</span>
                  <span className="not-italic text-[#666666]">
                    {callStatusLabel(activeUnit.call_status)}
                  </span>
                </div>

                {highlight25Candidate && activeSlug && (
                  <div className="pt-1 border-t border-[#EEEEEE] text-[11px] text-[#333333]">
                    {qualifying25Set?.has(activeSlug)
                      ? `✓ ${highlight25Candidate.party} ≥25%`
                      : `${highlight25Candidate.party} <25%`}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-[#787878]">No results collated yet</p>
            )}

            {selectedTarget?.kind === "unit" && activeSlug && !focusUnitSlug && (
              <div className="pt-2 mt-2 border-t border-[#EEEEEE]">
                <button
                  type="button"
                  onClick={() => onSelectUnit(activeSlug)}
                  className="text-[12px] font-semibold text-[#4774CC] hover:underline cursor-pointer"
                >
                  View {unitKindLabel} ›
                </button>
              </div>
            )}
          </div>
        )}
          </div>
        )}

        <p className="text-[11px] text-[#787878] mt-1.5">
          <span className="hidden sm:inline">
            Ctrl/Cmd + scroll or +/− to zoom · Arrow keys to pan
            {focusUnitSlug ? " · Hover or click a dot to inspect" : ` · Click a ${unitKindLabel} to open`}
          </span>
          <span className="sm:hidden">
            Pinch or +/− to zoom · Drag to pan
            {focusUnitSlug ? " · Tap a dot to inspect" : ` · Tap a ${unitKindLabel} to inspect`}
          </span>
        </p>

        {showCoverageLine && (
          <div className="mt-1.5 space-y-1">
            {activeDotTiers.length > 0 && (
              <div
                data-testid="pu-tier-legend"
                aria-label="Polling unit location precision legend"
                className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#666666]"
              >
                {activeDotTiers.map((item) => {
                  const st = getPuDotStyle(item.tier);
                  return (
                    <span key={item.tier} className="inline-flex items-center gap-1.5">
                      <svg
                        width="14"
                        height="14"
                        viewBox="-7 -7 14 14"
                        aria-hidden="true"
                        className="shrink-0"
                      >
                        {st.hasRing && (
                          <circle
                            cx={0}
                            cy={0}
                            r={st.ringRadius * 1.1}
                            fill="none"
                            stroke={st.ringStroke}
                            strokeWidth={1}
                          />
                        )}
                        <circle
                          cx={0}
                          cy={0}
                          r={st.radius * 1.15}
                          fill={st.fill}
                          stroke={item.tier === "verified" || item.tier === "corrected" ? "#FFFFFF" : st.stroke}
                          strokeWidth={item.tier === "verified" || item.tier === "corrected" ? 0.8 : 1.1}
                        />
                      </svg>
                      <span>{item.label}</span>
                    </span>
                  );
                })}
              </div>
            )}
            <p className="text-[12px] text-[#666666] tabular-nums" data-testid="pu-coverage-note">
              {formatPuCoverageText(puCoverage)}
            </p>
          </div>
        )}

        {effectiveMapSourceNote && (
          <p className="text-[11px] text-[#787878] mt-1" data-testid="map-source-note">
            {effectiveMapSourceNote}
          </p>
        )}
      </div>

      {/* Vertical square-swatch legend to the right on desktop, under on mobile */}
      <aside
        aria-label="Map legend"
        className={`${isFullScreen ? "w-full border-t border-[#EEEEEE] pt-3" : "md:w-44 shrink-0"} text-[12px] text-[#666666] space-y-2.5`}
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
                <span>
                  {hasUnmatchedPolygons ? "No results / Unmatched" : "No results"}
                </span>
              </div>
            </div>
          </div>
        )}
      </aside>
    </div>
  );

  if (geoNotFound && unitKindLabel === "Ward") {
    return (
      <section aria-label={title} className="space-y-3">
        <div className="dotted-line pb-1">
          <h3 className="text-[19.6px] font-bold text-[#333333]">{title}</h3>
        </div>
        <p
          data-testid="map-404-note"
          role="status"
          className="bg-[#F4F4F4] border-l-2 border-[#999999] px-3 py-2 text-[12.6px] text-[#666666]"
        >
          Ward boundary map is unavailable for this LGA; ward and polling unit results are shown in
          the table{hideTableOn404 ? " below." : "."}
        </p>
        {!hideTableOn404 && (
          <div className="table-scroll overflow-x-auto">
            <table className="w-full text-left border-collapse text-[12.6px]">
              <thead>
                <tr className="border-b-2 border-[#EEEEEE] text-[11px] uppercase tracking-[0.05em] text-[#666666]">
                  <th className="py-2 pr-3 font-normal">{unitKindLabel}</th>
                  <th className="py-2 px-2 font-normal text-right">% in</th>
                  <th className="py-2 px-3 font-normal">Leader</th>
                  <th className="py-2 px-3 text-right font-normal">Lead %</th>
                  <th className="py-2 px-3 text-right font-normal">Margin</th>
                  <th className="py-2 px-3 text-right font-normal">Votes</th>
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
                    <tr key={u.slug} className="news-row hover:bg-[#F4F4F4]">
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
            Accessible table ({units.length})
          </button>
        </div>
      </div>

      {viewMode === "map" ? (
        mapContent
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
                  <tr key={u.slug} className="news-row hover:bg-[#F4F4F4]">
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

function describePuSummary(unit: PuSummaryUnit): string {
  if (!unit.has_result) return "No results collated yet.";
  const lead = unit.party_pcts[0];
  return lead ? `Leader ${lead.party} ${formatPct(lead.pct)}.` : "Result available.";
}

function PuSummaryTooltipBody({
  unit,
  partiesMap,
}: {
  unit: PuSummaryUnit;
  partiesMap?: Record<string, PartyMeta>;
}) {
  if (!unit.has_result) {
    return (
      <p
        data-testid="pu-tooltip-no-result"
        className="text-[11px] text-[#787878] pt-1 border-t border-[#EEEEEE]"
      >
        No results collated yet
      </p>
    );
  }
  return (
    <div data-testid="pu-tooltip-result" className="space-y-1 pt-1 border-t border-[#EEEEEE] text-[12px]">
      {unit.party_pcts.map((row) => {
        const resolved = resolvePartyColors(row.party, partiesMap);
        return (
          <div key={row.party} className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <span className="w-2.5 h-2.5 shrink-0" style={{ backgroundColor: resolved.color }} />
              <span className="text-[#333333] truncate">{row.party}</span>
            </span>
            <span
              className="tabular-nums font-semibold text-[#333333]"
              data-testid={`pu-tooltip-pct-${row.party}`}
            >
              {formatPct(row.pct)}
            </span>
          </div>
        );
      })}
      <div className="pt-1 border-t border-[#EEEEEE] flex items-center justify-between text-[11px] text-[#666666]">
        <span>{formatNumber(unit.valid_votes)} valid votes</span>
        <DataStatusText status={unit.status as UnitResult["status"]} />
      </div>
      {unit.is_generated_demo && (
        <p className="text-[10.5px] text-[#787878]">Demo result generated for this unit</p>
      )}
    </div>
  );
}
