"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { PartyLogo } from "@/components/PartyLogo";
import { LoadingBlock, Skeleton } from "@/components/Skeleton";
import { getApiBaseUrl } from "@/lib/api";
import type { PartyMeta } from "@/lib/types";
import { count, DASH, leaderText, pct, reportedText } from "./format";
import { Headline } from "./Headline";
import {
  JigawaMap,
  STATUS_COLOURS,
  STATUS_LABELS,
  type MapPoint,
} from "./JigawaMap";
import { loadPuPoints, type PuPoint } from "./jigawa-geo";
import { LiveFeed } from "./LiveFeed";
import { agentMarkers, areaTip, incidentsByWard } from "./map-tips";
import { SetAsideList } from "./ReviewBar";
import { useRoom } from "./RoomShell";
import type {
  MapStatus,
  RoomAgentsAway,
  RoomCoverage,
  RoomFeed,
  RoomOverview,
  RoomRace,
  RoomTotals,
} from "./types";
import { useRoomPoll } from "./useRoomPoll";

/** Five steps of PDP green for "share of polling units with a result in". */
export const COVERAGE_STEPS = [
  "#E5F2EA",
  "#B3DAC2",
  "#66B585",
  "#2E9459",
  "#007A33",
];
const NO_DATA = "#EEEEEE";
const NO_LEADER = "#CCCCCC";
const TIE = "#999999";

export function coverageFill(t: RoomTotals | undefined): string {
  if (!t || t.pus_reported === 0 || t.reported_share === null) return NO_DATA;
  const step = Math.min(
    COVERAGE_STEPS.length - 1,
    Math.max(0, Math.ceil(t.reported_share * 5) - 1),
  );
  return COVERAGE_STEPS[step]!;
}

export function useParties(): Record<string, string> {
  const [colours, setColours] = useState<Record<string, string>>({});
  useEffect(() => {
    let active = true;
    fetch(`${getApiBaseUrl()}/api/parties`)
      .then((res) => (res.ok ? res.json() : { parties: [] }))
      .then((body: { parties: PartyMeta[] }) => {
        if (active)
          setColours(
            Object.fromEntries(body.parties.map((p) => [p.code, p.color])),
          );
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  return colours;
}

function usePuPoints(lgaSlugs: string[] | null): PuPoint[] {
  const [points, setPoints] = useState<PuPoint[]>([]);
  const key = lgaSlugs?.join(",") ?? "";
  useEffect(() => {
    if (!key) return;
    let active = true;
    loadPuPoints(key.split(","))
      .then((p) => active && setPoints(p))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [key]);
  return points;
}

function governorshipFirst(races: RoomRace[]): RoomRace[] {
  return [...races].sort(
    (a, b) =>
      Number(b.office === "governorship") - Number(a.office === "governorship"),
  );
}

export function RaceSwitcher({
  races,
  value,
  onChange,
}: {
  races: RoomRace[];
  value: number | null;
  onChange: (id: number) => void;
}) {
  if (races.length === 0) return null;
  return (
    <label className="inline-flex items-center gap-2 text-[13px] text-[#333333]">
      <span className="font-semibold">Race</span>
      <select
        aria-label="Race"
        value={value ?? ""}
        onChange={(e) => onChange(Number(e.target.value))}
        className="border border-[#CCCCCC] bg-white px-2 py-1 text-[13px] max-w-[22rem]"
      >
        {governorshipFirst(races).map((race) => (
          <option key={race.id} value={race.id}>
            {race.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function LgaTable({
  overview,
  coverage,
  colours,
  selected,
  onSelect,
}: {
  overview: RoomOverview;
  coverage: RoomCoverage | null;
  colours: Record<string, string>;
  selected: string | null;
  onSelect: (slug: string) => void;
}) {
  const party = overview.our_party;
  const lgas = [...overview.lgas].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="overflow-x-auto border border-[#EEEEEE]">
      <table aria-label="LGAs" className="w-full text-[13px] text-[#333333]">
        <thead className="bg-[#F9F9F9] text-left text-[11px] uppercase tracking-[0.05em] text-[#666666]">
          <tr>
            <th className="px-3 py-2">LGA</th>
            <th className="px-3 py-2">Reported</th>
            <th className="px-3 py-2">Leader</th>
            <th className="px-3 py-2">{party} %</th>
            <th className="px-3 py-2">Open incidents</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#EEEEEE]">
          {lgas.map((lga) => {
            const t = overview.by_lga[lga.slug];
            const incidents = coverage?.by_lga[lga.slug]?.incident;
            return (
              <tr
                key={lga.slug}
                onClick={() => onSelect(lga.slug)}
                className={`cursor-pointer hover:bg-[#F9F9F9] ${selected === lga.slug ? "bg-[#E5F2EA]" : ""}`}
              >
                <th scope="row" className="px-3 py-2 text-left font-semibold">
                  {lga.name}
                </th>
                <td className="px-3 py-2">
                  <span className="font-semibold">
                    {t
                      ? `${count(t.pus_reported)} / ${count(t.pus_expected)}`
                      : DASH}
                  </span>
                  <span className="block text-[11px] text-[#666666]">
                    {t ? reportedText(t) : `${DASH}% of PUs reported`}
                  </span>
                </td>
                <td className="px-3 py-2">
                  <span className="inline-flex items-center gap-1.5">
                    {t?.leader && t.leader !== "tie" && (
                      <PartyLogo
                        code={t.leader}
                        colour={colours[t.leader]}
                        size={18}
                      />
                    )}
                    {leaderText(t?.leader ?? null)}
                  </span>
                </td>
                <td className="px-3 py-2">
                  <span className="tabular-nums">{pct(t?.our_share)}</span>
                  {t?.our_share != null && (
                    <span
                      aria-hidden="true"
                      data-share-bar
                      className="mt-1 block h-1.5 w-24 bg-[#EEEEEE]"
                    >
                      <span
                        className="block h-full"
                        style={{
                          width: `${t.our_share * 100}%`,
                          backgroundColor: colours[party] ?? "#007A33",
                        }}
                      />
                    </span>
                  )}
                </td>
                <td className="px-3 py-2">
                  {incidents === undefined ? DASH : incidents}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The room's first screen: headline tally, the Jigawa map, the LGA table and live updates. */
export function OverviewView() {
  const { day, canAct } = useRoom();
  const [raceId, setRaceId] = useState<number | null>(null);
  // Until someone picks, the map shows who leads once results are in, and coverage before.
  const [pickedMode, setMode] = useState<"coverage" | "leader" | null>(null);
  const [showUnits, setShowUnits] = useState(false);
  const [showAgents, setShowAgents] = useState(true);
  const [selectedLga, setSelectedLga] = useState<string | null>(null);
  const [selectedPu, setSelectedPu] = useState<string | null>(null);

  const overviewPath = raceId
    ? `/api/room/overview?race_id=${raceId}`
    : "/api/room/overview";
  const { data: overview } = useRoomPoll<RoomOverview>(
    day?.day ? overviewPath : null,
  );
  const { data: coverage } = useRoomPoll<RoomCoverage>(
    day?.day ? "/api/room/coverage" : null,
  );
  // Agent names and positions: desk only (the API refuses the Principal).
  const { data: away } = useRoomPoll<RoomAgentsAway>(
    day?.day && canAct ? "/api/room/agents-away" : null,
  );
  const { data: feed } = useRoomPoll<RoomFeed>(
    day?.day ? "/api/room/feed" : null,
  );
  const partyColours = useParties();
  const focusedLga = overview?.lgas.find((l) => l.slug === selectedLga) ?? null;
  const { data: wardResults } = useRoomPoll<{
    code: string;
    children?: { code: string; totals: RoomTotals }[];
  }>(
    day?.day && focusedLga
      ? `/api/room/results?level=lga&code=${encodeURIComponent(focusedLga.code)}${raceId ? `&race_id=${raceId}` : ""}`
      : null,
  );
  const wardIncidents = useMemo(
    () => (coverage ? incidentsByWard(coverage.units) : null),
    [coverage],
  );
  const lgaSlugs = useMemo(
    () => overview?.lgas.map((l) => l.slug) ?? null,
    [overview?.lgas],
  );
  const puPoints = usePuPoints(lgaSlugs);

  const points = useMemo<MapPoint[]>(() => {
    const status = new Map<string, MapStatus>(
      (coverage?.units ?? []).map((u) => [u[0], u[1]]),
    );
    return puPoints.map((p) => ({
      code: p.code,
      lat: p.lat,
      lon: p.lon,
      label: p.name,
      color: STATUS_COLOURS[status.get(p.code) ?? "none"],
    }));
  }, [puPoints, coverage]);

  if (day && !day.day) return null;
  if (!overview) {
    return (
      <LoadingBlock label="Loading the overview" className="space-y-3">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-[420px] w-full" />
      </LoadingBlock>
    );
  }

  const mode =
    pickedMode ?? (overview.totals.pus_reported > 0 ? "leader" : "coverage");
  const party = overview.our_party;
  const fillFor = (t: RoomTotals | undefined) => {
    if (mode === "coverage") return coverageFill(t);
    if (!t?.leader || t.pus_reported === 0) return NO_LEADER;
    if (t.leader === "tie") return TIE;
    return partyColours[t.leader] ?? NO_LEADER;
  };
  const fill = (slug: string) => fillFor(overview.by_lga[slug]);
  const lgaDetail = (slug: string) =>
    areaTip(
      overview.by_lga[slug],
      party,
      coverage ? (coverage.by_lga[slug]?.incident ?? 0) : undefined,
    );
  const wardTotals = new Map(
    (wardResults?.code === focusedLga?.code
      ? (wardResults?.children ?? [])
      : []
    ).map((w) => [w.code, w.totals]),
  );
  const mapPoints = focusedLga
    ? points.filter((p) => p.code.startsWith(`${focusedLga.code}/`))
    : showUnits
      ? points
      : undefined;
  const label = (slug: string) => {
    const t = overview.by_lga[slug];
    if (!t) return "no polling units in this race";
    return mode === "coverage"
      ? `${count(t.pus_reported)} of ${count(t.pus_expected)} PUs reported`
      : `leader ${leaderText(t.leader)}, ${overview.our_party} ${pct(t.our_share)}`;
  };
  const statusLegend = (Object.keys(STATUS_LABELS) as MapStatus[]).map((s) => ({
    label: STATUS_LABELS[s],
    color: STATUS_COLOURS[s],
  }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <RaceSwitcher
          races={day?.races ?? []}
          value={raceId ?? overview.race?.id ?? null}
          onChange={setRaceId}
        />
        {overview.race && (
          <p className="text-[12px] text-[#666666]">
            {overview.race.scope_label} · {count(overview.race.pus_expected)}{" "}
            polling units
          </p>
        )}
      </div>

      <Headline overview={overview} />

      {/* Phone: map, live updates, then the LGA table. Wide: updates in a column on the right. */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <section className="border border-[#EEEEEE] p-3 space-y-2 min-w-0 lg:col-start-1 lg:row-start-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[14px] font-bold text-[#333333]">Map</h2>
            <div
              role="group"
              aria-label="Map shows"
              className="inline-flex border border-[#333333]"
            >
              {(["coverage", "leader"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  onClick={() => setMode(m)}
                  className={`press px-3 py-1 text-[12px] font-semibold ${
                    mode === m
                      ? "bg-[#333333] text-white"
                      : "bg-white text-[#333333]"
                  }`}
                >
                  {m === "coverage" ? "Coverage" : "Leader"}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
            {focusedLga ? (
              <p className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedLga(null)}
                  className="press text-[#4774CC] hover:underline"
                >
                  Back to Jigawa
                </button>
                <span aria-hidden="true" className="text-[#999999]">
                  ›
                </span>
                <span className="font-semibold text-[#333333]">
                  {focusedLga.name}: wards
                </span>
              </p>
            ) : (
              <span className="text-[#666666]">
                Click an LGA to see its wards.
              </span>
            )}
            <span className="flex flex-wrap items-center gap-3">
              {away && (
                <button
                  type="button"
                  aria-pressed={showAgents}
                  onClick={() => setShowAgents((v) => !v)}
                  className="press inline-flex items-center gap-1.5 border border-[#7B2CBF] px-2 py-0.5 font-semibold text-[#7B2CBF]"
                >
                  <svg
                    aria-hidden="true"
                    width="12"
                    height="12"
                    viewBox="-7 -8 14 13"
                  >
                    <path
                      d="M0,-7L6.1,3.5L-6.1,3.5Z"
                      fill="#FFFFFF"
                      stroke="#7B2CBF"
                      strokeWidth="2"
                    />
                  </svg>
                  {showAgents ? "Hide" : "Show"} agents ({away.agents.length})
                </button>
              )}
              {!focusedLga && (
                <label className="inline-flex items-center gap-1.5 text-[#333333]">
                  <input
                    type="checkbox"
                    checked={showUnits}
                    onChange={(e) => setShowUnits(e.target.checked)}
                  />
                  Show polling units
                </label>
              )}
            </span>
          </div>
          <JigawaMap
            ariaLabel={`Jigawa map — ${mode === "coverage" ? "share of polling units reported" : "leading party"} by ${focusedLga ? "ward" : "LGA"}`}
            lgaFill={fill}
            lgaLabel={label}
            lgaDetail={lgaDetail}
            points={mapPoints}
            agents={
              away && showAgents
                ? {
                    markers: agentMarkers(
                      focusedLga
                        ? away.agents.filter(
                            (a) => a.lga_slug === focusedLga.slug,
                          )
                        : away.agents,
                    ),
                    onSelect: setSelectedPu,
                  }
                : undefined
            }
            focusLga={focusedLga?.slug ?? null}
            wards={
              focusedLga
                ? {
                    fill: (code) => fillFor(wardTotals.get(code)),
                    detail: (code) =>
                      wardResults
                        ? areaTip(
                            wardTotals.get(code),
                            party,
                            wardIncidents
                              ? (wardIncidents.get(code) ?? 0)
                              : undefined,
                          )
                        : ["Loading…"],
                  }
                : undefined
            }
            selectedLga={selectedLga}
            onSelectLga={(slug) =>
              setSelectedLga((s) => (s === slug ? null : slug))
            }
            onSelectPoint={setSelectedPu}
            legend={mapPoints ? statusLegend : undefined}
          />
          <p className="text-[12px] text-[#666666]">
            {mode === "coverage"
              ? `${focusedLga ? "Ward" : "LGA"} shade: share of polling units with a result in (darker green = more).${mapPoints ? " Dots: each polling unit's latest report." : ""}`
              : `${focusedLga ? "Ward" : "LGA"} colour: party leading among the polling units that reported. Grey: no results yet.`}
          </p>
          {selectedPu && (
            <p className="text-[13px]">
              Polling unit {selectedPu} —{" "}
              <Link
                href={`/room/units/${selectedPu}`}
                className="text-[#4774CC] hover:underline"
              >
                open its timeline
              </Link>
            </p>
          )}
        </section>
        <div className="min-w-0 lg:col-start-2 lg:row-start-1 lg:row-span-2">
          <div className="space-y-4">
            <SetAsideList canAct={canAct} />
            <LiveFeed items={feed?.items ?? null} />
          </div>
        </div>
        <div className="min-w-0 lg:col-start-1 lg:row-start-2">
          <LgaTable
            overview={overview}
            coverage={coverage}
            colours={partyColours}
            selected={selectedLga}
            onSelect={(slug) =>
              setSelectedLga((s) => (s === slug ? null : slug))
            }
          />
        </div>
      </div>
    </div>
  );
}
