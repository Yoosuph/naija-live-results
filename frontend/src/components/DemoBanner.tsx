import { AlertTriangle } from "lucide-react";

export function DemoBanner() {
  return (
    <div
      role="region"
      aria-label="Demonstration data notice"
      className="bg-[#E0221E] text-white text-xs sm:text-sm font-medium py-2 px-4 border-b border-red-700/60"
    >
      <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-center">
        <span className="inline-flex items-center gap-1.5 font-bold uppercase tracking-wider text-[11px] bg-white/15 px-2 py-0.5 rounded-full">
          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
          Demo Mode
        </span>
        <span className="font-semibold">Demo data – not real election results.</span>
        <span className="text-red-100 hidden sm:inline">
          All tallies are simulated. Only INEC legally declares Nigerian election results.
        </span>
      </div>
    </div>
  );
}
