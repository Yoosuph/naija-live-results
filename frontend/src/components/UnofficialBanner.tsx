export function UnofficialBanner({ rehearsal = false }: { rehearsal?: boolean }) {
  return (
    <div
      role="region"
      aria-label={rehearsal ? "Rehearsal notice" : "Unofficial results notice"}
      className="bg-[#F4F4F4] border-b border-[#DDDDDD] text-[#333333] text-[13px] py-1.5 px-4"
    >
      <div className="max-w-[1100px] mx-auto flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-center">
        <strong className="font-bold uppercase tracking-[0.04em] text-[12px] text-[#333333]">
          {rehearsal ? "REHEARSAL — simulated data" : "PDP agent reports — unofficial"}
        </strong>
        <span className="text-[#666666] hidden sm:inline">
          {rehearsal
            ? "Training data only. It will be wiped before election day."
            : "Figures come from PDP party agents. Only INEC declares official results."}
        </span>
      </div>
    </div>
  );
}
