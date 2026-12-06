import { CheckCircle2, AlertCircle, ShieldAlert, Clock, HelpCircle } from "lucide-react";
import { getContrastTextColor } from "@/lib/colors";
import { callStatusLabel, getInitials } from "@/lib/format";
import type { CallStatus, DataStatus } from "@/lib/types";

export function EyebrowLabel({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <p className={`eyebrow text-[#E0221E] ${className}`}>{children}</p>;
}

export function PartyChip({
  party,
  color,
  size = "sm",
}: {
  party: string;
  color: string;
  size?: "xs" | "sm";
}) {
  const textColor = getContrastTextColor(color);
  return (
    <span
      className={`inline-flex items-center font-bold uppercase tracking-wider rounded-md shrink-0 ${
        size === "xs" ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"
      }`}
      style={{ backgroundColor: color, color: textColor }}
    >
      {party}
    </span>
  );
}

export function CandidateAvatar({
  initials,
  name,
  color,
  size = "md",
}: {
  initials?: string;
  name: string;
  color: string;
  size?: "sm" | "md" | "lg";
}) {
  const display = initials && initials.trim() ? initials : getInitials(name);
  const textColor = getContrastTextColor(color);
  const sizeClass =
    size === "sm"
      ? "w-8 h-8 text-xs"
      : size === "lg"
        ? "w-12 h-12 text-base"
        : "w-10 h-10 text-sm";

  return (
    <div
      aria-hidden="true"
      className={`${sizeClass} rounded-full flex items-center justify-center font-bold tracking-tight shrink-0 shadow-xs border-2 border-white`}
      style={{ backgroundColor: color, color: textColor }}
    >
      {display}
    </div>
  );
}

export function CallStatusBadge({ status }: { status: CallStatus | string }) {
  if (status === "declared") {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-300">
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
        Declared by INEC
      </span>
    );
  }
  if (status === "called") {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#0E1F35] text-white">
        <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981]" aria-hidden="true" />
        Projected winner
      </span>
    );
  }
  if (status === "leading") {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-sky-100 text-sky-900 border border-sky-200">
        Leading
      </span>
    );
  }
  if (status === "too_early_to_call") {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-900 border border-amber-300">
        <Clock className="w-3 h-3" aria-hidden="true" />
        Too early to call
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
      <HelpCircle className="w-3 h-3" aria-hidden="true" />
      {callStatusLabel(status)}
    </span>
  );
}

export function DataStatusBadge({
  status,
  sourceName,
}: {
  status: DataStatus | string;
  sourceName?: string | null;
}) {
  if (status === "verified") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
        <CheckCircle2 className="w-3 h-3 text-emerald-600" aria-hidden="true" />
        Verified{sourceName ? ` · ${sourceName}` : ""}
      </span>
    );
  }
  if (status === "conflict") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-50 text-red-800 border border-red-200">
        <ShieldAlert className="w-3 h-3 text-[#E0221E]" aria-hidden="true" />
        Conflict
      </span>
    );
  }
  if (status === "unofficial") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-900 border border-amber-200">
        <AlertCircle className="w-3 h-3 text-amber-600" aria-hidden="true" />
        Unofficial{sourceName ? ` · ${sourceName}` : ""}
      </span>
    );
  }
  if (status === "rejected") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-200 text-slate-700">
        Rejected
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-500">
      No results
    </span>
  );
}
