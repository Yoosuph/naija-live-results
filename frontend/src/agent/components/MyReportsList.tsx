"use client";

import { formatWat } from "../format";
import { type MessageKey, t } from "../i18n";
import type { OutboxEvidence, OutboxReport } from "../outbox";
import type { MyReport, RaceBallot, ReportType } from "../types";

interface Row {
  uuid: string;
  type: ReportType;
  raceId: number | null;
  time: string;
  status: "sent" | "waiting" | "failed";
  error?: string;
  flags: string[];
  files: number;
  fileErrors: string[];
  correction: boolean;
  note: string | null;
  held: boolean;
}

export function MyReportsList({ agentId, races, server, outbox }: {
  agentId: number;
  races: RaceBallot[];
  server: MyReport[];
  outbox: { reports: OutboxReport[]; evidence: OutboxEvidence[] };
}) {
  const raceNames = new Map(races.map((r) => [r.id, r.name]));
  const filesByReport = new Map<string, OutboxEvidence[]>();
  for (const ev of outbox.evidence) {
    const list = filesByReport.get(ev.meta.reportUuid) ?? [];
    list.push(ev);
    filesByReport.set(ev.meta.reportUuid, list);
  }
  const fileErrorsOf = (uuid: string) =>
    (filesByReport.get(uuid) ?? [])
      .filter((e) => e.state === "failed")
      .map((e) => e.error ?? t("error.generic"));

  const rows = new Map<string, Row>();
  for (const r of server) {
    const note =
      r.entered_by_agent_id === null
        ? null
        : r.entered_by_agent_id === agentId
          ? t("reports.forUnit", { unit: r.unit_code })
          : t("reports.bySupervisor");
    rows.set(r.uuid, {
      uuid: r.uuid,
      type: r.type,
      raceId: r.race_id,
      time: r.server_time,
      status: "sent",
      flags: r.flags,
      files: Math.max(r.evidence_count, filesByReport.get(r.uuid)?.length ?? 0),
      fileErrors: fileErrorsOf(r.uuid),
      correction: r.supersedes_uuid !== null,
      note,
      held: r.quarantined === true,
    });
  }
  for (const r of outbox.reports) {
    if (rows.has(r.uuid)) continue;
    rows.set(r.uuid, {
      uuid: r.uuid,
      type: r.body.type,
      raceId: r.body.race_id ?? null,
      time: r.body.device_time,
      status: r.state === "sent" ? "sent" : r.state === "failed" ? "failed" : "waiting",
      error: r.error,
      flags: r.flags ?? [],
      files: filesByReport.get(r.uuid)?.length ?? 0,
      fileErrors: fileErrorsOf(r.uuid),
      correction: Boolean(r.body.supersedes_uuid),
      note: r.proxyAgentId === undefined ? null : t("reports.forTeamMember"),
      held: r.heldForReview === true,
    });
  }
  const sorted = [...rows.values()].sort((a, b) => Date.parse(b.time) - Date.parse(a.time));

  if (sorted.length === 0) {
    return <p className="text-[15px] text-[#666666]">{t("reports.empty")}</p>;
  }

  return (
    <ul className="flex flex-col divide-y divide-[#EEEEEE] rounded border border-[#CCCCCC]">
      {sorted.map((row) => (
        <li key={row.uuid} data-uuid={row.uuid} className="flex flex-col gap-1 px-3 py-3">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-[16px] font-semibold text-[#000000]">
              {t(`type.${row.type}`)}
              {row.correction ? ` · ${t("reports.correction")}` : ""}
            </span>
            <span className="text-[13px] text-[#666666]">{formatWat(row.time)}</span>
          </div>
          {row.raceId !== null && raceNames.has(row.raceId) ? (
            <span className="text-[14px] text-[#333333]">{raceNames.get(row.raceId)}</span>
          ) : null}
          {row.status === "failed" ? (
            <span className="text-[14px] font-semibold text-[#B5443B]">
              {t("reports.failed", { detail: row.error ?? t("error.generic") })}
            </span>
          ) : (
            <span
              className={`text-[14px] ${row.status === "sent" ? "text-[#333333]" : "font-semibold text-[#8A5A00]"}`}
            >
              {row.status === "sent"
                ? row.held
                  ? t("reports.heldForReview")
                  : t("reports.sent")
                : t("reports.waiting")}
            </span>
          )}
          {row.note ? <span className="text-[13px] text-[#666666]">{row.note}</span> : null}
          {row.files > 0 ? (
            <span className="text-[13px] text-[#666666]">
              {row.files === 1 ? t("reports.oneFile") : t("reports.files", { n: row.files })}
            </span>
          ) : null}
          {row.flags.map((flag) => (
            <span key={flag} className="text-[13px] font-semibold text-[#8A5A00]">
              {t(`flag.${flag}` as MessageKey)}
            </span>
          ))}
          {row.fileErrors.map((detail, i) => (
            <span key={i} className="text-[13px] font-semibold text-[#B5443B]">
              {t("reports.fileFailed", { detail })}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}
