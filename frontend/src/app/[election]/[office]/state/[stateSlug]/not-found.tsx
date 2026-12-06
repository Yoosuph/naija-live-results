import Link from "next/link";
import adminUnitsJson from "@/data/admin-units.json";
import type { AdminUnitsMap } from "@/lib/types";

const ADMIN_UNITS = adminUnitsJson as AdminUnitsMap;

const ALL_STATES = Object.entries(ADMIN_UNITS)
  .map(([slug, entry]) => ({ slug, name: entry.name }))
  .sort((a, b) => a.name.localeCompare(b.name));

export default function StateNotFoundPage() {
  return (
    <div className="max-w-[820px] mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="border-b border-[#EEEEEE] pb-2.5 text-[12px]">
        <Link href="/" className="text-[#4774CC] hover:underline">
          ← Back to Nigeria Results
        </Link>
      </div>

      <header className="space-y-2">
        <h1 className="text-[28px] sm:text-[36px] leading-[1.15] font-bold text-[#333333]">
          State not found
        </h1>
        <p className="text-[14px] text-[#666666]">
          That state slug does not match any of Nigeria&apos;s 36 states or the Federal Capital
          Territory (FCT). Choose a state below:
        </p>
      </header>

      <div className="bg-[#F4F4F4] border border-[#CCCCCC] p-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1.5 text-[13px]">
          {ALL_STATES.map((st) => (
            <Link
              key={st.slug}
              href={`/2027/presidential/state/${encodeURIComponent(st.slug)}`}
              className="text-[#4774CC] hover:underline"
            >
              {st.name}
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
