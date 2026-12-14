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
import { loadLgaShapes, type LgaProps } from "./jigawa-geo";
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

export interface JigawaMapProps {
  lgaFill: (slug: string) => string;
  lgaLabel?: (slug: string) => string;
  points?: MapPoint[];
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
const TIP_W = 220;
const TIP_H = 60;

interface Tip {
  x: number;
  y: number;
  title: string;
  body?: string;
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
  points,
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
    body?: string,
  ) {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    setTip({ x: clientX - rect.left, y: clientY - rect.top, title, body });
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
      showTip(
        e.clientX,
        e.clientY,
        p.label ?? p.code,
        p.label ? p.code : undefined,
      );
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
          tipHeight: TIP_H,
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
                const selected = selectedLga === slug;
                return (
                  <path
                    key={slug}
                    d={path(feature) ?? undefined}
                    role="button"
                    tabIndex={0}
                    aria-label={label ? `${name} — ${label}` : name}
                    aria-pressed={selected}
                    fill={lgaFill(slug)}
                    stroke={selected ? "#000000" : "#FFFFFF"}
                    strokeWidth={selected ? 2.5 : 1}
                    className="cursor-pointer outline-none transition-[fill] duration-300 hover:opacity-85 focus-visible:stroke-[#000000] focus-visible:[stroke-width:3]"
                    onClick={() => onSelectLga?.(slug)}
                    onKeyDown={(e) => onLgaKey(e, slug)}
                    onMouseMove={(e) =>
                      showTip(e.clientX, e.clientY, name, label)
                    }
                    onFocus={(e) => {
                      const box = e.currentTarget.getBoundingClientRect();
                      showTip(
                        box.left + box.width / 2,
                        box.top + box.height / 2,
                        name,
                        label,
                      );
                    }}
                    onBlur={() => setTip(null)}
                  />
                );
              })}
            </g>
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
            {tip.body && <p className="text-[#666666]">{tip.body}</p>}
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
