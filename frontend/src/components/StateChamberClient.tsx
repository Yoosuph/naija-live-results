"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLiveStreamStatus } from "@/hooks/useLiveChamberStream";
import { fetchChamberResilient, fetchPartiesResilient } from "@/lib/api";
import { getContrastTextColor, resolvePartyColors } from "@/lib/colors";
import { formatPct } from "@/lib/format";
import type {
  ChamberConstituencyEntry,
  ChamberPayload,
  PartiesPayload,
  PartyMeta,
  StateHistoryPayload,
} from "@/lib/types";
import { DistrictChoroplethMap } from "./DistrictChoroplethMap";
import { LiveStatusLine } from "./LiveStatusLine";
import { StateSkeleton } from "./LoadingSkeletons";
import { OfflineStaleNotice } from "./OfflineStaleNotice";
import { SeatTallyBar } from "./SeatTallyBar";
import { SectionErrorBoundary } from "./SectionErrorBoundary";
import { StateHistorySection } from "./StateHistorySection";
import { StateSilhouette } from "./StateSilhouette";
import { CallStatusText } from "./StatusBadges";

interface StateChamberClientProps {
  electionSlug: string;
  office: string;
  stateSlug: string;
  initialChamber?: ChamberPayload | null;
  initialParties?: PartiesPayload | null;
  initialHistory?: StateHistoryPayload | null;
}

const OFFICE_TABS = [
  { key: "presidential", label: "President" },
  { key: "governorship", label: "Governor" },
  { key: "senate", label: "Senate" },
  { key: "house_of_reps", label: "House of Reps" },
  { key: "state_assembly", label: "State Assembly" },
];

type SortKey = "name" | "reporting_pct" | "leader_pct" | "margin_pct";

export function StateChamberClient({
  electionSlug,
  office,
  stateSlug,
  initialChamber = null,
  initialParties = null,
  initialHistory = null,
}: StateChamberClientProps) {
  const router = useRouter();
  const [chamber, setChamber] = useState<ChamberPayload | null>(initialChamber);
  const [partiesMap, setPartiesMap] = useState<Record<string, PartyMeta>>(() => {
    const out: Record<string, PartyMeta> = {};
    for (const p of initialParties?.parties ?? []) out[p.code] = p;
    return out;
  });
  const [loading, setLoading] = useState(!initialChamber);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const [staleSavedAt, setStaleSavedAt] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortAsc, setSortAsc] = useState(true);

  const loadData = useCallback(
    async (silent = false): Promise<boolean> => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const [chRes, pRes] = await Promise.all([
          fetchChamberResilient({ election: electionSlug, office, state: stateSlug }),
          fetchPartiesResilient(),
        ]);
        setChamber(chRes.data);
        const pMap: Record<string, PartyMeta> = {};
        for (const p of pRes.data.parties) pMap[p.code] = p;
        setPartiesMap(pMap);
        setIsOffline(chRes.isStale);
        setStaleSavedAt(chRes.isStale ? chRes.savedAt : null);
        setError(null);
        return !chRes.isStale;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to load state constituencies");
        return false;
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [electionSlug, office, stateSlug]
  );

  const { connectionMode, isPaused, statusLine, togglePause, markPollSuccess, markPollFailure } =
    useLiveStreamStatus(initialChamber?.last_updated, async () => {
      const ok = await loadData(true);
      if (ok) markPollSuccess(chamber?.last_updated, staleSavedAt);
      else markPollFailure(staleSavedAt);
      return ok;
    });

  useEffect(() => {
    if (!initialChamber || initialChamber.office !== office || initialChamber.state?.slug !== stateSlug) {
      void loadData(false);
    } else {
      void loadData(true);
    }
  }, [initialChamber, office, stateSlug, loadData]);

  const constituencies: ChamberConstituencyEntry[] = useMemo(
    () => chamber?.constituencies ?? [],
    [chamber?.constituencies]
  );

  const sortedConstituencies = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    const filtered = q
      ? constituencies.filter(
          (c) =>
            c.name.toLowerCase().includes(q) || c.coverage_label.toLowerCase().includes(q)
        )
      : constituencies;
    return [...filtered].sort((a, b) => {
      const cmp =
        sortKey === "name" ? a.name.localeCompare(b.name) : (a[sortKey] ?? 0) - (b[sortKey] ?? 0);
      return sortAsc ? cmp : -cmp;
    });
  }, [constituencies, filterQuery, sortKey, sortAsc]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortAsc((v) => !v);
    } else {
      setSortKey(key);
      setSortAsc(key === "name");
    }
  }

  if (loading && !chamber) {
    return <StateSkeleton />;
  }

  if (error && !chamber) {
    return (
      <div className="max-w-[700px] mx-auto px-4 sm:px-6 py-8 border border-[#CCCCCC] bg-white text-[13px] text-[#333333] space-y-2">
        <p className="font-bold text-[#B5443B]">Unable to load state constituencies</p>
        <p>{error}</p>
        <button
          type="button"
          onClick={() => void loadData(false)}
          className="px-3 py-1.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[12px] font-semibold cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!chamber) return null;

  const stateName = chamber.state?.name ?? stateSlug;
  const backUrl = `/${encodeURIComponent(electionSlug)}/${encodeURIComponent(office)}`;
  const isFctNoAssembly = office === "state_assembly" && stateSlug === "fct";

  return (
    <div className="page-enter max-w-[960px] mx-auto px-4 sm:px-6 space-y-9">
      <div className="border-b border-[#EEEEEE] pb-2.5 flex flex-wrap items-center justify-between gap-3 text-[12px] text-[#666666]">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={backUrl} className="text-[#4774CC] hover:underline">
            ← Back
          </Link>
          <span className="text-[#CCCCCC]" aria-hidden="true">|</span>
          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5">
            <Link href={backUrl} className="text-[#4774CC] hover:underline">
              Nigeria
            </Link>
            <span aria-hidden="true">›</span>
            <span className="font-semibold text-[#333333]">{stateName}</span>
          </nav>
        </div>

        <LiveStatusLine
          statusLine={statusLine}
          connectionMode={connectionMode}
          isPaused={isPaused}
          refreshing={refreshing}
          onTogglePause={togglePause}
          onRefreshNow={() => void loadData(true)}
        />
      </div>

      {isOffline && (
        <OfflineStaleNotice
          savedAt={staleSavedAt}
          fallbackUpdatedAt={chamber.last_updated}
          refreshing={refreshing}
          onRetry={() => void loadData(true)}
        />
      )}

      <header className="text-center space-y-3">
        <StateSilhouette stateSlug={stateSlug} />
        <h1 className="text-[28px] sm:text-[42px] leading-[1.1] font-bold text-[#333333] tracking-[0.01em]">
          {stateName} {chamber.office_label} (Demo)
        </h1>

        <nav
          aria-label="Key races in state"
          className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[14px]"
        >
          <span className="font-bold text-[#333333]">Key races:</span>
          {OFFICE_TABS.map((tab) => {
            if (tab.key === "governorship" && stateSlug === "fct") return null;
            const isActive = tab.key === office;
            return (
              <Link
                key={tab.key}
                href={`/${encodeURIComponent(electionSlug)}/${encodeURIComponent(
                  tab.key
                )}/state/${encodeURIComponent(stateSlug)}`}
                className={
                  isActive ? "font-bold text-[#333333]" : "text-[#4774CC] hover:underline"
                }
              >
                {tab.label}
              </Link>
            );
          })}
          {stateSlug === "fct" && (
            <Link
              href={`/${encodeURIComponent(electionSlug)}/area_council/state/fct`}
              className={
                office === "area_council"
                  ? "font-bold text-[#333333]"
                  : "text-[#4774CC] hover:underline"
              }
            >
              Area Councils
            </Link>
          )}
        </nav>
      </header>

      {isFctNoAssembly ? (
        <section className="bg-[#F4F4F4] border-l-2 border-[#999999] p-4 text-[13.5px] text-[#333333] space-y-2 max-w-[700px] mx-auto">
          <p className="font-bold">FCT has no State House of Assembly</p>
          <p>
            Under Nigeria&apos;s constitutional structure, the Federal Capital Territory (FCT) does
            not have a Governor or State House of Assembly. Instead, residents elect 6 Area Council
            Chairmen and ward councillors, alongside 1 Senator and 2 Federal Representatives.
          </p>
          <div className="flex flex-wrap gap-4 pt-1">
            <Link
              href={`/${encodeURIComponent(electionSlug)}/area_council/state/fct`}
              className="text-[#4774CC] hover:underline font-semibold"
            >
              View FCT Area Councils (6) ›
            </Link>
            <Link
              href={`/${encodeURIComponent(electionSlug)}/house_of_reps/state/fct`}
              className="text-[#4774CC] hover:underline font-semibold"
            >
              View FCT Federal Constituencies (2) ›
            </Link>
          </div>
        </section>
      ) : (
        <>
          {/* State seat tally bar */}
          <SeatTallyBar
            title={`${stateName} ${chamber.office_label}`}
            tally={chamber.seat_tally}
            partiesMap={partiesMap}
            notes={chamber.notes}
            unitLabel="seats"
          />

          {/* Dissolved district choropleth map */}
          <SectionErrorBoundary sectionName="state district map">
            <DistrictChoroplethMap
              title={`${chamber.office_label} constituencies in ${stateName}`}
              electionSlug={electionSlug}
              office={office}
              stateSlug={stateSlug}
              constituencies={constituencies}
              lgaConstituencies={chamber.lga_constituencies ?? {}}
              partiesMap={partiesMap}
              onSelectDistrict={(districtSlug) => {
                router.push(
                  `/${encodeURIComponent(electionSlug)}/${encodeURIComponent(
                    office
                  )}/state/${encodeURIComponent(stateSlug)}/district/${encodeURIComponent(
                    districtSlug
                  )}`
                );
              }}
            />
          </SectionErrorBoundary>

          {/* Constituency board table */}
          <SectionErrorBoundary sectionName="constituency board">
            <section aria-label="Constituency board">
              <div className="dotted-line pb-1 mb-3 flex flex-wrap items-baseline justify-between gap-3">
                <h3 className="text-[19.6px] font-bold text-[#333333]">
                  Constituency board ({sortedConstituencies.length})
                </h3>
                <input
                  type="search"
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  placeholder="Filter constituencies or LGAs…"
                  aria-label="Filter constituencies"
                  className="rounded-[2px] border border-[#CCCCCC] bg-white px-2.5 py-1 text-[12.6px] text-[#333333] placeholder:text-[#787878] focus:outline-none focus:border-[#333333]"
                />
              </div>

              <div className="table-scroll overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11.5px] sm:text-[12px]">
                  <thead>
                    <tr className="border-b-2 border-[#EEEEEE] text-[10.5px] uppercase tracking-[0.05em] text-[#666666]">
                      <th className="py-1.5 pr-2 font-normal">
                        <button
                          type="button"
                          onClick={() => toggleSort("name")}
                          className="hover:text-[#000000] uppercase cursor-pointer"
                        >
                          Constituency {sortKey === "name" ? (sortAsc ? "▲" : "▼") : ""}
                        </button>
                      </th>
                      <th className="py-1.5 px-2 font-normal hidden md:table-cell">
                        LGAs / Wards (Demo)
                      </th>
                      <th className="py-1.5 px-1.5 text-right font-normal">
                        <button
                          type="button"
                          onClick={() => toggleSort("reporting_pct")}
                          className="hover:text-[#000000] uppercase cursor-pointer"
                        >
                          % in {sortKey === "reporting_pct" ? (sortAsc ? "▲" : "▼") : ""}
                        </button>
                      </th>
                      <th className="py-1.5 px-2 font-normal">
                        <button
                          type="button"
                          onClick={() => toggleSort("leader_pct")}
                          className="hover:text-[#000000] uppercase cursor-pointer"
                        >
                          Leader {sortKey === "leader_pct" ? (sortAsc ? "▲" : "▼") : ""}
                        </button>
                      </th>
                      <th className="py-1.5 px-2 font-normal hidden sm:table-cell">Runner-up</th>
                      <th className="py-1.5 px-1.5 text-right font-normal">
                        <button
                          type="button"
                          onClick={() => toggleSort("margin_pct")}
                          className="hover:text-[#000000] uppercase cursor-pointer"
                        >
                          Margin {sortKey === "margin_pct" ? (sortAsc ? "▲" : "▼") : ""}
                        </button>
                      </th>
                      <th className="py-1.5 pl-2 font-normal hidden sm:table-cell">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEEEEE]">
                    {sortedConstituencies.map((c) => {
                      const resolved = resolvePartyColors(
                        c.leader_party,
                        partiesMap,
                        c.leader_color,
                        c.leader_tint
                      );
                      const isCalled = c.call_status === "called" || c.call_status === "declared";
                      const hasResults = c.call_status !== "no_results" && Boolean(c.leader_party);
                      const leaderBg = !hasResults
                        ? "#EFEFEF"
                        : isCalled
                          ? resolved.color
                          : resolved.tint;
                      const leaderFg = !hasResults
                        ? "#666666"
                        : isCalled
                          ? getContrastTextColor(resolved.color)
                          : "#333333";

                      return (
                        <tr key={c.slug} className="news-row hover:bg-[#FAFAFA]">
                          <td className="py-1.5 pr-2 font-semibold">
                            <Link
                              href={`/${encodeURIComponent(electionSlug)}/${encodeURIComponent(
                                office
                              )}/state/${encodeURIComponent(
                                stateSlug
                              )}/district/${encodeURIComponent(c.slug)}`}
                              className="text-[#333333] hover:text-[#4774CC] hover:underline"
                            >
                              {c.name}
                            </Link>
                            <div className="md:hidden text-[10.5px] font-normal text-[#787878]">
                              {c.coverage_label}
                            </div>
                          </td>
                          <td className="py-1.5 px-2 text-[#666666] hidden md:table-cell">
                            {c.coverage_label}
                          </td>
                          <td className="py-1.5 px-1.5 text-right text-[10px] text-[#999999] tabular-nums whitespace-nowrap">
                            {formatPct(c.reporting_pct, 0)} in
                          </td>
                          <td
                            className="py-1.5 px-2 tabular-nums whitespace-nowrap"
                            style={{ backgroundColor: leaderBg, color: leaderFg }}
                          >
                            {hasResults ? (
                              <span className="flex items-center justify-between gap-2">
                                <span className="font-bold">
                                  {c.leader_party}
                                  {isCalled ? " ✓" : ""}
                                </span>
                                <span>{formatPct(c.leader_pct)}</span>
                              </span>
                            ) : (
                              <span>No results</span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 bg-[#EFEFEF] text-[#666666] tabular-nums whitespace-nowrap border-l border-white hidden sm:table-cell">
                            {hasResults && c.runner_up_party ? (
                              <span className="flex items-center justify-between gap-2">
                                <span>{c.runner_up_party}</span>
                                <span>{formatPct(c.runner_up_pct)}</span>
                              </span>
                            ) : (
                              <span>—</span>
                            )}
                          </td>
                          <td className="py-1.5 px-1.5 text-right tabular-nums text-[#666666] whitespace-nowrap">
                            {hasResults ? `+${formatPct(c.margin_pct)}` : "—"}
                          </td>
                          <td className="py-1.5 pl-2 whitespace-nowrap hidden sm:table-cell">
                            <CallStatusText status={c.call_status} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </SectionErrorBoundary>
        </>
      )}

      {/* Results history by year */}
      <SectionErrorBoundary sectionName="state results history">
        <StateHistorySection
          stateSlug={stateSlug}
          stateName={stateName}
          initialHistory={initialHistory}
          partiesMap={partiesMap}
        />
      </SectionErrorBoundary>
    </div>
  );
}
