"use client";

import { useState } from "react";
import { PartyLogo } from "@/components/PartyLogo";
import { LoadingBlock, Skeleton } from "@/components/Skeleton";
import { formatWatShortTime } from "@/lib/format";
import { StaffSignInForm } from "@/lib/staff-session";
import { count, DASH, leaderText, pct, reportedText } from "./format";
import { JigawaMap } from "./JigawaMap";
import { areaTip } from "./map-tips";
import { LgaRuleTracker } from "./LgaRuleTracker";
import { RaceSwitcher, useParties } from "./OverviewView";
import {
  RoomLabels,
  SignedOutBar,
  UpdatedIndicator,
  useRoomStatus,
} from "./RoomShell";
import type { RoomDayResponse, RoomOverview, RoomTotals } from "./types";
import { RoomSessionContext, useRoomPoll } from "./useRoomPoll";

/** Our party first, then the others by votes. */
export function leaderBoard(
  totals: RoomTotals,
  party: string,
): [string, number][] {
  return Object.entries(totals.votes).sort(([a, av], [b, bv]) =>
    a === party ? -1 : b === party ? 1 : bv - av,
  );
}

function Figure({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="space-y-1">
      <p className="text-[14px] font-bold uppercase tracking-[0.06em] text-[#666666]">
        {label}
      </p>
      <p className="text-[40px] sm:text-[56px] font-bold leading-none text-[#333333]">
        {value}
      </p>
      {sub && <p className="text-[16px] text-[#666666]">{sub}</p>}
    </div>
  );
}

function PrincipalScreen({ signedOutBar }: { signedOutBar: React.ReactNode }) {
  const [raceId, setRaceId] = useState<number | null>(null);
  const { data: day } = useRoomPoll<RoomDayResponse>("/api/room/day");
  const noDay = day !== null && !day.day;
  const { data: o } = useRoomPoll<RoomOverview>(
    noDay ? null : `/api/room/overview${raceId ? `?race_id=${raceId}` : ""}`,
  );
  const colours = useParties();

  if (noDay) {
    return (
      <div className="space-y-6">
        {signedOutBar}
        <p className="border border-[#EEEEEE] bg-[#F9F9F9] p-6 text-[24px] text-[#666666]">
          No election day has been set up yet. Figures appear here once the desk
          opens one.
        </p>
      </div>
    );
  }
  if (!o) {
    return (
      <LoadingBlock label="Loading the Principal view" className="space-y-4">
        <Skeleton className="h-16 w-1/2" />
        <Skeleton className="h-[480px] w-full" />
      </LoadingBlock>
    );
  }

  const party = o.our_party;
  const t = o.totals;
  const board = leaderBoard(t, party);
  const reported = `${reportedText(t)} (${count(t.pus_reported)} of ${count(t.pus_expected)})`;
  const lgaNames = Object.fromEntries(o.lgas.map((l) => [l.slug, l.name]));
  const leaderFill = (slug: string) => {
    const lt = o.by_lga[slug];
    if (!lt || lt.pus_reported === 0 || !lt.leader) return "#CCCCCC";
    return lt.leader === "tie" ? "#999999" : (colours[lt.leader] ?? "#999999");
  };
  const critical = o.incidents_open.critical ?? 0;

  return (
    <div className="space-y-6">
      {signedOutBar}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2 className="text-[26px] sm:text-[40px] font-bold leading-tight text-[#333333]">
          {o.race?.name ?? "No race yet"}
        </h2>
        <RaceSwitcher
          races={day?.races ?? []}
          value={raceId ?? o.race?.id ?? null}
          onChange={setRaceId}
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="space-y-6 min-w-0">
          <section className="border border-[#EEEEEE] p-5 space-y-4">
            <p className="text-[16px] text-[#666666]">{reported}</p>
            {board.length === 0 || t.total_valid === 0 ? (
              <p className="text-[56px] font-bold leading-none text-[#666666]">
                {DASH}
              </p>
            ) : (
              <ol
                aria-label="Leader board"
                className="space-y-2 sm:grid sm:grid-cols-[auto_auto_auto_minmax(0,1fr)] sm:gap-x-4 sm:gap-y-2 sm:space-y-0"
              >
                {board.map(([p, votes], i) => {
                  const top = i < 3;
                  return (
                    <li
                      key={p}
                      className={`grid min-w-0 items-center gap-x-3 tabular-nums grid-cols-[auto_minmax(0,1fr)_auto] sm:col-span-4 sm:grid-cols-subgrid ${top ? "" : "border-t border-[#F4F4F4] pt-2"}`}
                    >
                      <PartyLogo
                        code={p}
                        colour={colours[p]}
                        size={top ? 48 : 28}
                        className="justify-self-center"
                      />
                      <span
                        className={`font-bold ${top ? "text-[26px] sm:text-[36px]" : "text-[18px] sm:text-[22px]"} ${p === party ? "text-[#007A33]" : "text-[#333333]"}`}
                      >
                        {p}
                      </span>
                      <span
                        className={`hidden sm:block text-right font-bold leading-none text-[#333333] ${top ? "text-[44px] xl:text-[56px]" : "text-[24px]"}`}
                      >
                        {count(votes)}
                      </span>
                      <span className="min-w-0 text-right leading-tight text-[#333333] sm:text-left">
                        <span
                          className={`block font-bold sm:hidden ${top ? "text-[26px]" : "text-[18px]"}`}
                        >
                          {count(votes)}
                        </span>
                        <span
                          className={`block ${top ? "text-[18px] sm:text-[28px]" : "text-[14px] sm:text-[18px]"} text-[#666666]`}
                        >
                          {pct(votes / t.total_valid)}
                        </span>
                        <span
                          aria-hidden="true"
                          data-share-bar
                          className={`mt-1 hidden bg-[#F4F4F4] sm:block ${top ? "h-2.5" : "h-1.5"}`}
                        >
                          <span
                            className="block h-full"
                            style={{
                              width: `${(votes / t.total_valid) * 100}%`,
                              backgroundColor: colours[p] ?? "#999999",
                            }}
                          />
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
            <p className="text-[18px] text-[#333333]">
              Leading: <strong>{leaderText(t.leader)}</strong>
            </p>
          </section>

          <section className="grid grid-cols-2 gap-4 sm:gap-6 border border-[#EEEEEE] p-4 sm:p-5">
            <Figure
              label="PUs reported"
              value={t.pus_reported > 0 ? pct(t.reported_share) : `${DASH}%`}
              sub={reported}
            />
            <Figure label="Turnout" value={pct(t.turnout)} sub={reported} />
          </section>

          {o.lga_rule && (
            <LgaRuleTracker
              rule={o.lga_rule}
              party={party}
              lgaNames={lgaNames}
              large
            />
          )}
        </div>

        <div className="space-y-6 min-w-0">
          <section className="border border-[#EEEEEE] p-3">
            <JigawaMap
              ariaLabel="Jigawa map — leading party by LGA"
              lgaFill={leaderFill}
              lgaLabel={(slug) => {
                const lt = o.by_lga[slug];
                return lt
                  ? `leader ${leaderText(lt.leader)}, ${party} ${pct(lt.our_share)}`
                  : "";
              }}
              lgaDetail={(slug) => areaTip(o.by_lga[slug], party, null)}
              height={520}
            />
            <p className="text-[13px] text-[#666666]">
              LGA colour: leading party among polling units that reported. Grey:
              no results yet.
            </p>
          </section>

          <section
            aria-label="Critical incidents open"
            className={`border p-5 space-y-2 ${critical > 0 ? "border-[#E0221E]" : "border-[#EEEEEE]"}`}
          >
            <p className="flex items-baseline gap-3">
              <span
                className={`text-[56px] font-bold leading-none ${critical > 0 ? "text-[#E0221E]" : "text-[#333333]"}`}
              >
                {critical}
              </span>
              <span className="text-[20px] font-bold text-[#333333]">
                critical incident{critical === 1 ? "" : "s"} open
              </span>
            </p>
            <ul className="space-y-1 text-[16px] text-[#333333]">
              {o.latest_critical.slice(0, 3).map((i) => (
                <li key={i.uuid}>
                  {formatWatShortTime(i.server_time)} ·{" "}
                  <strong>{i.unit_name}</strong>
                  {i.lga_name ? `, ${i.lga_name}` : ""} —{" "}
                  {i.category.replace(/_/g, " ")}
                </li>
              ))}
            </ul>
          </section>

          <section className="grid grid-cols-2 gap-6 border border-[#EEEEEE] p-5 text-[#333333]">
            <div>
              <p className="text-[14px] font-bold uppercase tracking-[0.06em] text-[#666666]">
                Conflicting results
              </p>
              <p className="text-[48px] font-bold leading-none">
                {o.conflicts}
              </p>
            </div>
            <div>
              <p className="text-[14px] font-bold uppercase tracking-[0.06em] text-[#666666]">
                Set aside for review
              </p>
              <p className="text-[48px] font-bold leading-none">
                {o.set_aside}
              </p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

/** Full-screen view for the candidate: big figures, the map, the 18-of-27 rule. No agent data. */
export function PrincipalView() {
  const { session, signedOut, updatedAt, fetching, value } = useRoomStatus();

  if (!session.hydrated) {
    return (
      <LoadingBlock label="Loading the Principal view" className="p-8">
        <Skeleton className="h-16 w-1/2" />
      </LoadingBlock>
    );
  }
  if (!session.token) {
    return (
      <div className="p-8">
        <StaffSignInForm session={session} title="Principal view sign in" />
      </div>
    );
  }
  return (
    <RoomSessionContext.Provider value={value}>
      <div className="min-h-screen bg-white px-4 py-5 sm:px-6 xl:px-10 space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b-4 border-[#007A33] pb-4">
          <div className="space-y-2">
            <h1 className="text-[22px] sm:text-[28px] font-bold text-[#333333]">
              PDP Situation Room · Jigawa
            </h1>
            <PrincipalLabels />
          </div>
          <div className="text-[16px]">
            <UpdatedIndicator updatedAt={updatedAt} fetching={fetching} />
          </div>
        </header>
        <PrincipalScreen
          signedOutBar={signedOut ? <SignedOutBar session={session} /> : null}
        />
      </div>
    </RoomSessionContext.Provider>
  );
}

function PrincipalLabels() {
  const { data } = useRoomPoll<RoomDayResponse>("/api/room/day");
  const day = data?.day;
  return <RoomLabels rehearsal={day?.status === "rehearsal"} />;
}
