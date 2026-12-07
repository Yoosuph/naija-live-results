import Link from "next/link";
import adminUnitsJson from "@/data/admin-units.json";
import { brand } from "@/lib/brand";
import type { AdminUnitsMap } from "@/lib/types";

const ADMIN_UNITS = adminUnitsJson as AdminUnitsMap;

const SORTED_STATES = Object.entries(ADMIN_UNITS)
  .map(([slug, entry]) => ({ slug, name: entry.name }))
  .sort((a, b) => a.name.localeCompare(b.name));

export function SiteFooter() {
  // Split 37 states into 5 balanced columns (col 1 also has office links at the top)
  const col1 = SORTED_STATES.slice(0, 5);
  const col2 = SORTED_STATES.slice(5, 13);
  const col3 = SORTED_STATES.slice(13, 21);
  const col4 = SORTED_STATES.slice(21, 29);
  const col5 = SORTED_STATES.slice(29, 37);

  return (
    <footer className="mt-12">
      {/* Dark grey mega footer */}
      <div className="bg-[#454545] text-white py-10 px-4 sm:px-6">
        <div className="max-w-[1100px] mx-auto">
          <h3 className="text-[15px] font-bold uppercase tracking-[0.02em] text-white mb-5">
            2027 General Election Results
          </h3>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-x-6 gap-y-4 text-[13px] leading-[1.7]">
            <div>
              <ul className="space-y-0.5">
                <li>
                  <Link href="/2027/presidential" className="text-white hover:underline">
                    President
                  </Link>
                </li>
                <li>
                  <Link href="/2027/governorship" className="text-white hover:underline">
                    Governor
                  </Link>
                </li>
                <li>
                  <Link href="/2027/senate" className="text-white hover:underline">
                    Senate
                  </Link>
                </li>
                <li>
                  <Link href="/2027/house_of_reps" className="text-white hover:underline">
                    House of Reps
                  </Link>
                </li>
                <li>
                  <Link href="/2027/state_assembly" className="text-white hover:underline">
                    State Assembly
                  </Link>
                </li>
                <li>
                  <Link href="/elections" className="text-white hover:underline">
                    All Elections (2015–2027)
                  </Link>
                </li>
              </ul>
              <hr className="border-white/30 my-2.5 w-24" />
              <ul className="space-y-0.5">
                {col1.map((st) => (
                  <li key={st.slug}>
                    <Link
                      href={`/2027/presidential/state/${encodeURIComponent(st.slug)}`}
                      className="text-white hover:underline"
                    >
                      {st.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            {[col2, col3, col4, col5].map((col, idx) => (
              <ul key={idx} className="space-y-0.5">
                {col.map((st) => (
                  <li key={st.slug}>
                    <Link
                      href={`/2027/presidential/state/${encodeURIComponent(st.slug)}`}
                      className="text-white hover:underline"
                    >
                      {st.name}
                    </Link>
                  </li>
                ))}
              </ul>
            ))}
          </div>

          <hr className="border-white/25 my-8" />

          <h3 className="text-[15px] font-bold uppercase tracking-[0.02em] text-white mb-3">
            Resources
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-1.5 text-[13px]">
            <div>
              <Link href="/" className="text-white hover:underline block py-0.5">
                National Live Results
              </Link>
              <Link href="/admin" className="text-white hover:underline block py-0.5">
                Admin Analytics &amp; Data Health
              </Link>
            </div>
            <div>
              <Link href="/about" className="text-white hover:underline block py-0.5">
                Methodology, Sources &amp; Legal
              </Link>
              <a
                href="https://www.inecelectionresults.ng"
                target="_blank"
                rel="noopener noreferrer"
                className="text-white hover:underline block py-0.5"
              >
                INEC Result Viewing Portal (IReV)
              </a>
            </div>
            <div>
              <a
                href="https://creativecommons.org/licenses/by/4.0/"
                target="_blank"
                rel="noopener noreferrer"
                className="text-white hover:underline block py-0.5"
              >
                geoBoundaries / GRID3 (CC BY 4.0)
              </a>
            </div>
          </div>
        </div>
      </div>

      {/* Darker #222222 credits strip */}
      <div className="bg-[#222222] text-[#CCCCCC] py-9 px-4 sm:px-6">
        <div className="max-w-[1100px] mx-auto">
          <h4 className="text-[12px] font-bold uppercase tracking-[0.05em] text-white mb-2">
            Credits
          </h4>
          <p className="text-[12.6px] leading-[1.6] text-[#CCCCCC] max-w-4xl">
            All figures displayed on this platform are simulated demonstration data. In real Nigerian
            elections, only the{" "}
            <strong className="text-white font-semibold">
              Independent National Electoral Commission (INEC)
            </strong>{" "}
            is legally empowered to collate and declare official results (Form EC8 series /{" "}
            <a
              href="https://www.inecelectionresults.ng"
              target="_blank"
              rel="noopener noreferrer"
              className="text-white underline"
            >
              INEC IReV
            </a>
            ). Results from monitored sources publish automatically after automatic checks,
            labelled Unofficial with their source until INEC declares; bad data is quarantined
            automatically and conflicts are resolved by a fixed rule. Administrative boundaries from
            geoBoundaries gbOpen NGA ADM1/ADM2 (from GRID3), licensed under{" "}
            <a
              href="https://creativecommons.org/licenses/by/4.0/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-white underline"
            >
              CC BY 4.0
            </a>
            . Ward boundaries: GRID3 NGA Operational Wards v4.0, CIESIN Columbia University,{" "}
            <a
              href="https://creativecommons.org/licenses/by-sa/4.0/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-white underline"
            >
              CC BY-SA 4.0
            </a>
            . Polling units: INEC register; locations from INEC PU locator, approximate.
          </p>

          <hr className="border-white/30 my-5" />

          <div className="flex flex-wrap items-center justify-between gap-4 text-[12px]">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[#CCCCCC]">
              <Link href="/about" className="text-white hover:underline">
                Methodology &amp; Licences
              </Link>
              <Link href="/admin" className="text-white hover:underline">
                Admin
              </Link>
              <span className="text-[#999999]">
                {brand.productName} · © {brand.copyrightOwner} · Times shown in West Africa Time
                (WAT / Africa/Lagos)
              </span>
            </div>

            <a
              href={brand.credits.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 text-white hover:underline font-medium"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={brand.resolvedAssets.creditsLogo}
                alt={`${brand.copyrightOwner} logo`}
                width={16}
                height={16}
                className="w-4 h-4 object-contain grayscale"
              />
              <span>{brand.credits.text}</span>
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}
