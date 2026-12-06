"use client";

import type { LiveConnectionState } from "@/lib/live-status";

interface LiveStatusLineProps {
  statusLine: string;
  connectionMode: LiveConnectionState;
  isPaused: boolean;
  refreshing: boolean;
  onTogglePause: () => void;
  onRefreshNow: () => void;
}

export function LiveStatusLine({
  statusLine,
  connectionMode,
  isPaused,
  refreshing,
  onTogglePause,
  onRefreshNow,
}: LiveStatusLineProps) {
  return (
    <div
      className="flex flex-wrap items-center gap-2.5 text-[12px]"
      data-connection-mode={connectionMode}
    >
      <span
        role="status"
        aria-live="polite"
        className={`tabular-nums ${
          connectionMode === "offline" ? "text-[#333333] font-semibold" : "text-[#666666]"
        }`}
      >
        {statusLine}
      </span>
      <button
        type="button"
        onClick={onTogglePause}
        aria-label={isPaused ? "Resume live updates" : "Pause live updates"}
        className="px-2 py-0.5 rounded-[2px] border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[11px] font-semibold text-[#333333] cursor-pointer"
      >
        {isPaused ? "Resume" : "Pause"}
      </button>
      <button
        type="button"
        onClick={onRefreshNow}
        disabled={refreshing}
        aria-label="Refresh results now"
        className="px-2 py-0.5 rounded-[2px] border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[11px] font-semibold text-[#333333] disabled:opacity-50 cursor-pointer"
      >
        {refreshing ? "Refreshing…" : "Refresh"}
      </button>
    </div>
  );
}
