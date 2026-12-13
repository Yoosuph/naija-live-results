"use client";

import { useEffect, useState } from "react";
import { fetchProxyBallot, fetchTeam } from "../agent-api";
import { t } from "../i18n";
import { routeHref } from "../route";
import {
  getCachedProxyBallot,
  getCachedTeam,
  setCachedProxyBallot,
  setCachedTeam,
} from "../session";
import type { Ballot, ReportType, TeamMember } from "../types";
import { ReportScreen } from "./ReportScreen";
import { FormSkeleton, ListSkeleton } from "./Skeletons";
import { TeamList } from "./TeamList";

/** The supervisor's team; served from the last saved copy when offline. */
function useTeam(): { team: TeamMember[] | null; fresh: boolean; loading: boolean } {
  const [team, setTeam] = useState<TeamMember[] | null>(() => getCachedTeam());
  const [fresh, setFresh] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    fetchTeam().then(
      (members) => {
        if (!alive) return;
        setCachedTeam(members);
        setTeam(members);
        setFresh(true);
        setLoading(false);
      },
      () => {
        if (alive) setLoading(false);
      }
    );
    return () => {
      alive = false;
    };
  }, []);
  return { team, fresh, loading };
}

export function TeamView() {
  const { team, fresh, loading } = useTeam();
  return (
    <section className="flex flex-col gap-4">
      <div>
        <a
          href={routeHref({ view: "home" })}
          className="inline-flex min-h-[44px] items-center text-[14px] text-[#4774CC] underline"
        >
          ← {t("common.back")}
        </a>
        <h1 className="text-[22px] font-bold text-[#000000]">{t("team.title")}</h1>
      </div>
      {team === null ? (
        loading ? (
          <ListSkeleton rows={5} />
        ) : (
          <p className="text-[15px] text-[#666666]">{t("team.offline")}</p>
        )
      ) : (
        <>
          {fresh ? null : <p className="text-[14px] text-[#8A5A00]">{t("team.cached")}</p>}
          <TeamList members={team} />
        </>
      )}
    </section>
  );
}

/** A supervisor entering a report for a team member (uses that member's ballot). */
export function ProxyReportScreen({ agentId, type, onDone, flushNow }: {
  agentId: number;
  type: ReportType;
  onDone: (message: string) => void;
  flushNow: () => Promise<void>;
}) {
  const { team } = useTeam();
  const [ballot, setBallot] = useState<Ballot | null>(() => getCachedProxyBallot(agentId));
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    fetchProxyBallot(agentId).then(
      (fresh) => {
        if (!alive) return;
        setCachedProxyBallot(agentId, fresh);
        setBallot(fresh);
        setLoading(false);
      },
      (err: { status?: number }) => {
        if (!alive) return;
        if (err?.status === 403) setProblem(t("team.notInTeam"));
        setLoading(false);
      }
    );
    return () => {
      alive = false;
    };
  }, [agentId]);

  const member = team?.find((m) => m.id === agentId);
  if (problem) return <p className="text-[15px] font-semibold text-[#B5443B]">{problem}</p>;
  if (!ballot) {
    if (loading) return <FormSkeleton />;
    return <p className="text-[15px] text-[#666666]">{t("team.ballotOffline")}</p>;
  }
  if (!ballot.report_types.includes(type)) {
    return <p className="text-[15px] text-[#666666]">{t("team.typeNotAllowed")}</p>;
  }

  return (
    <ReportScreen
      ballot={ballot}
      type={type}
      proxy={agentId}
      subtitle={t("team.enteringFor", {
        name: member?.full_name ?? `#${agentId}`,
        unit: ballot.unit.name,
      })}
      onDone={onDone}
      flushNow={flushNow}
    />
  );
}
