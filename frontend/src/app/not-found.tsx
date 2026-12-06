import Link from "next/link";
import adminUnitsJson from "@/data/admin-units.json";
import type { AdminUnitsMap } from "@/lib/types";

const ADMIN_UNITS = adminUnitsJson as AdminUnitsMap;

const SAMPLE_STATES = Object.entries(ADMIN_UNITS)
  .map(([slug, entry]) => ({ slug, name: entry.name }))
  .sort((a, b) => a.name.localeCompare(b.name))
  .slice(0, 12);

export default function NotFoundPage() {
  return (
    <div className="max-w-[740px] mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="border-b border-[#EEEEEE] pb-2.5 text-[12px]">
        <Link href="/" className="text-[#4774CC] hover:underline">
          ← Back to National Results
        </Link>
      </div>

      <header className="space-y-2">
        <h1 className="text-[28px] sm:text-[38px] leading-[1.15] font-bold text-[#333333]">
          Page or electoral unit not found
        </h1>
        <p className="text-[14px] text-[#666666] leading-[1.5]">
          The requested election race, state, or Local Government Area could not be matched to a
          known administrative boundary.
        </p>
      </header>

      <div className="bg-[#F4F4F4] border border-[#CCCCCC] p-4 space-y-3">
        <p className="text-[12px] font-bold uppercase tracking-[0.04em] text-[#333333]">
          Browse verified state results
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1.5 text-[13px]">
          {SAMPLE_STATES.map((st) => (
            <Link
              key={st.slug}
              href={`/2027/presidential/state/${encodeURIComponent(st.slug)}`}
              className="text-[#4774CC] hover:underline"
            >
              {st.name}
            </Link>
          ))}
        </div>
        <div className="pt-2 border-t border-[#DDDDDD]">
          <Link
            href="/"
            className="inline-block px-3 py-1.5 border border-[#333333] bg-white hover:bg-[#EEEEEE] text-[12px] font-semibold text-[#333333]"
          >
            Go to National Dashboard ›
          </Link>
        </div>
      </div>
    </div>
  );
}
