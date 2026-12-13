"use client";

import { useEffect, useState } from "react";
import { listMyReports } from "../agent-api";
import { t } from "../i18n";
import { listOutbox, type OutboxEvidence, type OutboxReport, subscribeOutbox } from "../outbox";
import { routeHref } from "../route";
import type { AgentMe, MyReport } from "../types";
import { MyReportsList } from "./MyReportsList";
import { ListSkeleton } from "./Skeletons";

export function MyReportsView({ me }: { me: AgentMe }) {
  const [server, setServer] = useState<MyReport[]>([]);
  const [serverOk, setServerOk] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [local, setLocal] = useState<{ reports: OutboxReport[]; evidence: OutboxEvidence[] }>({
    reports: [],
    evidence: [],
  });

  useEffect(() => {
    let alive = true;
    async function load() {
      const [fromServer, fromPhone] = await Promise.all([
        listMyReports(200).then(
          (r) => ({ ok: true, r }),
          () => ({ ok: false, r: [] as MyReport[] })
        ),
        listOutbox().catch(() => ({ reports: [], evidence: [] })),
      ]);
      if (!alive) return;
      if (fromServer.ok) setServer(fromServer.r);
      setServerOk(fromServer.ok);
      setLocal(fromPhone);
      setLoaded(true);
    }
    void load();
    const unsubscribe = subscribeOutbox(() => void load());
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  return (
    <section className="flex flex-col gap-4">
      <div>
        <a
          href={routeHref({ view: "home" })}
          className="inline-flex min-h-[44px] items-center text-[14px] text-[#4774CC] underline"
        >
          ← {t("common.back")}
        </a>
        <h1 className="text-[22px] font-bold text-[#000000]">{t("reports.title")}</h1>
      </div>
      {serverOk ? null : <p className="text-[14px] text-[#8A5A00]">{t("reports.offline")}</p>}
      {loaded ? (
        <div className="view-enter">
          <MyReportsList agentId={me.agent.id} races={me.races} server={server} outbox={local} />
        </div>
      ) : (
        <ListSkeleton />
      )}
    </section>
  );
}
