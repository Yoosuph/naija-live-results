import Link from "next/link";
import adminUnitsJson from "@/data/admin-units.json";
import type { AdminUnitsMap } from "@/lib/types";

const ADMIN_UNITS = adminUnitsJson as AdminUnitsMap;

const SORTED_STATES = Object.entries(ADMIN_UNITS)
  .map(([slug, entry]) => ({ slug, name: entry.name }))
  .sort((a, b) => a.name.localeCompare(b.name));

export function SeeMoreIndexBox() {
  const col1 = SORTED_STATES.slice(0, 13);
  const col2 = SORTED_STATES.slice(13, 25);
  const col3 = SORTED_STATES.slice(25, 37);

  return (
    <section
      aria-label="More election results index"
      className="bg-[#F4F4F4] py-8 px-6 sm:px-10 mt-10"
    >
      <div className="max-w-[900px] mx-auto">
        <h3 className="text-[15.5px] font-bold text-[#333333] text-center mb-5">
          See more election results
        </h3>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center text-[12px] font-bold uppercase tracking-[0.05em] text-[#333333] mb-6">
          <Link href="/2027/presidential" className="hover:text-[#4774CC] hover:underline">
            President
          </Link>
          <Link href="/2027/governorship" className="hover:text-[#4774CC] hover:underline">
            Governor
          </Link>
          <Link href="/2027/senate" className="hover:text-[#4774CC] hover:underline">
            Senate
          </Link>
          <Link href="/2027/house_of_reps" className="hover:text-[#4774CC] hover:underline">
            House of Reps
          </Link>
          <Link href="/2027/state_assembly" className="hover:text-[#4774CC] hover:underline col-span-2 sm:col-span-1">
            State Assembly
          </Link>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-1 text-center text-[13px] leading-[1.9]">
          {[col1, col2, col3].map((col, idx) => (
            <ul key={idx} className={idx === 2 ? "col-span-2 sm:col-span-1" : ""}>
              {col.map((st) => (
                <li key={st.slug}>
                  <Link
                    href={`/2027/presidential/state/${encodeURIComponent(st.slug)}`}
                    className="text-[#333333] hover:text-[#4774CC] hover:underline"
                  >
                    {st.name}
                  </Link>
                </li>
              ))}
            </ul>
          ))}
        </div>

        <hr className="border-[#DDDDDD] my-6" />

        <h4 className="text-[14px] font-bold text-[#333333] text-center mb-3">
          2027 Election Resources
        </h4>
        <ul className="text-center text-[13px] leading-[1.9] text-[#333333]">
          <li>
            <Link href="/about" className="hover:text-[#4774CC] hover:underline">
              Methodology &amp; INEC disclaimer
            </Link>
          </li>
          <li>
            <Link href="/admin/review" className="hover:text-[#4774CC] hover:underline">
              Admin verification &amp; conflict review
            </Link>
          </li>
          <li>
            <a
              href="https://www.inecelectionresults.ng"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-[#4774CC] hover:underline"
            >
              INEC Result Viewing Portal (IReV)
            </a>
          </li>
        </ul>
      </div>
    </section>
  );
}
