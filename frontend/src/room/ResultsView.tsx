"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { PartyLogo } from "@/components/PartyLogo";
import { LeaderCell, ShareCell } from "./AreaCells";
import { LoadingBlock, Skeleton } from "@/components/Skeleton";
import {
  count,
  DASH,
  flagsText,
  leaderText,
  pct,
  reportedText,
} from "./format";
import { JigawaMap } from "./JigawaMap";
import { LgaRuleTracker } from "./LgaRuleTracker";
import { RaceSwitcher, useParties } from "./OverviewView";
import { useRoom } from "./RoomShell";
import { areaTip, incidentsByWard } from "./map-tips";
import type {
  CountState,
  RoomCoverage,
  RoomOverview,
  RoomTotals,
} from "./types";
import { useRoomPoll } from "./useRoomPoll";

type Level = "state" | "lga" | "ward";

interface AreaRow {
  code: string;
  slug: string;
  name: string;
  totals: RoomTotals;
}

interface PuRow {
  code: string;
  name: string;
  figures: {
    registered: number;
    accredited: number;
    rejected: number;
    total_valid: number;
    total_used: number;
    votes: Record<string, number>;
  } | null;
  state: CountState | null;
  report_uuid: string | null;
  flags: string[];
  coverage: string | null;
}

interface ResultsBody {
  level: Level;
  code: string;
  slug?: string;
  name: string;
  our_party: string;
  race: { id: number; name: string } | null;
  lga?: { code: string; name: string } | null;
  totals: RoomTotals;
  children?: AreaRow[];
  pus?: PuRow[];
}

const STATE_LABELS: Record<CountState, string> = {
  single: "One report",
  verified: "Verified",
  corrected: "Corrected",
  conflict: "Conflict",
};

interface Place {
  level: Level;
  code: string | null;
}

function readPlace(params: URLSearchParams): {
  place: Place;
  raceId: number | null;
} {
  const level = params.get("level");
  const code = params.get("code");
  const race = Number(params.get("race_id"));
  return {
    place:
      level === "lga" || level === "ward"
        ? { level, code }
        : { level: "state", code: null },
    raceId: Number.isFinite(race) && race > 0 ? race : null,
  };
}

function queryFor(place: Place, raceId: number | null): string {
  const q = new URLSearchParams();
  if (raceId) q.set("race_id", String(raceId));
  q.set("level", place.level);
  if (place.code) q.set("code", place.code);
  return q.toString();
}

/** Party votes as one stacked bar, with each party's share. */
export function PartyBar({
  totals,
  colours,
}: {
  totals: RoomTotals;
  colours: Record<string, string>;
}) {
  const parties = Object.entries(totals.votes).sort((a, b) => b[1] - a[1]);
  if (totals.total_valid === 0 || parties.length === 0) {
    return (
      <p className="text-[13px] text-[#666666]">No results counted yet.</p>
    );
  }
  return (
    <div className="space-y-1">
      <div
        className="flex h-5 w-full overflow-hidden bg-[#EEEEEE]"
        aria-hidden="true"
      >
        {parties.map(([party, votes]) => (
          <span
            key={party}
            style={{
              width: `${(votes / totals.total_valid) * 100}%`,
              backgroundColor: colours[party] ?? "#999999",
            }}
          />
        ))}
      </div>
      <ol
        aria-label="Votes by party"
        className="grid gap-x-6 gap-y-2 pt-2 sm:grid-cols-2 lg:grid-cols-3"
      >
        {parties.map(([party, votes]) => {
          const share = votes / totals.total_valid;
          return (
            <li
              key={party}
              className="grid grid-cols-[auto_minmax(0,1fr)_auto_3.5rem] items-center gap-x-2 text-[14px] text-[#333333] tabular-nums"
            >
              <PartyLogo code={party} colour={colours[party]} size={22} />
              <span className="font-bold">{party}</span>
              <span className="text-right font-semibold">{count(votes)}</span>
              <span className="text-right text-[#666666]">{pct(share)}</span>
              <span
                aria-hidden="true"
                data-share-bar
                className="col-span-4 block h-1.5 bg-[#F4F4F4]"
              >
                <span
                  className="block h-full"
                  style={{
                    width: `${share * 100}%`,
                    backgroundColor: colours[party] ?? "#999999",
                  }}
                />
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function AreaTable({
  label,
  rows,
  party,
  colours,
  onOpen,
}: {
  label: string;
  rows: AreaRow[];
  party: string;
  colours: Record<string, string>;
  onOpen: (row: AreaRow) => void;
}) {
  return (
    <div className="overflow-x-auto border border-[#EEEEEE]">
      <table aria-label={label} className="w-full text-[13px] text-[#333333]">
        <thead className="bg-[#F9F9F9] text-left text-[11px] uppercase tracking-[0.05em] text-[#666666]">
          <tr>
            <th className="px-3 py-2">Area</th>
            <th className="px-3 py-2">Reported</th>
            <th className="px-3 py-2">Leader</th>
            <th className="px-3 py-2">{party} %</th>
            <th className="px-3 py-2">Turnout</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#EEEEEE]">
          {rows.map((row) => {
            const t = row.totals;
            return (
              <tr key={row.code}>
                <th scope="row" className="px-3 py-2 text-left">
                  <button
                    type="button"
                    onClick={() => onOpen(row)}
                    className="press font-semibold text-[#4774CC] hover:underline"
                  >
                    {row.name}
                  </button>
                </th>
                <td className="px-3 py-2">
                  <span className="font-semibold">
                    {t.pus_expected
                      ? `${count(t.pus_reported)} / ${count(t.pus_expected)}`
                      : DASH}
                  </span>
                  <span className="block text-[11px] text-[#666666]">
                    {reportedText(t)}
                  </span>
                </td>
                <td className="px-3 py-2">
                  <LeaderCell leader={t.leader} colours={colours} />
                </td>
                <td className="px-3 py-2">
                  <ShareCell
                    share={t.our_share}
                    colour={colours[party] ?? "#007A33"}
                  />
                </td>
                <td className="px-3 py-2">{pct(t.turnout)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function PuTable({ rows, party }: { rows: PuRow[]; party: string }) {
  const parties = [
    ...new Set(rows.flatMap((r) => Object.keys(r.figures?.votes ?? {}))),
  ].sort((a, b) => (a === party ? -1 : b === party ? 1 : a.localeCompare(b)));
  return (
    <div className="overflow-x-auto border border-[#EEEEEE]">
      <table
        aria-label="Results by polling unit"
        className="w-full text-[13px] text-[#333333]"
      >
        <thead className="bg-[#F9F9F9] text-left text-[11px] uppercase tracking-[0.05em] text-[#666666]">
          <tr>
            <th className="px-3 py-2">Polling unit</th>
            <th className="px-3 py-2">Status</th>
            {parties.map((p) => (
              <th key={p} className="px-3 py-2">
                <span className="inline-flex items-center gap-1">
                  <PartyLogo code={p} size={16} />
                  {p}
                </span>
              </th>
            ))}
            <th className="px-3 py-2">Total valid</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#EEEEEE]">
          {rows.map((row) => (
            <tr key={row.code}>
              <th scope="row" className="px-3 py-2 text-left font-normal">
                <Link
                  href={`/room/units/${row.code}`}
                  className="font-semibold text-[#4774CC] hover:underline"
                >
                  {row.name}
                </Link>
                <span className="block text-[11px] text-[#666666]">
                  {row.code}
                </span>
              </th>
              <td className="px-3 py-2 space-y-0.5">
                {row.state ? (
                  <span
                    className={`inline-block border px-1.5 text-[11px] font-bold uppercase ${
                      row.state === "conflict"
                        ? "border-[#E0221E] text-[#E0221E]"
                        : "border-[#CCCCCC] text-[#333333]"
                    }`}
                  >
                    {STATE_LABELS[row.state]}
                  </span>
                ) : (
                  <span className="text-[12px] text-[#666666]">
                    No result yet
                  </span>
                )}
                {row.flags.length > 0 && (
                  <span className="block text-[11px] text-[#B5443B]">
                    {flagsText(row.flags)}
                  </span>
                )}
              </td>
              {parties.map((p) => (
                <td key={p} className="px-3 py-2">
                  {row.figures ? count(row.figures.votes[p] ?? 0) : DASH}
                </td>
              ))}
              <td className="px-3 py-2">
                {row.figures ? count(row.figures.total_valid) : DASH}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Results by area: Jigawa → LGA → ward → polling unit, with coverage beside every total. */
export function ResultsView() {
  const params = useSearchParams();
  const { day } = useRoom();
  const initial = readPlace(new URLSearchParams(params?.toString() ?? ""));
  const [place, setPlace] = useState<Place>(initial.place);
  const [raceId, setRaceId] = useState<number | null>(initial.raceId);
  const colours = useParties();

  useEffect(() => {
    const onPop = () => {
      const next = readPlace(new URLSearchParams(window.location.search));
      setPlace(next.place);
      setRaceId(next.raceId);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  function go(next: Place, nextRace: number | null = raceId) {
    setPlace(next);
    setRaceId(nextRace);
    window.history.pushState(
      null,
      "",
      `/room/results?${queryFor(next, nextRace)}`,
    );
  }

  const { data } = useRoomPoll<ResultsBody>(
    day?.day ? `/api/room/results?${queryFor(place, raceId)}` : null,
  );
  const { data: coverage } = useRoomPoll<RoomCoverage>(
    day?.day ? "/api/room/coverage" : null,
  );
  const wardIncidents = useMemo(
    () => (coverage ? incidentsByWard(coverage.units) : null),
    [coverage],
  );
  const { data: overview } = useRoomPoll<RoomOverview>(
    day?.day && place.level === "state"
      ? `/api/room/overview${raceId ? `?race_id=${raceId}` : ""}`
      : null,
  );

  if (day && !day.day) return null;
  if (!data) {
    return (
      <LoadingBlock label="Loading results" className="space-y-3">
        <Skeleton className="h-8 w-1/3" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </LoadingBlock>
    );
  }

  const party = data.our_party;
  const children = data.children ?? [];
  const bySlug = new Map(children.map((c) => [c.slug, c]));
  const byCode = new Map(children.map((c) => [c.code, c]));
  const lgaCrumb =
    data.level === "ward"
      ? data.lga
      : data.level === "lga"
        ? { code: data.code, name: data.name }
        : null;
  const leaderFill = (t: RoomTotals | undefined) =>
    !t || t.pus_reported === 0 || !t.leader
      ? "#CCCCCC"
      : t.leader === "tie"
        ? "#999999"
        : (colours[t.leader] ?? "#999999");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-1 text-[13px]"
        >
          {data.level === "state" ? (
            <span className="font-semibold text-[#333333]">Jigawa</span>
          ) : (
            <button
              type="button"
              onClick={() => go({ level: "state", code: null })}
              className="press text-[#4774CC] hover:underline"
            >
              Jigawa
            </button>
          )}
          {lgaCrumb && (
            <>
              <span aria-hidden="true" className="text-[#CCCCCC]">
                ›
              </span>
              {data.level === "lga" ? (
                <span className="font-semibold text-[#333333]">
                  {lgaCrumb.name}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => go({ level: "lga", code: lgaCrumb.code })}
                  className="press text-[#4774CC] hover:underline"
                >
                  {lgaCrumb.name}
                </button>
              )}
            </>
          )}
          {data.level === "ward" && (
            <>
              <span aria-hidden="true" className="text-[#CCCCCC]">
                ›
              </span>
              <span className="font-semibold text-[#333333]">{data.name}</span>
            </>
          )}
        </nav>
        <RaceSwitcher
          races={day?.races ?? []}
          value={raceId ?? data.race?.id ?? null}
          onChange={(id) => go(place, id)}
        />
      </div>

      <section className="border border-[#EEEEEE] p-3 space-y-2">
        <h2 className="text-[20px] font-bold text-[#333333]">
          {data.name}
          {data.race && (
            <span className="font-normal text-[#666666]">
              {" "}
              · {data.race.name}
            </span>
          )}
        </h2>
        <p className="text-[13px] text-[#333333]">
          Leader <strong>{leaderText(data.totals.leader)}</strong> · {party}{" "}
          {pct(data.totals.our_share)} · turnout {pct(data.totals.turnout)} ·{" "}
          <span className="text-[#666666]">
            {reportedText(data.totals)} ({count(data.totals.pus_reported)} of{" "}
            {count(data.totals.pus_expected)})
          </span>
        </p>
        <PartyBar totals={data.totals} colours={colours} />
      </section>

      {data.level === "state" && overview?.lga_rule && (
        <LgaRuleTracker
          rule={overview.lga_rule}
          party={party}
          lgaNames={Object.fromEntries(
            overview.lgas.map((l) => [l.slug, l.name]),
          )}
        />
      )}

      {(data.level === "state" || data.level === "lga") && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start">
          <section className="border border-[#EEEEEE] p-3 min-w-0">
            <JigawaMap
              ariaLabel={`Jigawa map — leading party ${data.level === "state" ? "by LGA" : `in ${data.name}`}`}
              height={480}
              focusLga={data.level === "lga" ? (data.slug ?? null) : null}
              selectedLga={data.level === "lga" ? (data.slug ?? null) : null}
              lgaFill={(slug) =>
                data.level === "state"
                  ? leaderFill(bySlug.get(slug)?.totals)
                  : slug === data.slug
                    ? leaderFill(data.totals)
                    : "#F4F4F4"
              }
              lgaLabel={(slug) => {
                const t =
                  data.level === "state"
                    ? bySlug.get(slug)?.totals
                    : slug === data.slug
                      ? data.totals
                      : undefined;
                return t
                  ? `leader ${leaderText(t.leader)}, ${reportedText(t)}`
                  : "";
              }}
              lgaDetail={(slug) =>
                data.level === "state"
                  ? areaTip(
                      bySlug.get(slug)?.totals,
                      party,
                      coverage
                        ? (coverage.by_lga[slug]?.incident ?? 0)
                        : undefined,
                    )
                  : slug === data.slug
                    ? areaTip(
                        data.totals,
                        party,
                        coverage
                          ? (coverage.by_lga[slug]?.incident ?? 0)
                          : undefined,
                      )
                    : ["Click to open this LGA"]
              }
              wards={
                data.level === "lga"
                  ? {
                      fill: (code) => leaderFill(byCode.get(code)?.totals),
                      detail: (code) =>
                        areaTip(
                          byCode.get(code)?.totals,
                          party,
                          wardIncidents
                            ? (wardIncidents.get(code) ?? 0)
                            : undefined,
                        ),
                      onSelect: (code) => go({ level: "ward", code }),
                    }
                  : undefined
              }
              onSelectLga={(slug) => {
                const row = bySlug.get(slug);
                if (data.level === "state" && row)
                  go({ level: "lga", code: row.code });
                else if (data.level === "lga" && slug !== data.slug && overview)
                  go({
                    level: "lga",
                    code:
                      overview.lgas.find((l) => l.slug === slug)?.code ??
                      data.code,
                  });
              }}
            />
          </section>
          <AreaTable
            label={
              data.level === "state" ? "Results by LGA" : "Results by ward"
            }
            rows={children}
            party={party}
            colours={colours}
            onOpen={(row) =>
              go({
                level: data.level === "state" ? "lga" : "ward",
                code: row.code,
              })
            }
          />
        </div>
      )}

      {data.level === "ward" && <PuTable rows={data.pus ?? []} party={party} />}
    </div>
  );
}
