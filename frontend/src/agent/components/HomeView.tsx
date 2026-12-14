"use client";

import { useEffect, useState } from "react";
import { listMyReports } from "../agent-api";
import { formatWat } from "../format";
import { t } from "../i18n";
import { listOutbox, subscribeOutbox } from "../outbox";
import { routeHref } from "../route";
import type { AgentMe, ReportType } from "../types";

interface Latest {
  time: string;
  sent: boolean;
}

/** Latest report of each type for the agent's own unit, from the server and this phone. */
function useLatestByType(
  me: AgentMe,
): Partial<Record<ReportType, Latest>> | null {
  // null until the first load, so the "next" prompt never flashes the wrong step.
  const [latest, setLatest] = useState<Partial<
    Record<ReportType, Latest>
  > | null>(null);

  useEffect(() => {
    let alive = true;
    async function load() {
      const [server, local] = await Promise.all([
        listMyReports().catch(() => []),
        listOutbox().catch(() => ({ reports: [], evidence: [] })),
      ]);
      const seen = new Set<string>();
      const next: Partial<Record<ReportType, Latest & { at: number }>> = {};
      const consider = (type: ReportType, time: string, sent: boolean) => {
        const at = Date.parse(time);
        const current = next[type];
        if (!current || at > current.at) next[type] = { time, sent, at };
      };
      for (const r of server) {
        if (r.unit_code !== me.unit.code) continue;
        seen.add(r.uuid);
        consider(r.type, r.server_time, true);
      }
      for (const r of local.reports) {
        if (
          r.proxyAgentId !== undefined ||
          seen.has(r.uuid) ||
          r.state === "failed"
        )
          continue;
        consider(r.body.type, r.body.device_time, r.state === "sent");
      }
      if (alive) setLatest(next);
    }
    void load();
    const unsubscribe = subscribeOutbox(() => void load());
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [me.unit.code]);

  return latest;
}

export function HomeView({ me }: { me: AgentMe }) {
  const latest = useLatestByType(me);
  const day = me.election_day;
  const isSupervisor = me.agent.role !== "pu";
  const checklist = me.report_types.filter((type) => type !== "incident");
  // The first step not yet sent or saved on this phone; a saved one will send by itself.
  const next = latest
    ? (checklist.find((type) => !latest[type]) ?? null)
    : undefined;

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-[22px] font-bold text-[#000000]">
        {t("home.greeting", {
          name: me.agent.full_name.split(" ")[0] ?? me.agent.full_name,
        })}
      </h1>

      <div className="rounded border border-[#CCCCCC] p-3">
        <p className="text-[13px] uppercase tracking-[0.04em] text-[#666666]">
          {t("home.unit")}
        </p>
        <p className="text-[18px] font-bold text-[#000000]">{me.unit.name}</p>
        <p className="text-[14px] text-[#333333]">
          {t("home.code")} {me.unit.code}
          {me.unit.ward_name
            ? ` · ${t("home.ward")} ${me.unit.ward_name}`
            : ""}{" "}
          · {t("home.lga")} {me.unit.lga_name}
        </p>
        {me.agent.is_reserve ? (
          <p className="mt-1 text-[13px] font-semibold text-[#8A5A00]">
            {t("home.reserve")}
          </p>
        ) : null}
      </div>

      {day ? (
        <>
          <p className="text-[14px] text-[#333333]">
            {t("home.day")}: <strong>{day.name}</strong> ·{" "}
            {day.status === "rehearsal"
              ? t("status.rehearsal")
              : t("status.live")}
          </p>

          {next ? (
            <a
              href={routeHref({ view: "report", type: next })}
              className="press flex min-h-[64px] items-center justify-between gap-3 rounded border-2 border-[#007A33] bg-[#007A33] px-4 py-3 text-white hover:bg-[#00602A] active:bg-[#004D20]"
            >
              <span className="flex flex-col">
                <span className="text-[18px] font-bold">
                  {t("home.next", { step: t(`type.${next}`) })}
                </span>
                <span className="text-[13px] text-white/90">
                  {t("home.nextHint")}
                </span>
              </span>
              <span aria-hidden="true" className="text-[28px] leading-none">
                ›
              </span>
            </a>
          ) : next === null ? (
            <p className="rounded border border-[#007A33] bg-[#E5F2EA] px-4 py-3 text-[16px] font-semibold text-[#004D20]">
              <span aria-hidden="true">✓ </span>
              <span>{t("home.allDone")}</span>
            </p>
          ) : null}

          <a
            href={routeHref({ view: "report", type: "incident" })}
            className="press flex min-h-[64px] flex-col justify-center rounded border-2 border-[#E0221E] bg-white px-4 py-3 hover:bg-[#FFF5F5] active:bg-[#FFECEC]"
          >
            <span className="text-[18px] font-bold text-[#E0221E]">
              {t("type.incident")}
            </span>
            <span className="text-[13px] text-[#333333]">
              {t("home.incidentHint")}
            </span>
          </a>

          <div>
            <h2 className="mb-2 text-[16px] font-bold text-[#000000]">
              {t("home.checklist")}
            </h2>
            <ul className="flex flex-col divide-y divide-[#EEEEEE] rounded border border-[#CCCCCC]">
              {checklist.map((type) => {
                const item = latest?.[type];
                return (
                  <li key={type}>
                    <a
                      href={routeHref({ view: "report", type })}
                      data-next={type === next ? "" : undefined}
                      className={`press flex min-h-[56px] items-center justify-between gap-3 py-2 pr-2 hover:bg-[#F7F7F7] active:bg-[#F0F0F0] ${
                        type === next
                          ? "border-l-4 border-[#007A33] pl-2"
                          : "pl-3"
                      }`}
                    >
                      <span className="text-[16px] text-[#333333]">
                        <span
                          aria-hidden="true"
                          className="mr-2 inline-block w-4"
                        >
                          {item?.sent ? "✓" : item ? "…" : ""}
                        </span>
                        {t(`type.${type}`)}
                      </span>
                      <span
                        className={`text-right text-[13px] ${
                          item?.sent
                            ? "text-[#333333]"
                            : item
                              ? "text-[#8A5A00]"
                              : "text-[#999999]"
                        }`}
                      >
                        {item
                          ? item.sent
                            ? t("home.done", { time: formatWat(item.time) })
                            : t("home.queued", { time: formatWat(item.time) })
                          : t("home.notYet")}
                        <span
                          aria-hidden="true"
                          className="ml-2 text-[20px] text-[#999999]"
                        >
                          ›
                        </span>
                      </span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      ) : (
        <p className="rounded bg-[#F4F4F4] p-3 text-[15px] text-[#333333]">
          {t("home.noDay")}
        </p>
      )}

      <nav className="flex flex-col gap-2">
        <a
          href={routeHref({ view: "reports" })}
          className="flex min-h-[44px] items-center text-[16px] text-[#4774CC] underline"
        >
          {t("home.reports")}
        </a>
        {isSupervisor ? (
          <a
            href={routeHref({ view: "team" })}
            className="flex min-h-[44px] items-center text-[16px] text-[#4774CC] underline"
          >
            {t("home.team")}
          </a>
        ) : null}
      </nav>
    </section>
  );
}
