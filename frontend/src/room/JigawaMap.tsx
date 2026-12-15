"use client";

import { geoMercator, geoPath } from "d3-geo";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { Skeleton } from "@/components/Skeleton";
import { placeTooltip } from "@/lib/tooltip-position";
import {
  loadLgaShapes,
  loadWardShapes,
  type LgaProps,
  type WardProps,
} from "./jigawa-geo";
import type { MapStatus } from "./types";

/** One colour per polling-unit state, used on the map, in legends and in counts. */
export const STATUS_COLOURS: Record<MapStatus, string> = {
  none: "#CCCCCC",
  checked_in: "#9DC3E6",
  opened: "#4774CC",
  closed: "#8A5A00",
  result_in: "#007A33",
  silent: "#333333",
  incident: "#E0221E",
};

export const STATUS_LABELS: Record<MapStatus, string> = {
  none: "No report yet",
  checked_in: "Checked in",
  opened: "Opened",
  closed: "Closed",
  result_in: "Result in",
  silent: "Silent",
  incident: "Open incident",
};

export interface MapPoint {
  code: string;
  lat: number;
  lon: number;
  color: string;
  label?: string;
}

/** Wards of the focused LGA: drawn over it with their own borders, labels and tooltips. */
export interface MapWards {
  fill: (code: string) => string;
  detail?: (code: string) => string[];
  onSelect?: (code: string) => void;
  selected?: string | null;
}

/** An agent whose latest position is far from their unit: drawn as a triangle. */
export interface MapAgent {
  id: number;
  unitCode: string;
  lat: number;
  lon: number;
  unitLat: number;
  unitLon: number;
  title: string;
  detail: string[];
}

export interface MapAgents {
  markers: MapAgent[];
  onSelect?: (unitCode: string) => void;
}

/** Not a polling-unit status colour, so an agent never reads as a unit. */
export const AGENT_AWAY_COLOUR = "#7B2CBF";

export interface JigawaMapProps {
  lgaFill: (slug: string) => string;
  lgaLabel?: (slug: string) => string;
  /** Tooltip lines for an LGA (reported share, leader, turnout, incidents). */
  lgaDetail?: (slug: string) => string[];
  /** With `focusLga`: draw that LGA's wards. */
  wards?: MapWards;
  points?: MapPoint[];
  /** Agents away from their unit (desk only). */
  agents?: MapAgents;
  onSelectLga?: (slug: string) => void;
  onSelectPoint?: (code: string) => void;
  selectedLga?: string | null;
  /** Zoom the map to this LGA. */
  focusLga?: string | null;
  height?: number;
  legend?: { label: string; color: string }[];
  ariaLabel: string;
}

const WIDTH = 800;
const DOT_RADIUS = 2.4;
const HIT_RADIUS = 7;
const TIP_W = 260;
/** Borders: dark enough to read on every fill, so LGAs and wards stand apart. */
const LGA_BORDER = "#333333";
const WARD_BORDER = "#333333";
const FOCUS_OUTLINE = "#1A1A1A";
const FADED_FILL = "#F4F4F4";
const FADED_BORDER = "#BDBDBD";

interface Tip {
  x: number;
  y: number;
  title: string;
  body: string[];
}

function triangle(x: number, y: number, r: number): string {
  const h = r * 0.866;
  return `M${x.toFixed(1)},${(y - r).toFixed(1)}L${(x + h).toFixed(1)},${(y + r / 2).toFixed(1)}L${(x - h).toFixed(1)},${(y + r / 2).toFixed(1)}Z`;
}

function circle(x: number, y: number, r: number): string {
  const nx = x - r;
  return `M${nx.toFixed(1)},${y.toFixed(1)}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`;
}

/**
 * Lean map of Jigawa's 27 LGAs with optional polling-unit dots. LGA shapes are focusable
 * buttons; dots are drawn as one path per colour so ~4,500 of them stay fast.
 */
export function JigawaMap({
  lgaFill,
  lgaLabel,
  lgaDetail,
  wards,
  points,
  agents,
  onSelectLga,
  onSelectPoint,
  selectedLga = null,
  focusLga = null,
  height = 560,
  legend,
  ariaLabel,
}: JigawaMapProps) {
  const [shapes, setShapes] = useState<FeatureCollection<
    Geometry,
    LgaProps
  > | null>(null);
  const [failed, setFailed] = useState(false);
  const [wardShapes, setWardShapes] = useState<{
    lga: string;
    fc: FeatureCollection<Geometry, WardProps>;
  } | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    let active = true;
    loadLgaShapes()
      .then((fc) => active && setShapes(fc))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  const wardLga = wards && focusLga ? focusLga : null;
  useEffect(() => {
    if (!wardLga) return;
    let active = true;
    loadWardShapes(wardLga)
      .then((fc) => active && setWardShapes({ lga: wardLga, fc }))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [wardLga]);
  const wardFeatures =
    wardLga && wardShapes?.lga === wardLga ? wardShapes.fc.features : [];

  const projection = useMemo(() => {
    if (!shapes) return null;
    const focus = focusLga
      ? shapes.features.find((f) => f.properties?.slug === focusLga)
      : undefined;
    return geoMercator().fitSize([WIDTH, height], focus ?? shapes);
  }, [shapes, height, focusLga]);
  const path = useMemo(
    () => (projection ? geoPath(projection) : null),
    [projection],
  );

  const projected = useMemo(() => {
    if (!projection || !points) return [];
    return points.flatMap((p) => {
      const xy = projection([p.lon, p.lat]);
      return xy ? [{ ...p, x: xy[0], y: xy[1] }] : [];
    });
  }, [projection, points]);

  const agentMarks = useMemo(() => {
    if (!projection || !agents) return [];
    return agents.markers.flatMap((a) => {
      const at = projection([a.lon, a.lat]);
      const unit = projection([a.unitLon, a.unitLat]);
      return at && unit
        ? [{ ...a, x: at[0], y: at[1], ux: unit[0], uy: unit[1] }]
        : [];
    });
  }, [projection, agents]);

  const dotGroups = useMemo(() => {
    const groups = new Map<string, { d: string[]; count: number }>();
    for (const p of projected) {
      const g = groups.get(p.color) ?? { d: [], count: 0 };
      g.d.push(circle(p.x, p.y, DOT_RADIUS));
      g.count += 1;
      groups.set(p.color, g);
    }
    return [...groups.entries()];
  }, [projected]);

  function showTip(
    clientX: number,
    clientY: number,
    title: string,
    body: string[] = [],
  ) {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    setTip({ x: clientX - rect.left, y: clientY - rect.top, title, body });
  }

  function focusTip(el: Element, title: string, body: string[]) {
    const box = el.getBoundingClientRect();
    showTip(box.left + box.width / 2, box.top + box.height / 2, title, body);
  }

  function svgCoords(
    clientX: number,
    clientY: number,
  ): { x: number; y: number } | null {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM?.();
    if (!svg || !ctm) return null;
    const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: pt.x, y: pt.y };
  }

  function nearestPoint(clientX: number, clientY: number) {
    const at = svgCoords(clientX, clientY);
    if (!at) return null;
    let best: (typeof projected)[number] | null = null;
    let bestDist = HIT_RADIUS * HIT_RADIUS;
    for (const p of projected) {
      const d = (p.x - at.x) ** 2 + (p.y - at.y) ** 2;
      if (d <= bestDist) {
        best = p;
        bestDist = d;
      }
    }
    return best;
  }

  function onDotsMove(e: MouseEvent<SVGGElement>) {
    const p = nearestPoint(e.clientX, e.clientY);
    if (p)
      showTip(e.clientX, e.clientY, p.label ?? p.code, p.label ? [p.code] : []);
  }

  function onDotsClick(e: MouseEvent<SVGGElement>) {
    const p = nearestPoint(e.clientX, e.clientY);
    if (p && onSelectPoint) {
      e.stopPropagation();
      onSelectPoint(p.code);
    }
  }

  function lgaName(feature: Feature<Geometry, LgaProps>): string {
    return feature.properties?.name ?? feature.properties?.slug ?? "";
  }

  function onLgaKey(e: KeyboardEvent<SVGPathElement>, slug: string) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelectLga?.(slug);
    }
  }

  const placement =
    tip && wrapRef.current
      ? placeTooltip({
          containerWidth: wrapRef.current.clientWidth || WIDTH,
          containerHeight: wrapRef.current.clientHeight || height,
          tipWidth: TIP_W,
          tipHeight: 26 + 18 * tip.body.length,
          point: { x: tip.x, y: tip.y },
        })
      : null;

  return (
    <div className="space-y-2">
      <div
        ref={wrapRef}
        role="group"
        aria-label={ariaLabel}
        className="relative w-full"
      >
        {failed ? (
          <p className="border border-[#EEEEEE] p-6 text-[14px] text-[#666666]">
            The map could not load. The figures beside it are still current.
          </p>
        ) : !shapes || !path ? (
          <Skeleton className="w-full aspect-[800/560]" />
        ) : (
          <svg
            ref={svgRef}
            data-focus={focusLga ?? undefined}
            viewBox={`0 0 ${WIDTH} ${height}`}
            className="map-canvas-enter block w-full h-auto"
            onMouseLeave={() => setTip(null)}
          >
            <g>
              {shapes.features.map((feature) => {
                const slug = feature.properties?.slug ?? "";
                const name = lgaName(feature);
                const label = lgaLabel?.(slug);
                const detail = lgaDetail?.(slug) ?? (label ? [label] : []);
                const selected = selectedLga === slug;
                // Once its wards are drawn they carry its border; the coarser LGA shape goes quiet.
                const underWards = slug === focusLga && wardFeatures.length > 0;
                const faded =
                  focusLga !== null && (slug !== focusLga || underWards);
                const aria = label
                  ? `${name} — ${label}`
                  : detail.length
                    ? `${name} — ${detail.join(", ")}`
                    : name;
                return (
                  <path
                    key={slug}
                    d={path(feature) ?? undefined}
                    role="button"
                    tabIndex={0}
                    aria-label={aria}
                    aria-pressed={selected}
                    data-faded={faded ? "true" : undefined}
                    fill={faded ? FADED_FILL : lgaFill(slug)}
                    stroke={
                      underWards
                        ? "none"
                        : selected
                          ? "#000000"
                          : faded
                            ? FADED_BORDER
                            : LGA_BORDER
                    }
                    strokeWidth={selected ? 2.5 : faded ? 1 : 1.3}
                    strokeLinejoin="round"
                    className="cursor-pointer outline-none transition-[fill] duration-300 hover:opacity-85 focus-visible:stroke-[#000000] focus-visible:[stroke-width:3]"
                    onClick={() => onSelectLga?.(slug)}
                    onKeyDown={(e) => onLgaKey(e, slug)}
                    onMouseMove={(e) =>
                      showTip(e.clientX, e.clientY, name, detail)
                    }
                    onFocus={(e) => focusTip(e.currentTarget, name, detail)}
                    onBlur={() => setTip(null)}
                  />
                );
              })}
            </g>
            {wards && wardFeatures.length > 0 && (
              <g data-wards-of={wardLga ?? undefined}>
                {/* LGA outlines are coarser than ward shapes, so the wards draw the LGA's border:
                    a heavy edge under every ward, whose inner half each neighbour's fill covers. */}
                <g data-ward-edge="" aria-hidden="true" pointerEvents="none">
                  {wardFeatures.map((feature) => (
                    <path
                      key={
                        feature.properties?.inec_code ??
                        feature.properties?.name
                      }
                      d={path(feature) ?? undefined}
                      fill="none"
                      stroke={FOCUS_OUTLINE}
                      strokeWidth={4.4}
                      strokeLinejoin="round"
                    />
                  ))}
                </g>
                <g>
                  {wardFeatures.map((feature) => {
                    const code = feature.properties?.inec_code ?? "";
                    const name = feature.properties?.name ?? code;
                    const detail = wards.detail?.(code) ?? [];
                    const selected = wards.selected === code;
                    const title = `${name} ward`;
                    return (
                      <path
                        key={code || name}
                        d={path(feature) ?? undefined}
                        role="button"
                        tabIndex={0}
                        aria-label={
                          detail.length
                            ? `${title} — ${detail.join(", ")}`
                            : title
                        }
                        aria-pressed={selected}
                        fill={wards.fill(code)}
                        stroke={selected ? "#000000" : WARD_BORDER}
                        strokeWidth={selected ? 2.2 : 1.2}
                        strokeLinejoin="round"
                        className="cursor-pointer outline-none transition-[fill] duration-300 hover:opacity-85 focus-visible:stroke-[#000000] focus-visible:[stroke-width:2.5]"
                        onClick={() => wards.onSelect?.(code)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            wards.onSelect?.(code);
                          }
                        }}
                        onMouseMove={(e) =>
                          showTip(e.clientX, e.clientY, title, detail)
                        }
                        onFocus={(e) =>
                          focusTip(e.currentTarget, title, detail)
                        }
                        onBlur={() => setTip(null)}
                      />
                    );
                  })}
                </g>
                <g aria-hidden="true" pointerEvents="none">
                  {wardFeatures.map((feature) => {
                    const [x, y] = path.centroid(feature);
                    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
                    return (
                      <text
                        key={
                          feature.properties?.inec_code ??
                          feature.properties?.name
                        }
                        x={x}
                        y={y}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fontSize={11}
                        fontWeight={600}
                        fill="#1A1A1A"
                        stroke="#FFFFFF"
                        strokeWidth={3}
                        paintOrder="stroke"
                      >
                        {feature.properties?.name}
                      </text>
                    );
                  })}
                </g>
              </g>
            )}
            {dotGroups.length > 0 && (
              <g
                aria-hidden="true"
                onMouseMove={onDotsMove}
                onClick={onDotsClick}
                className={onSelectPoint ? "cursor-pointer" : undefined}
              >
                {dotGroups.map(([color, g]) => (
                  <path
                    key={color}
                    data-dot-colour={color}
                    data-count={g.count}
                    d={g.d.join("")}
                    fill={color}
                    stroke="#FFFFFF"
                    strokeWidth={0.4}
                  />
                ))}
              </g>
            )}
            {agentMarks.length > 0 && (
              <g data-agents-away="">
                {agentMarks.map((a) => (
                  <line
                    key={`line-${a.id}`}
                    data-agent-line={a.id}
                    x1={a.x}
                    y1={a.y}
                    x2={a.ux}
                    y2={a.uy}
                    stroke={AGENT_AWAY_COLOUR}
                    strokeWidth={1.4}
                    strokeDasharray="4 3"
                    pointerEvents="none"
                  />
                ))}
                {agentMarks.map((a) => {
                  const label = `${a.title} — ${a.detail.join(", ")}`;
                  return (
                    <path
                      key={`agent-${a.id}`}
                      data-agent-away={a.id}
                      d={triangle(a.x, a.y, 7)}
                      role="button"
                      tabIndex={0}
                      aria-label={label}
                      fill="#FFFFFF"
                      stroke={AGENT_AWAY_COLOUR}
                      strokeWidth={2.2}
                      strokeLinejoin="round"
                      className="cursor-pointer outline-none focus-visible:[stroke-width:3.5]"
                      onMouseMove={(e) =>
                        showTip(e.clientX, e.clientY, a.title, a.detail)
                      }
                      onFocus={(e) =>
                        focusTip(e.currentTarget, a.title, a.detail)
                      }
                      onBlur={() => setTip(null)}
                      onClick={(e) => {
                        e.stopPropagation();
                        agents?.onSelect?.(a.unitCode);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          agents?.onSelect?.(a.unitCode);
                        }
                      }}
                    />
                  );
                })}
              </g>
            )}
          </svg>
        )}
        {tip && placement && (
          <div
            role="tooltip"
            className="map-tooltip pointer-events-none absolute z-10 border border-[#333333] bg-white px-2.5 py-1.5 text-[12px] shadow-sm"
            style={{
              left: placement.left,
              top: placement.top,
              maxWidth: TIP_W,
            }}
          >
            <p className="font-bold text-[#333333]">{tip.title}</p>
            {tip.body.map((line) => (
              <p key={line} className="text-[#666666]">
                {line}
              </p>
            ))}
          </div>
        )}
      </div>
      {legend && legend.length > 0 && (
        <ul
          aria-label="Map legend"
          className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[#333333]"
        >
          {legend.map((item) => (
            <li key={item.label} className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block w-3 h-3 rounded-full"
                style={{ backgroundColor: item.color }}
              />
              {item.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
