// What a map tooltip says about an LGA or ward. A figure with no reports is "—", never 0%.

import { formatWatShortTime } from "@/lib/format";
import type { MapAgent } from "./JigawaMap";
import { count, DASH, pct, REPORT_TYPE_LABELS } from "./format";
import type { RoomAgentAway, RoomTotals } from "./types";

/** "Leading: PDP 46.0% · APC 41.0%", always naming our party even when it is not in the top two. */
function leadingLine(t: RoomTotals, party: string): string {
  if (t.pus_reported === 0 || t.total_valid <= 0) return `Leading: ${DASH}`;
  const ranked = Object.entries(t.votes)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1]);
  if (ranked.length === 0) return `Leading: ${DASH}`;
  const shown = ranked.slice(0, 2);
  const ours = ranked.find(([p]) => p === party);
  if (ours && !shown.some(([p]) => p === party)) shown.push(ours);
  const parts = shown.map(([p, v]) => `${p} ${pct(v / t.total_valid)}`);
  return `${t.leader === "tie" ? "Tied: " : "Leading: "}${parts.join(" · ")}`;
}

/** Tooltip lines for an area: reported share, who leads, turnout and open incidents. */
export function areaTip(
  t: RoomTotals | undefined,
  party: string,
  /** `undefined` while unknown ("—"); `null` where the screen does not show incidents. */
  openIncidents: number | undefined | null,
): string[] {
  if (!t || t.pus_expected === 0) return ["No polling units in this race"];
  const share = t.pus_reported > 0 ? pct(t.reported_share) : `${DASH}%`;
  const lines = [
    `${count(t.pus_reported)} of ${count(t.pus_expected)} PUs reported (${share})`,
    leadingLine(t, party),
    `Turnout ${pct(t.turnout)}`,
  ];
  if (openIncidents !== null)
    lines.push(
      `Open incidents: ${openIncidents === undefined ? DASH : count(openIncidents)}`,
    );
  return lines;
}

/** Units with an open incident per ward code ("17/06/01"), from the coverage rows. */
export function incidentsByWard(
  units: readonly [string, string, ...unknown[]][] | undefined,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const u of units ?? []) {
    if (u[1] !== "incident") continue;
    const ward = u[0].split("/").slice(0, 3).join("/");
    out.set(ward, (out.get(ward) ?? 0) + 1);
  }
  return out;
}

/** Units per map status ("result_in", "silent", …) plus `total`, for one area. */
export type StatusCounts = Record<string, number>;

/** Tooltip lines for the coverage map: how many units are at each stage of the day. */
export function coverageTip(c: StatusCounts | undefined): string[] {
  if (!c || !c.total) return ["No polling units"];
  const n = (k: string) => count(c[k] ?? 0);
  return [
    `${n("total")} polling units`,
    `Results in ${n("result_in")} · Closed ${n("closed")} · Opened ${n("opened")}`,
    `Checked in ${n("checked_in")} · No report ${n("none")}`,
    `Silent ${n("silent")} · Open incidents ${n("incident")}`,
  ];
}

/** Status counts per ward code ("17/06/01"), from the coverage rows. */
export function statusCountsByWard(
  units: readonly [string, string, ...unknown[]][] | undefined,
): Map<string, StatusCounts> {
  const out = new Map<string, StatusCounts>();
  for (const u of units ?? []) {
    const ward = u[0].split("/").slice(0, 3).join("/");
    const c = out.get(ward) ?? { total: 0 };
    c.total = (c.total ?? 0) + 1;
    c[u[1]] = (c[u[1]] ?? 0) + 1;
    out.set(ward, c);
  }
  return out;
}

/** "1.8 km" for distances from a polling unit. */
export function kmText(metres: number): string {
  return `${(metres / 1000).toFixed(1)} km`;
}

/** Map markers for agents away from their unit, with their tooltip lines. */
export function agentMarkers(rows: RoomAgentAway[]): MapAgent[] {
  return rows.map((r) => ({
    id: r.agent_id,
    unitCode: r.unit_code,
    lat: r.lat,
    lon: r.lon,
    unitLat: r.unit_lat,
    unitLon: r.unit_lon,
    title: r.name,
    detail: [
      r.unit_name,
      `${kmText(r.distance_m)} from the unit`,
      `${REPORT_TYPE_LABELS[r.report_type] ?? r.report_type} · ${formatWatShortTime(new Date(r.server_time))}`,
    ],
  }));
}
