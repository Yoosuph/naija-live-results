"use client";

import { useEffect, useRef, useState } from "react";
import { roomUrl } from "./api";

/** Gaps between demo reports: random, so updates arrive the way real ones do. */
export const MIN_GAP_MS = 3_000;
export const MAX_GAP_MS = 8_000;
/** A forgotten tab must not run the demo all night. */
export const MAX_RUN_MS = 30 * 60 * 1000;

interface TickReply {
  sent: number;
  remaining: number;
}

/**
 * Rehearsal only: while running, this page asks the server every few seconds to have a
 * few demo agents send their next report, and refreshes the room when they do. It runs in
 * this browser tab (the server cannot run a loop on its own), so it stops when the tab
 * closes, when Stop is pressed, when every demo agent is done, or after 30 minutes.
 */
export function LiveDemo({
  daySlug,
  token,
  onSent,
}: {
  daySlug: string;
  token: string;
  onSent: () => void;
}) {
  const [running, setRunning] = useState(false);
  const [sent, setSent] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const runId = useRef(0);
  const timer = useRef<number | null>(null);
  const startedAt = useRef(0);
  const onSentRef = useRef(onSent);
  onSentRef.current = onSent;

  function clearTimer() {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }

  function stop(message: string | null) {
    runId.current += 1;
    clearTimer();
    setRunning(false);
    setNote(message);
  }

  function schedule(id: number) {
    const gap = MIN_GAP_MS + Math.random() * (MAX_GAP_MS - MIN_GAP_MS);
    timer.current = window.setTimeout(() => void tick(id), gap);
  }

  async function tick(id: number) {
    if (id !== runId.current) return;
    if (Date.now() - startedAt.current >= MAX_RUN_MS) {
      stop("Live demo stopped after 30 minutes. Start it again to carry on.");
      return;
    }
    const count = 1 + Math.floor(Math.random() * 4);
    let res: Response;
    try {
      res = await fetch(
        roomUrl(
          `/api/admin/election-days/${encodeURIComponent(daySlug)}/demo-tick`,
        ),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ count }),
        },
      );
    } catch {
      if (id === runId.current) schedule(id); // no signal: try again shortly
      return;
    }
    if (id !== runId.current) return;
    if (!res.ok) {
      let message = `The server answered ${res.status}.`;
      try {
        const body = (await res.json()) as { detail?: unknown };
        if (typeof body.detail === "string") message = body.detail;
      } catch {
        // keep the status message
      }
      stop(`Live demo stopped: ${message}`);
      return;
    }
    const body = (await res.json()) as TickReply;
    if (id !== runId.current) return;
    setSent((n) => n + body.sent);
    if (body.sent > 0) onSentRef.current();
    if (body.remaining === 0) {
      stop("Live demo finished. Every demo agent has finished their day.");
      return;
    }
    schedule(id);
  }

  function start() {
    runId.current += 1;
    const id = runId.current;
    startedAt.current = Date.now();
    setSent(0);
    setNote(null);
    setRunning(true);
    void tick(id);
  }

  useEffect(
    () => () => {
      runId.current += 1;
      clearTimer();
    },
    [],
  );

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {running ? (
        <button
          type="button"
          onClick={() => stop(null)}
          className="press border border-[#B5443B] bg-white px-2.5 py-1 font-semibold text-[#B5443B]"
        >
          Stop live demo
        </button>
      ) : (
        <button
          type="button"
          onClick={start}
          title="Demo agents send reports at random times while this page stays open"
          className="press border border-[#007A33] bg-[#007A33] px-2.5 py-1 font-semibold text-white"
        >
          Start live demo
        </button>
      )}
      {(running || note) && (
        <span
          role="status"
          className="inline-flex items-center gap-1.5 text-[#333333]"
        >
          {running && (
            <>
              <span
                aria-hidden="true"
                className="status-dot inline-block h-2 w-2 rounded-full bg-[#E0221E]"
              />
              Live demo running · {sent.toLocaleString("en-GB")}{" "}
              {sent === 1 ? "report" : "reports"} sent
            </>
          )}
          {!running && note}
        </span>
      )}
    </span>
  );
}
