import { brand } from "@/lib/brand";

export function DemoBanner() {
  return (
    <div
      role="region"
      aria-label="Demonstration data notice"
      className="bg-[#F4F4F4] border-b border-[#DDDDDD] text-[#333333] text-[13px] py-1.5 px-4"
    >
      <div className="max-w-[1100px] mx-auto flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-center">
        <strong className="font-bold uppercase tracking-[0.04em] text-[12px] text-[#333333]">
          DEMO
        </strong>
        <span>Demo data – not real election results.</span>
        <span className="text-[#666666] hidden sm:inline">
          All tallies on {brand.shortName} are simulated. Only INEC legally declares Nigerian
          election results.
        </span>
      </div>
    </div>
  );
}
