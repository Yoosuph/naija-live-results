"use client";

import { formatWatShortTime } from "@/lib/format";

interface OfflineStaleNoticeProps {
  savedAt: string | null;
  fallbackUpdatedAt?: string | null;
  refreshing: boolean;
  onRetry: () => void;
}

export function OfflineStaleNotice({
  savedAt,
  fallbackUpdatedAt,
  refreshing,
  onRetry,
}: OfflineStaleNoticeProps) {
  const ts = savedAt ?? fallbackUpdatedAt;
  const timeLabel = ts ? formatWatShortTime(ts) : "--:-- WAT";

  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-[#F4F4F4] border border-[#CCCCCC] px-3.5 py-2.5 text-[12.6px] text-[#333333] flex flex-wrap items-center justify-between gap-3"
    >
      <p className="tabular-nums">
        <strong className="font-bold">Offline</strong> – showing last known results from{" "}
        <span className="font-semibold">{timeLabel}</span>. Live updates will resume when the API
        is reachable.
      </p>
      <button
        type="button"
        onClick={onRetry}
        disabled={refreshing}
        className="px-2.5 py-1 border border-[#333333] bg-white hover:bg-[#EEEEEE] text-[11.5px] font-semibold text-[#333333] disabled:opacity-50 cursor-pointer"
      >
        {refreshing ? "Retrying…" : "Retry now"}
      </button>
    </div>
  );
}
