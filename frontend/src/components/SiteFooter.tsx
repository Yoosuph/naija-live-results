import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="bg-[#0C1B2E] text-slate-300 border-t border-[#162A45] mt-12">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <p className="eyebrow text-slate-400">00 · LEGAL &amp; ATTRIBUTION</p>
            <p className="text-xs leading-relaxed text-slate-300">
              All figures displayed on this site are simulated demonstration data. In real Nigerian
              elections, only the{" "}
              <strong className="text-white">
                Independent National Electoral Commission (INEC)
              </strong>{" "}
              is legally empowered to collate and declare official results (Form EC8 series /{" "}
              <a
                href="https://www.inecelectionresults.ng"
                target="_blank"
                rel="noopener noreferrer"
                className="underline decoration-slate-500 hover:text-white"
              >
                INEC IReV
              </a>
              ). Unofficial reports carry explicit source attribution until verified.
            </p>
            <p className="text-[11px] text-slate-400">
              Administrative boundaries: geoBoundaries gbOpen NGA ADM1/ADM2 (from GRID3), licensed
              under{" "}
              <a
                href="https://creativecommons.org/licenses/by/4.0/"
                target="_blank"
                rel="noopener noreferrer"
                className="underline decoration-slate-600 hover:text-slate-200"
              >
                CC BY 4.0
              </a>
              .{" "}
              <Link href="/about" className="underline decoration-slate-600 hover:text-slate-200">
                Methodology &amp; licences
              </Link>
              .
            </p>
          </div>

          <div className="flex flex-col sm:items-end gap-2 shrink-0">
            <a
              href="https://innovatech-ng.com"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2.5 px-4 py-2.5 rounded-2xl bg-[#162A45] hover:bg-[#1e3759] border border-white/10 text-white text-xs sm:text-sm font-semibold transition-colors"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/brand/logo.webp"
                alt="InnovaTech logo"
                width={22}
                height={22}
                className="w-5 h-5 rounded-sm object-contain"
              />
              <span>Crafted and Designed by InnovaTech</span>
            </a>
            <span className="text-[11px] text-slate-400">
              Times shown in West Africa Time (WAT / Africa/Lagos)
            </span>
          </div>
        </div>
      </div>
    </footer>
  );
}
