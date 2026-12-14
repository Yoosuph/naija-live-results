"use client";

import Link from "next/link";
import { useContext, useEffect, useState } from "react";
import { PartyLogo } from "@/components/PartyLogo";
import { LoadingBlock, Skeleton } from "@/components/Skeleton";
import { formatWatShortTime } from "@/lib/format";
import { roomUrl } from "./api";
import { flagsText, REPORT_TYPE_LABELS } from "./format";
import { ReviewBar, SET_ASIDE_REASONS } from "./ReviewBar";
import { useRoomMaybe } from "./RoomShell";
import { STATUS_COLOURS, STATUS_LABELS } from "./JigawaMap";
import type { RoomEvidence, RoomUnit, RoomUnitReport } from "./types";
import { RoomSessionContext, useRoomPoll } from "./useRoomPoll";

const IREV_URL = "https://www.inecelectionresults.ng";
const CLOCK_DRIFT_MS = 10 * 60 * 1000;

const REVIEW_LABELS: Record<string, string> = {
  verify: "Verified by the desk",
  flag: "Flagged by the desk",
  reject: "Rejected by the desk",
  release: "Released by the desk",
};

function Badge({
  children,
  tone = "plain",
}: {
  children: React.ReactNode;
  tone?: "plain" | "good" | "warn" | "bad";
}) {
  const cls = {
    plain: "border-[#CCCCCC] text-[#333333]",
    good: "border-[#007A33] text-[#007A33]",
    warn: "border-[#8A5A00] text-[#8A5A00]",
    bad: "border-[#E0221E] text-[#E0221E]",
  }[tone];
  return (
    <span
      className={`inline-block border px-1.5 text-[11px] font-bold uppercase ${cls}`}
    >
      {children}
    </span>
  );
}

function Figures({ payload }: { payload: Record<string, unknown> }) {
  const votes = (payload.votes ?? {}) as Record<string, number>;
  const rows: [string, unknown][] = [
    ["Registered", payload.registered],
    ["Accredited", payload.accredited],
    ["Rejected", payload.rejected],
    ["Total valid", payload.total_valid],
    ["Total used", payload.total_used],
  ];
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-[12px]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-[#666666]">{label}</dt>
            <dd className="font-semibold">
              {typeof value === "number" ? value.toLocaleString("en-GB") : "—"}
            </dd>
          </div>
        ))}
      </dl>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-[12px]">
        {Object.entries(votes).map(([party, n]) => (
          <div key={party} className="contents">
            <dt className="flex items-center gap-1.5 text-[#666666]">
              <PartyLogo code={party} size={16} />
              {party}
            </dt>
            <dd className="font-semibold">
              {Number(n).toLocaleString("en-GB")}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function PayloadView({ report }: { report: RoomUnitReport }) {
  const p = report.payload;
  if (report.type === "result" || report.type === "collation")
    return <Figures payload={p} />;
  if (report.type === "incident") {
    return (
      <p className="text-[13px] text-[#333333]">
        <span className="font-semibold">
          {String(p.category ?? "").replace(/_/g, " ")}
        </span>
        {p.ongoing ? " · ongoing" : ""}
        {p.description ? (
          <span className="block text-[#666666]">{String(p.description)}</span>
        ) : null}
      </p>
    );
  }
  const simple = Object.entries(p).filter(([, v]) =>
    ["string", "number", "boolean"].includes(typeof v),
  );
  if (simple.length === 0) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-[12px]">
      {simple.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-[#666666]">{k.replace(/_/g, " ")}</dt>
          <dd>{typeof v === "boolean" ? (v ? "yes" : "no") : String(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One evidence file, fetched with the staff token and shown from a local object URL. */
function EvidenceItem({ evidence }: { evidence: RoomEvidence }) {
  const token = useContext(RoomSessionContext)?.token ?? "";
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!token || typeof URL.createObjectURL !== "function") return;
    let url: string | null = null;
    let active = true;
    fetch(roomUrl(`/api/room/evidence/${evidence.uuid}`), {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        url = URL.createObjectURL(await res.blob());
        if (active) setSrc(url);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
      if (url && typeof URL.revokeObjectURL === "function")
        URL.revokeObjectURL(url);
    };
  }, [evidence.uuid, token]);

  const type = evidence.content_type;
  return (
    <figure className="border border-[#EEEEEE] p-2 space-y-1 text-[11px] text-[#666666]">
      {src ? (
        type.startsWith("image/") ? (
          <a href={src} target="_blank" rel="noopener noreferrer">
            {/* eslint-disable-next-line @next/next/no-img-element -- local blob URL */}
            <img
              src={src}
              alt={`${evidence.kind} photo`}
              className="max-h-48 w-auto"
            />
          </a>
        ) : type.startsWith("video/") ? (
          <video src={src} controls className="max-h-48 w-full" />
        ) : type.startsWith("audio/") ? (
          <audio src={src} controls className="w-full" />
        ) : (
          <a href={src} download className="text-[#4774CC] hover:underline">
            Download file
          </a>
        )
      ) : failed ? (
        <p>Could not load the file.</p>
      ) : (
        <Skeleton className="h-24 w-32" />
      )}
      <figcaption className="space-y-0.5">
        <span className="block font-semibold text-[#333333]">
          {evidence.kind.replace(/_/g, " ")} ·{" "}
          {(evidence.size_bytes / 1024).toFixed(0)} KB
        </span>
        <span className="block">SHA-256</span>
        <code className="block font-mono break-all text-[10px] text-[#333333]">
          {evidence.sha256}
        </code>
      </figcaption>
    </figure>
  );
}

function ReportItem({
  report,
  canAct,
}: {
  report: RoomUnitReport;
  canAct: boolean;
}) {
  const drift =
    report.device_time !== null &&
    Math.abs(
      new Date(report.device_time).getTime() -
        new Date(report.server_time).getTime(),
    ) > CLOCK_DRIFT_MS;
  return (
    <li
      className={`border-l-4 pl-3 py-2 space-y-2 ${report.superseded || report.quarantine_reason ? "border-[#CCCCCC] opacity-80" : "border-[#007A33]"}`}
    >
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <span className="text-[#666666]">
          {formatWatShortTime(report.server_time)}
        </span>
        <span className="text-[14px] font-bold text-[#333333]">
          {REPORT_TYPE_LABELS[report.type] ?? report.type}
        </span>
        {report.counted && <Badge tone="good">Counted</Badge>}
        {report.superseded && <Badge>Superseded</Badge>}
        {report.supersedes_uuid && <Badge>Correction</Badge>}
        {report.quarantine_reason && <Badge tone="warn">Set aside</Badge>}
        {report.is_rehearsal && <Badge tone="warn">Rehearsal</Badge>}
        {report.entered_by_proxy && <Badge>Entered for the agent</Badge>}
        {report.review && (
          <Badge tone={report.review === "reject" ? "bad" : "plain"}>
            {REVIEW_LABELS[report.review] ?? report.review}
          </Badge>
        )}
        {report.incident && (
          <Badge tone={report.incident.status === "resolved" ? "good" : "bad"}>
            {report.incident.status}
          </Badge>
        )}
        {typeof report.payload.severity === "string" && (
          <Badge tone="bad">{report.payload.severity}</Badge>
        )}
      </div>
      {drift && (
        <p className="text-[12px] text-[#8A5A00]">
          Phone clock said {formatWatShortTime(report.device_time)}
        </p>
      )}
      {report.quarantine_reason && (
        <p className="text-[12px] text-[#8A5A00]">
          Set aside:{" "}
          {SET_ASIDE_REASONS[report.quarantine_reason] ??
            report.quarantine_reason}
          . It does not count unless the desk releases it.
        </p>
      )}
      <PayloadView report={report} />
      {report.flags.length > 0 && (
        <p className="text-[12px] text-[#B5443B]">
          Checks raised: {flagsText(report.flags)}
        </p>
      )}
      {report.agent && (
        <p className="text-[12px] text-[#333333]">
          Agent: {report.agent.name} ·{" "}
          <a
            href={`tel:${report.agent.phone}`}
            className="text-[#4774CC] hover:underline"
          >
            {report.agent.phone}
          </a>
        </p>
      )}
      {report.actions.length > 0 && (
        <div className="text-[12px] text-[#666666] space-y-0.5">
          {report.actions.map((a, i) => (
            <p key={i}>
              {formatWatShortTime(a.created_at)} · {a.actor}:{" "}
              {a.action.replace(/_/g, " ")}
              {a.assignee ? ` → ${a.assignee}` : ""}
              {a.note ? ` — ${a.note}` : ""}
            </p>
          ))}
        </div>
      )}
      {canAct &&
        (report.type === "result" ||
          report.type === "collation" ||
          report.quarantine_reason) && <ReviewBar report={report} />}
      {report.evidence.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {report.evidence.map((e) => (
            <EvidenceItem key={e.uuid} evidence={e} />
          ))}
        </div>
      )}
    </li>
  );
}

/** Everything our agents sent from one unit, in the order the server received it. */
export function UnitTimeline({ code }: { code: string }) {
  const { data, error } = useRoomPoll<RoomUnit>(`/api/room/units/${code}`);
  const canAct = useRoomMaybe()?.canAct ?? false;

  if (!data) {
    if (error)
      return (
        <p className="border border-[#B5443B] p-4 text-[14px] text-[#B5443B]">
          {error}
        </p>
      );
    return (
      <LoadingBlock label="Loading the unit timeline" className="space-y-3">
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </LoadingBlock>
    );
  }

  const { unit, coverage } = data;
  const where = [
    unit.ward_name && `${unit.ward_name} ward`,
    unit.lga_name && `${unit.lga_name} LGA`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="space-y-4 max-w-3xl">
      <Link
        href="/room/coverage"
        className="text-[13px] text-[#4774CC] hover:underline"
      >
        ← Coverage
      </Link>
      <header className="space-y-1">
        <h1 className="text-[22px] font-bold text-[#333333]">{unit.name}</h1>
        <p className="text-[13px] text-[#666666]">
          {unit.code}
          {where ? ` · ${where}` : ""}
        </p>
        {coverage && (
          <p className="inline-flex items-center gap-1.5 text-[13px] text-[#333333]">
            <span
              aria-hidden="true"
              className="inline-block w-2.5 h-2.5 rounded-full"
              style={{ backgroundColor: STATUS_COLOURS[coverage.status] }}
            />
            {STATUS_LABELS[coverage.status]}
          </p>
        )}
        <p className="text-[12px] text-[#666666]">
          Compare with the official upload on{" "}
          <a
            href={IREV_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#4774CC] hover:underline"
          >
            INEC IReV
          </a>{" "}
          — search for {unit.code}.
        </p>
      </header>
      {data.reports.length === 0 ? (
        <p className="border border-[#EEEEEE] p-4 text-[14px] text-[#666666]">
          No reports from this unit yet.
        </p>
      ) : (
        <ol aria-label="Reports at this unit" className="space-y-3">
          {data.reports.map((r) => (
            <ReportItem key={r.uuid} report={r} canAct={canAct} />
          ))}
        </ol>
      )}
    </div>
  );
}
