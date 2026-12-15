"use client";

import Link from "next/link";
import { useContext, useState } from "react";
import { formatWatShortTime } from "@/lib/format";
import { roomPost } from "./api";
import { REPORT_TYPE_LABELS } from "./format";
import type { RoomSetAsideItem, RoomUnitReport } from "./types";
import { RoomSessionContext, useRoomPoll } from "./useRoomPoll";

type ReviewAction = "verify" | "flag" | "reject" | "release" | "note";

export const SET_ASIDE_REASONS: Record<string, string> = {
  other_day: "sent for a different election day",
  day_closed: "sent after the election day closed",
  made_in_rehearsal: "made in rehearsal mode during the live day",
};

/** Send a review action for a report, then refresh every open poll. */
export function useReview(uuid: string) {
  const session = useContext(RoomSessionContext);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(action: ReviewAction, note?: string): Promise<boolean> {
    if (!session?.token) return false;
    setBusy(true);
    setError(null);
    const body: { action: ReviewAction; note?: string } = { action };
    if (note) body.note = note;
    const res = await roomPost(
      `/api/room/reports/${uuid}/review`,
      session.token,
      body,
    );
    setBusy(false);
    if (res.kind === "ok") {
      session.refresh?.();
      return true;
    }
    if (res.kind === "signed-out") session.onSignedOut();
    else setError(res.message);
    return false;
  }

  return { send, busy, error };
}

const BUTTON =
  "press border px-3 py-1 text-[12px] font-semibold disabled:opacity-50";

/** Desk review of one report: verify, flag, reject, or release a set-aside one, with a note. */
export function ReviewBar({ report }: { report: RoomUnitReport }) {
  const { send, busy, error } = useReview(report.uuid);
  const [note, setNote] = useState("");
  const setAside = report.quarantine_reason !== null;
  const undecided =
    setAside && (report.review === null || report.review === "reject");
  const act = async (action: ReviewAction) => {
    if (await send(action, note.trim() || undefined)) setNote("");
  };

  return (
    <div className="border border-[#EEEEEE] bg-[#F9F9F9] p-2 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {undecided ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => act("release")}
            className={`${BUTTON} border-[#007A33] text-[#007A33] bg-white`}
          >
            Release
          </button>
        ) : (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => act("verify")}
              className={`${BUTTON} border-[#007A33] text-[#007A33] bg-white`}
            >
              Verify
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => act("flag")}
              className={`${BUTTON} border-[#8A5A00] text-[#8A5A00] bg-white`}
            >
              Flag
            </button>
          </>
        )}
        {report.review !== "reject" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => act("reject")}
            className={`${BUTTON} border-[#B5443B] text-[#B5443B] bg-white`}
          >
            Reject
          </button>
        )}
        <label className="flex min-w-[12rem] flex-1 items-center gap-2">
          <span className="sr-only">Note for the desk log</span>
          <input
            type="text"
            value={note}
            maxLength={1000}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Note (optional)"
            className="w-full border border-[#CCCCCC] bg-white px-2 py-1 text-[12px]"
          />
        </label>
        <button
          type="button"
          disabled={busy || !note.trim()}
          onClick={() => act("note")}
          className={`${BUTTON} border-[#333333] text-[#333333] bg-white`}
        >
          Add note
        </button>
      </div>
      {error && (
        <p role="alert" className="text-[12px] text-[#B5443B]">
          {error}
        </p>
      )}
    </div>
  );
}

function SetAsideRow({
  item,
  canAct,
}: {
  item: RoomSetAsideItem;
  canAct: boolean;
}) {
  const { send, busy, error } = useReview(item.uuid);
  return (
    <li className="px-3 py-2 space-y-1">
      <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-[#666666]">
        <span>{formatWatShortTime(item.server_time)}</span>
        <span className="font-semibold text-[#333333]">
          {REPORT_TYPE_LABELS[item.type] ?? item.type}
        </span>
        <Link
          href={`/room/units/${item.unit_code}`}
          className="text-[#4774CC] hover:underline"
        >
          {item.unit_name}
        </Link>
        {item.lga_name && <span>· {item.lga_name}</span>}
      </p>
      <p className="text-[12px] text-[#8A5A00]">
        {SET_ASIDE_REASONS[item.reason] ?? item.reason}
      </p>
      {canAct && (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => send("release")}
            className={`${BUTTON} border-[#007A33] text-[#007A33] bg-white`}
          >
            Release
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => send("reject")}
            className={`${BUTTON} border-[#B5443B] text-[#B5443B] bg-white`}
          >
            Reject
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-[12px] text-[#B5443B]">
          {error}
        </p>
      )}
    </li>
  );
}

/** Reports set aside for the desk (wrong day, after close, rehearsal on a live day). */
export function SetAsideList({ canAct }: { canAct: boolean }) {
  const { data } = useRoomPoll<{ items?: RoomSetAsideItem[] }>(
    "/api/room/set-aside",
  );
  const items = data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <section className="border border-[#8A5A00] bg-white">
      <h2 className="px-3 py-2 border-b border-[#EEEEEE] text-[14px] font-bold text-[#333333]">
        Set aside for review ({items.length})
      </h2>
      <p className="px-3 pt-2 text-[12px] text-[#666666]">
        These reports were kept but do not count until the desk releases them.
      </p>
      <ul
        aria-label="Set aside for review"
        className="divide-y divide-[#EEEEEE]"
      >
        {items.map((item) => (
          <SetAsideRow key={item.uuid} item={item} canAct={canAct} />
        ))}
      </ul>
    </section>
  );
}
