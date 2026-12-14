"use client";

import Link from "next/link";
import { useContext, useState } from "react";
import { ListSkeleton } from "@/agent/components/Skeletons";
import { formatWatShortTime } from "@/lib/format";
import { roomPost } from "./api";
import { useRoom } from "./RoomShell";
import type { RoomIncidentItem, Severity } from "./types";
import { RoomSessionContext, useRoomPoll } from "./useRoomPoll";

export const SEVERITY_COLOURS: Record<Severity, string> = {
  critical: "#E0221E",
  high: "#B5443B",
  medium: "#8A5A00",
  low: "#666666",
};
const SEVERITY_RANK: Record<string, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const STATUS_LABELS: Record<string, string> = {
  open: "Open",
  acknowledged: "Acknowledged",
  escalated: "Escalated",
  resolved: "Resolved",
};

type Action = "acknowledge" | "assign" | "escalate" | "resolve" | "note";
type FormKind = "assign" | "escalate" | "note" | null;

/** Critical first, then the newest. The server sorts too; this keeps the screen honest. */
export function sortIncidents<
  T extends { severity: string; server_time: string },
>(items: T[]): T[] {
  return [...items].sort(
    (a, b) =>
      (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0) ||
      new Date(b.server_time).getTime() - new Date(a.server_time).getTime(),
  );
}

const BUTTON =
  "press border px-3 py-1 text-[12px] font-semibold bg-white disabled:opacity-50";
/** Main actions: filled, so the desk's next step stands out. */
const MAIN =
  "press border px-3 py-1.5 text-[13px] font-bold text-white disabled:opacity-50";
/** Less frequent actions: quiet text buttons. */
const QUIET =
  "press px-2 py-1 text-[12px] font-semibold underline-offset-2 hover:underline disabled:opacity-50";

function IncidentCard({
  item,
  canAct,
}: {
  item: RoomIncidentItem;
  canAct: boolean;
}) {
  const session = useContext(RoomSessionContext);
  const [form, setForm] = useState<FormKind>(null);
  const [assignee, setAssignee] = useState("");
  const [team, setTeam] = useState("Security");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resolved = item.status === "resolved";

  async function send(body: {
    action: Action;
    assignee?: string;
    note?: string;
  }) {
    if (!session?.token) return;
    setBusy(true);
    setError(null);
    const res = await roomPost(
      `/api/room/incidents/${item.uuid}/actions`,
      session.token,
      body,
    );
    setBusy(false);
    if (res.kind === "ok") {
      setForm(null);
      setAssignee("");
      setNote("");
      session.refresh?.();
    } else if (res.kind === "signed-out") {
      session.onSignedOut();
    } else {
      setError(res.message);
    }
  }

  function submitForm() {
    const text = note.trim();
    if (form === "assign") {
      if (!assignee.trim()) return setError("Say who it is assigned to.");
      void send({
        action: "assign",
        assignee: assignee.trim(),
        ...(text ? { note: text } : {}),
      });
    } else if (form === "escalate") {
      void send({
        action: "escalate",
        note: text ? `${team}: ${text}` : `${team} team`,
      });
    } else if (form === "note") {
      if (!text) return setError("Write the note first.");
      void send({ action: "note", note: text });
    }
  }

  const colour = SEVERITY_COLOURS[item.severity] ?? "#666666";
  return (
    <article
      data-uuid={item.uuid}
      className="h-full border border-[#EEEEEE] border-l-4 bg-white p-3 space-y-2"
      style={{ borderLeftColor: colour }}
    >
      <header className="flex flex-wrap items-center gap-2 text-[12px]">
        <span
          className="px-1.5 text-[11px] font-bold uppercase text-white"
          style={{ backgroundColor: colour }}
        >
          {item.severity}
        </span>
        <span className="text-[14px] font-bold text-[#333333]">
          {item.category.replace(/_/g, " ")}
        </span>
        <span className="border border-[#CCCCCC] px-1.5 text-[11px] font-semibold uppercase text-[#333333]">
          {STATUS_LABELS[item.status] ?? item.status}
        </span>
        {item.ongoing && !resolved && (
          <span className="text-[#B5443B] font-semibold">ongoing</span>
        )}
        {item.set_aside && (
          <span className="border border-[#8A5A00] px-1.5 text-[11px] font-bold text-[#8A5A00]">
            Set aside — release it from the overview
          </span>
        )}
        <span className="ml-auto text-[#666666]">
          {formatWatShortTime(item.server_time)}
        </span>
      </header>
      <p className="text-[13px] text-[#333333]">
        <Link
          href={`/room/units/${item.unit_code}`}
          className="font-semibold text-[#4774CC] hover:underline"
        >
          {item.unit_name}
        </Link>
        <span className="text-[#666666]">
          {" "}
          · {item.unit_code}
          {item.lga_name ? ` · ${item.lga_name}` : ""}
        </span>
      </p>
      {item.description && (
        <p className="text-[13px] text-[#333333]">{item.description}</p>
      )}
      {item.assignee && (
        <p className="text-[12px] text-[#333333]">
          Assigned to {item.assignee}
        </p>
      )}

      {item.actions.length > 0 && (
        <div className="border-t border-[#EEEEEE] pt-2 space-y-1 text-[12px] text-[#666666]">
          {item.actions.map((a, i) => (
            <p key={a.id ?? i}>
              {formatWatShortTime(a.created_at)} ·{" "}
              <span className="font-semibold text-[#333333]">{a.actor}</span>{" "}
              {a.action}
              {a.assignee ? ` → ${a.assignee}` : ""}
              {a.note ? ` — ${a.note}` : ""}
            </p>
          ))}
        </div>
      )}

      {canAct && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {!resolved && item.status === "open" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void send({ action: "acknowledge" })}
                className={`${MAIN} border-[#333333] bg-[#333333] hover:bg-[#000000]`}
              >
                Acknowledge
              </button>
            )}
            {!resolved && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void send({ action: "resolve" })}
                  className={`${MAIN} border-[#007A33] bg-[#007A33] hover:bg-[#00602A]`}
                >
                  Resolve
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setForm("assign")}
                  className={`${QUIET} text-[#333333]`}
                >
                  Assign…
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setForm("escalate")}
                  className={`${QUIET} text-[#B5443B]`}
                >
                  Escalate…
                </button>
              </>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => setForm("note")}
              className={`${QUIET} text-[#4774CC]`}
            >
              Note
            </button>
          </div>
          {form && (
            <div className="notice-enter flex flex-wrap items-end gap-2 border border-[#EEEEEE] bg-[#F9F9F9] p-2">
              {form === "assign" && (
                <label className="text-[12px] text-[#333333]">
                  Assign to
                  <input
                    type="text"
                    value={assignee}
                    maxLength={120}
                    onChange={(e) => setAssignee(e.target.value)}
                    placeholder="Name or role"
                    className="mt-0.5 block border border-[#CCCCCC] bg-white px-2 py-1 text-[13px]"
                  />
                </label>
              )}
              {form === "escalate" && (
                <label className="text-[12px] text-[#333333]">
                  Escalate to
                  <select
                    value={team}
                    onChange={(e) => setTeam(e.target.value)}
                    className="mt-0.5 block border border-[#CCCCCC] bg-white px-2 py-1 text-[13px]"
                  >
                    <option>Security</option>
                    <option>Legal</option>
                  </select>
                </label>
              )}
              <label className="min-w-[12rem] flex-1 text-[12px] text-[#333333]">
                Note
                <input
                  type="text"
                  value={note}
                  maxLength={900}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={
                    form === "note" ? "What happened next" : "Optional"
                  }
                  className="mt-0.5 block w-full border border-[#CCCCCC] bg-white px-2 py-1 text-[13px]"
                />
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={submitForm}
                className={`${BUTTON} border-[#333333] bg-[#333333] text-white`}
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => {
                  setForm(null);
                  setError(null);
                }}
                className="press px-2 py-1 text-[12px] text-[#4774CC] hover:underline"
              >
                Cancel
              </button>
            </div>
          )}
          {error && (
            <p role="alert" className="text-[12px] text-[#B5443B]">
              {error}
            </p>
          )}
        </div>
      )}
    </article>
  );
}

const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];
const NO_LGA = "No LGA";

/** The incident queue: critical first; the desk acknowledges, assigns, escalates and resolves. */
export function IncidentsView() {
  const { canAct } = useRoom();
  const [which, setWhich] = useState<"open" | "all">("open");
  const [severity, setSeverity] = useState<Severity | null>(null);
  const [lga, setLga] = useState("");
  const { data } = useRoomPoll<{ items: RoomIncidentItem[] }>(
    `/api/room/incidents?status=${which}`,
  );
  const items = data?.items ?? [];
  const bySeverity = Object.fromEntries(
    SEVERITIES.map((s) => [s, items.filter((i) => i.severity === s).length]),
  ) as Record<Severity, number>;
  const lgaOf = (i: RoomIncidentItem) => i.lga_name ?? NO_LGA;
  const lgaCounts = new Map<string, number>();
  for (const i of items)
    lgaCounts.set(lgaOf(i), (lgaCounts.get(lgaOf(i)) ?? 0) + 1);
  // Keep the chosen LGA listed even after its last incident is resolved.
  if (lga && !lgaCounts.has(lga)) lgaCounts.set(lga, 0);
  const lgaNames = [...lgaCounts.keys()].sort((a, b) => a.localeCompare(b));
  const shown = sortIncidents(
    items.filter(
      (i) =>
        (severity === null || i.severity === severity) &&
        (!lga || lgaOf(i) === lga),
    ),
  );

  const chip = (pressed: boolean) =>
    `press inline-flex items-center gap-1.5 border px-2.5 py-1 text-[12px] font-semibold disabled:opacity-40 ${pressed ? "border-[#333333] bg-[#333333] text-white" : "border-[#CCCCCC] bg-white text-[#333333] hover:border-[#333333]"}`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[18px] font-bold text-[#333333]">
          Incidents
          {data && (
            <span className="ml-2 text-[14px] font-normal text-[#666666]">
              {shown.length === items.length
                ? `${items.length} ${which === "open" ? "open" : "in all"}`
                : `${shown.length} of ${items.length} shown`}
            </span>
          )}
        </h2>
        <div
          role="group"
          aria-label="Which incidents"
          className="inline-flex border border-[#333333]"
        >
          {(["open", "all"] as const).map((w) => (
            <button
              key={w}
              type="button"
              aria-pressed={which === w}
              onClick={() => setWhich(w)}
              className={`press px-3 py-1 text-[12px] font-semibold ${which === w ? "bg-[#333333] text-white" : "bg-white text-[#333333]"}`}
            >
              {w === "open" ? "Open" : "All"}
            </button>
          ))}
        </div>
      </div>

      {data && items.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border border-[#EEEEEE] bg-[#F9F9F9] px-3 py-2">
          <div
            role="group"
            aria-label="Severity"
            className="flex flex-wrap gap-1.5"
          >
            <button
              type="button"
              aria-pressed={severity === null}
              onClick={() => setSeverity(null)}
              className={chip(severity === null)}
            >
              All severities <span>{items.length}</span>
            </button>
            {SEVERITIES.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={severity === s}
                disabled={bySeverity[s] === 0 && severity !== s}
                onClick={() => setSeverity(s)}
                className={chip(severity === s)}
              >
                <span
                  aria-hidden="true"
                  className="inline-block h-2.5 w-2.5"
                  style={{ backgroundColor: SEVERITY_COLOURS[s] }}
                />
                {s[0]!.toUpperCase() + s.slice(1)} <span>{bySeverity[s]}</span>
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-[12px] font-semibold text-[#333333]">
            LGA
            <select
              value={lga}
              onChange={(e) => setLga(e.target.value)}
              className="border border-[#CCCCCC] bg-white px-2 py-1 text-[13px] font-normal"
            >
              <option value="">All LGAs</option>
              {lgaNames.map((name) => (
                <option key={name} value={name}>
                  {name} ({lgaCounts.get(name)})
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {!data ? (
        <ListSkeleton />
      ) : items.length === 0 ? (
        <p className="border border-[#EEEEEE] p-4 text-[14px] text-[#666666]">
          {which === "open"
            ? "No open incidents."
            : "No incidents reported today."}
        </p>
      ) : shown.length === 0 ? (
        <p className="border border-[#EEEEEE] p-4 text-[14px] text-[#666666]">
          No incidents match these filters.
        </p>
      ) : (
        <ul aria-label="Incidents" className="grid gap-3 xl:grid-cols-2">
          {shown.map((item) => (
            <li key={item.uuid} className="min-w-0">
              <IncidentCard item={item} canAct={canAct} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
