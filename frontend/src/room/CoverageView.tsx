"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { LoadingBlock, Skeleton } from "@/components/Skeleton";
import {
  JigawaMap,
  STATUS_COLOURS,
  STATUS_LABELS,
  type MapPoint,
} from "./JigawaMap";
import { loadPuDirectory, type PuEntry } from "./jigawa-geo";
import { formatWatShortTime } from "@/lib/format";
import { REPORT_TYPE_LABELS } from "./format";
import { coverageTip, kmText, statusCountsByWard } from "./map-tips";
import { useRoomMaybe } from "./RoomShell";
import type {
  CoverageUnitRow,
  MapStatus,
  RoomAgentsAway,
  RoomCoverage,
} from "./types";
import { useRoomPoll } from "./useRoomPoll";

const STATUSES = Object.keys(STATUS_LABELS) as MapStatus[];

const COLUMNS = [
  { key: "none", label: "Not checked in" },
  { key: "checked_in", label: "Checked in" },
  { key: "opened", label: "Opened" },
  { key: "closed", label: "Closed" },
  { key: "result_in", label: "Result in" },
  { key: "silent", label: "Silent" },
  { key: "incident", label: "Incident" },
  { key: "total", label: "Total" },
] as const;

type SortKey = "name" | (typeof COLUMNS)[number]["key"];

/** Silent first, then serious incidents, then the units that got least far. */
const LIST_RANK: Record<MapStatus, number> = {
  silent: 0,
  incident: 1,
  none: 2,
  checked_in: 3,
  opened: 4,
  closed: 5,
  result_in: 6,
};

function useDirectory(slugs: string[] | null): PuEntry[] {
  const [entries, setEntries] = useState<PuEntry[]>([]);
  const key = slugs?.join(",") ?? "";
  useEffect(() => {
    if (!key) return;
    let active = true;
    loadPuDirectory(key.split(","))
      .then((e) => active && setEntries(e))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [key]);
  return entries;
}

/** Where every polling unit has got to: dots by status, per-LGA counts, silent units first. */
export function CoverageView() {
  const { data: coverage } = useRoomPoll<RoomCoverage>("/api/room/coverage");
  // Agent names and positions: desk only (the API refuses the Principal).
  const room = useRoomMaybe();
  const { data: away } = useRoomPoll<RoomAgentsAway>(
    room && !room.canAct ? null : "/api/room/agents-away",
  );
  const [only, setOnly] = useState<Set<MapStatus>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({
    key: "name",
    desc: false,
  });

  const slugs = useMemo(
    () => coverage?.lgas.map((l) => l.slug) ?? null,
    [coverage?.lgas],
  );
  const directory = useDirectory(slugs);
  const rows = useMemo(
    () =>
      new Map<string, CoverageUnitRow>(
        (coverage?.units ?? []).map((u) => [u[0], u]),
      ),
    [coverage],
  );
  const statusOf = (code: string): MapStatus => rows.get(code)?.[1] ?? "none";

  const statusCounts = useMemo(() => {
    const counts = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<
      MapStatus,
      number
    >;
    for (const u of coverage?.units ?? []) counts[u[1]] += 1;
    return counts;
  }, [coverage]);

  const wardCounts = useMemo(
    () => statusCountsByWard(coverage?.units),
    [coverage?.units],
  );
  const points = useMemo<MapPoint[]>(
    () =>
      directory.flatMap((e) => {
        if (e.lat === null || e.lon === null) return [];
        if (selected && e.lgaSlug !== selected) return [];
        const status = rows.get(e.code)?.[1] ?? "none";
        if (only.size > 0 && !only.has(status)) return [];
        return [
          {
            code: e.code,
            lat: e.lat,
            lon: e.lon,
            label: e.name,
            color: STATUS_COLOURS[status],
          },
        ];
      }),
    [directory, rows, selected, only],
  );

  if (!coverage) {
    return (
      <LoadingBlock label="Loading coverage" className="space-y-3">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-[420px] w-full" />
      </LoadingBlock>
    );
  }

  const lgaName = (slug: string) =>
    coverage.lgas.find((l) => l.slug === slug)?.name ?? slug;
  const sortedLgas = [...coverage.lgas].sort((a, b) => {
    if (sort.key === "name")
      return a.name.localeCompare(b.name) * (sort.desc ? -1 : 1);
    const av = coverage.by_lga[a.slug]?.[sort.key] ?? 0;
    const bv = coverage.by_lga[b.slug]?.[sort.key] ?? 0;
    return (av - bv) * (sort.desc ? -1 : 1) || a.name.localeCompare(b.name);
  });
  const toggleSort = (key: SortKey) =>
    setSort((s) =>
      s.key === key ? { key, desc: !s.desc } : { key, desc: key !== "name" },
    );
  const toggleStatus = (status: MapStatus) =>
    setOnly((prev) => {
      const next = new Set(prev);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      return next;
    });

  const unitsInLga = selected
    ? directory
        .filter((e) => e.lgaSlug === selected)
        .sort(
          (a, b) =>
            LIST_RANK[statusOf(a.code)] - LIST_RANK[statusOf(b.code)] ||
            a.code.localeCompare(b.code),
        )
    : [];

  return (
    <div className="space-y-4">
      <div
        className="flex flex-wrap items-center gap-2"
        role="group"
        aria-label="Show polling units"
      >
        {STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={only.has(s)}
            onClick={() => toggleStatus(s)}
            className={`press inline-flex items-center gap-1.5 border px-2.5 py-1 text-[12px] ${
              only.has(s)
                ? "border-[#333333] bg-[#333333] text-white"
                : "border-[#CCCCCC] bg-white text-[#333333]"
            }`}
          >
            <span
              aria-hidden="true"
              className="inline-block w-2.5 h-2.5 rounded-full"
              style={{ backgroundColor: STATUS_COLOURS[s] }}
            />
            {STATUS_LABELS[s]}{" "}
            <span className="font-bold">
              {statusCounts[s].toLocaleString("en-GB")}
            </span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => setOnly(new Set())}
          className="press px-2.5 py-1 text-[12px] text-[#4774CC] hover:underline"
        >
          Show all
        </button>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
        <section className="border border-[#EEEEEE] p-3 space-y-2 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[14px] font-bold text-[#333333]">
              {selected
                ? `${lgaName(selected)} polling units`
                : "All polling units"}
            </h2>
            {selected && (
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="press text-[12px] text-[#4774CC] hover:underline"
              >
                Back to all of Jigawa
              </button>
            )}
          </div>
          <JigawaMap
            ariaLabel="Jigawa map — polling unit coverage"
            lgaFill={(slug) =>
              selected && slug !== selected ? "#F4F4F4" : "#EEF5F0"
            }
            lgaLabel={(slug) => {
              const c = coverage.by_lga[slug];
              return c
                ? `${c.silent ?? 0} silent, ${c.result_in ?? 0} results in`
                : "";
            }}
            lgaDetail={(slug) => coverageTip(coverage.by_lga[slug])}
            wards={
              selected
                ? {
                    fill: () => "#EEF5F0",
                    detail: (code) => coverageTip(wardCounts.get(code)),
                  }
                : undefined
            }
            points={points}
            selectedLga={selected}
            focusLga={selected}
            onSelectLga={(slug) =>
              setSelected((s) => (s === slug ? null : slug))
            }
            legend={STATUSES.map((s) => ({
              label: STATUS_LABELS[s],
              color: STATUS_COLOURS[s],
            }))}
          />
        </section>

        {selected ? (
          <section className="border border-[#EEEEEE]">
            <h2 className="px-3 py-2 border-b border-[#EEEEEE] text-[14px] font-bold text-[#333333]">
              Polling units in {lgaName(selected)} — silent first
            </h2>
            <ul
              aria-label={`Polling units in ${lgaName(selected)}`}
              className="divide-y divide-[#EEEEEE] max-h-[640px] overflow-y-auto"
            >
              {unitsInLga.map((e) => {
                const status = statusOf(e.code);
                return (
                  <li key={e.code}>
                    <Link
                      href={`/room/units/${e.code}`}
                      className="press flex items-center gap-2 px-3 py-2 hover:bg-[#F9F9F9]"
                    >
                      <span
                        aria-hidden="true"
                        className="inline-block w-2.5 h-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: STATUS_COLOURS[status] }}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] text-[#333333] truncate">
                          {e.name}
                        </span>
                        <span className="block text-[11px] text-[#666666]">
                          {e.code}
                        </span>
                      </span>
                      <span className="text-[11px] font-semibold text-[#333333]">
                        {STATUS_LABELS[status]}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : (
          <p className="border border-[#EEEEEE] p-3 text-[13px] text-[#666666]">
            Pick an LGA on the map or in the table to zoom in and list its
            polling units, silent ones first.
          </p>
        )}
      </div>

      <div className="overflow-x-auto border border-[#EEEEEE]">
        <table
          aria-label="Coverage by LGA"
          className="w-full text-[13px] text-[#333333]"
        >
          <thead className="bg-[#F9F9F9] text-left text-[11px] uppercase tracking-[0.05em] text-[#666666]">
            <tr>
              <th
                className="px-3 py-2"
                aria-sort={
                  sort.key === "name"
                    ? sort.desc
                      ? "descending"
                      : "ascending"
                    : undefined
                }
              >
                <button
                  type="button"
                  aria-label="Sort by LGA"
                  onClick={() => toggleSort("name")}
                  className="uppercase"
                >
                  LGA
                </button>
              </th>
              {COLUMNS.map((col) => (
                <th
                  key={col.key}
                  className="px-3 py-2 whitespace-nowrap"
                  aria-sort={
                    sort.key === col.key
                      ? sort.desc
                        ? "descending"
                        : "ascending"
                      : undefined
                  }
                >
                  <button
                    type="button"
                    aria-label={`Sort by ${col.label}`}
                    onClick={() => toggleSort(col.key)}
                    className="uppercase"
                  >
                    {col.label}
                    {sort.key === col.key ? (sort.desc ? " ↓" : " ↑") : ""}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EEEEEE]">
            {sortedLgas.map((lga) => {
              const c = coverage.by_lga[lga.slug] ?? {};
              return (
                <tr
                  key={lga.slug}
                  className={selected === lga.slug ? "bg-[#E5F2EA]" : undefined}
                >
                  <th scope="row" className="px-3 py-2 text-left">
                    <button
                      type="button"
                      aria-label={`Show ${lga.name}`}
                      onClick={() => setSelected(lga.slug)}
                      className="press font-semibold text-[#4774CC] hover:underline"
                    >
                      {lga.name}
                    </button>
                  </th>
                  {COLUMNS.map((col) => (
                    <td
                      key={col.key}
                      className={`px-3 py-2 ${col.key === "silent" && (c.silent ?? 0) > 0 ? "font-bold" : ""}`}
                    >
                      {(c[col.key] ?? 0).toLocaleString("en-GB")}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {away && (
        <section className="space-y-2">
          <h2 className="text-[16px] font-bold text-[#333333]">
            Agents away from their unit
          </h2>
          <p className="text-[12px] text-[#666666]">
            Agents whose latest report came from more than{" "}
            {kmText(away.far_metres)} from the polling unit. Units with only an
            approximate location are not checked.
          </p>
          {away.agents.length === 0 ? (
            <p className="border border-[#EEEEEE] p-3 text-[13px] text-[#666666]">
              No agent is away from their unit.
            </p>
          ) : (
            <div className="overflow-x-auto border border-[#EEEEEE]">
              <table
                aria-label="Agents away from their unit"
                className="w-full text-[13px] text-[#333333]"
              >
                <thead className="bg-[#F9F9F9] text-left text-[11px] uppercase tracking-[0.05em] text-[#666666]">
                  <tr>
                    <th className="px-3 py-2">Agent</th>
                    <th className="px-3 py-2">Polling unit</th>
                    <th className="px-3 py-2">LGA</th>
                    <th className="px-3 py-2">Distance</th>
                    <th className="px-3 py-2">Latest report</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEEEEE]">
                  {away.agents.map((a) => (
                    <tr key={a.agent_id}>
                      <td className="px-3 py-2 font-semibold">{a.name}</td>
                      <td className="px-3 py-2">
                        <Link
                          href={`/room/units/${a.unit_code}`}
                          className="text-[#4774CC] hover:underline"
                        >
                          {a.unit_name}
                        </Link>
                        <span className="block text-[11px] text-[#666666]">
                          {a.unit_code}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        {coverage?.lgas.find((l) => l.slug === a.lga_slug)
                          ?.name ?? a.lga_slug}
                      </td>
                      <td className="px-3 py-2 font-bold text-[#7B2CBF]">
                        {kmText(a.distance_m)}
                      </td>
                      <td className="px-3 py-2">
                        {REPORT_TYPE_LABELS[a.report_type] ?? a.report_type} ·{" "}
                        {formatWatShortTime(new Date(a.server_time))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
