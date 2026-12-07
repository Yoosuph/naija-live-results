import { callStatusLabel } from "@/lib/format";
import type { CallStatus, DataStatus } from "@/lib/types";

export function PartySwatch({
  color,
  size = "sm",
}: {
  color: string;
  size?: "xs" | "sm";
}) {
  const dim = size === "xs" ? "w-2.5 h-2.5" : "w-3 h-3";
  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 ${dim}`}
      style={{ backgroundColor: color }}
    />
  );
}

export function CallStatusText({ status }: { status: CallStatus | string }) {
  if (status === "declared") {
    return (
      <span className="text-[11px] font-bold uppercase tracking-[0.04em] text-[#333333]">
        ✓ Declared by INEC
      </span>
    );
  }
  if (status === "called") {
    return (
      <span className="text-[12px] font-bold text-[#333333]">
        ✓ Projected winner
      </span>
    );
  }
  if (status === "leading") {
    return <span className="text-[12px] text-[#666666]">Leading</span>;
  }
  if (status === "too_early_to_call") {
    return <span className="text-[12px] italic text-[#787878]">Too early to call</span>;
  }
  return <span className="text-[12px] text-[#999999]">{callStatusLabel(status)}</span>;
}

export function DataStatusText({
  status,
  sourceName,
}: {
  status: DataStatus | string;
  sourceName?: string | null;
}) {
  if (status === "verified") {
    return (
      <span className="text-[12px] text-[#333333]">
        <span className="font-bold">✓</span> Verified{sourceName ? ` · ${sourceName}` : ""}
      </span>
    );
  }
  if (status === "conflict") {
    return (
      <span className="text-[11px] font-bold uppercase tracking-[0.04em] text-[#B5443B]">
        Conflict
      </span>
    );
  }
  if (status === "unofficial") {
    return (
      <span className="text-[11px] uppercase tracking-[0.04em] text-[#8A5A00] border-b border-dotted border-[#D9C08A]">
        Unofficial{sourceName ? ` · ${sourceName}` : ""}
      </span>
    );
  }
  if (status === "quarantined") {
    return (
      <span className="text-[11px] font-bold uppercase tracking-[0.04em] text-[#8A5A00]">
        Quarantined
      </span>
    );
  }
  if (status === "rejected") {
    return (
      <span className="text-[11px] uppercase tracking-[0.04em] text-[#787878]">
        Rejected
      </span>
    );
  }
  if (status === "superseded") {
    return (
      <span className="text-[11px] uppercase tracking-[0.04em] text-[#787878]">
        Superseded
      </span>
    );
  }
  if (status === "retracted") {
    return (
      <span className="text-[11px] uppercase tracking-[0.04em] text-[#B5443B]">
        Retracted
      </span>
    );
  }
  return <span className="text-[12px] text-[#999999]">No results</span>;
}
