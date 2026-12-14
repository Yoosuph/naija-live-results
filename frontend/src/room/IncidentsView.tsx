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
      className="border border-[#EEEEEE] border-l-4 bg-white p-3 space-y-2"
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
          <div className="flex flex-wrap gap-2">
            {!resolved && item.status === "open" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void send({ action: "acknowledge" })}
                className={`${BUTTON} border-[#333333] text-[#333333]`}
              >
                Acknowledge
              </button>
            )}
            {!resolved && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setForm("assign")}
                  className={`${BUTTON} border-[#333333] text-[#333333]`}
                >
                  Assign…
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setForm("escalate")}
                  className={`${BUTTON} border-[#B5443B] text-[#B5443B]`}
                >
                  Escalate…
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void send({ action: "resolve" })}
                  className={`${BUTTON} border-[#007A33] text-[#007A33]`}
                >
                  Resolve
                </button>
              </>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => setForm("note")}
              className={`${BUTTON} border-[#CCCCCC] text-[#333333]`}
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

/** The incident queue: critical first; the desk acknowledges, assigns, escalates and resolves. */
export function IncidentsView() {
  const { canAct } = useRoom();
  const [which, setWhich] = useState<"open" | "all">("open");
  const { data } = useRoomPoll<{ items: RoomIncidentItem[] }>(
    `/api/room/incidents?status=${which}`,
  );

  return (
    <div className="space-y-3 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[18px] font-bold text-[#333333]">Incidents</h2>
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
      {!data ? (
        <ListSkeleton />
      ) : data.items.length === 0 ? (
        <p className="border border-[#EEEEEE] p-4 text-[14px] text-[#666666]">
          {which === "open"
            ? "No open incidents."
            : "No incidents reported today."}
        </p>
      ) : (
        <ul aria-label="Incidents" className="space-y-3">
          {sortIncidents(data.items).map((item) => (
            <li key={item.uuid}>
              <IncidentCard item={item} canAct={canAct} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
