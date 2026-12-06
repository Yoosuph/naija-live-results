import Link from "next/link";
import { ArrowLeft, ExternalLink, Scale, ShieldCheck, Database, MapPin } from "lucide-react";

export default function AboutPage() {
  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <div>
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-xs sm:text-sm font-semibold text-[#0E1F35]"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to National Dashboard
        </Link>
      </div>

      <section className="bg-[#0E1F35] text-white rounded-2xl p-6 shadow-md space-y-2">
        <p className="eyebrow text-[#E0221E]">METHODOLOGY · LEGAL · DATA LICENCES</p>
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
          About Naija Live Results
        </h1>
        <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
          An open, multi-tier Nigerian election results collation tracker designed for real-time
          transparency across polling units, wards, LGAs, states, and the Federal Capital Territory.
        </p>
      </section>

      <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6 space-y-3">
        <div className="flex items-center gap-2">
          <Scale className="w-5 h-5 text-[#E0221E]" aria-hidden="true" />
          <h2 className="text-lg font-bold text-[#0E1F35]">
            Legal Disclaimer: Only INEC Declares Results
          </h2>
        </div>
        <p className="text-sm text-slate-700 leading-relaxed">
          All numbers currently displayed across this platform are{" "}
          <strong>simulated demonstration data</strong>. In real Nigerian elections under the
          Electoral Act, only the{" "}
          <strong>Independent National Electoral Commission (INEC)</strong> is legally empowered to
          collate, return, and declare official election results.
        </p>
        <p className="text-sm text-slate-700 leading-relaxed">
          Official scanned Polling Unit result sheets (Form EC8A) are published by INEC on the{" "}
          <a
            href="https://www.inecelectionresults.ng"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-[#E0221E] underline underline-offset-2"
          >
            INEC Result Viewing Portal (IReV)
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          </a>
          .
        </p>
      </section>

      <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-[#0E1F35]" aria-hidden="true" />
          <h2 className="text-lg font-bold text-[#0E1F35]">
            Collation Hierarchy &amp; Merge Methodology
          </h2>
        </div>
        <ul className="list-disc pl-5 text-sm text-slate-700 space-y-2 leading-relaxed">
          <li>
            <strong>Collation Tiers:</strong> Polling Unit (Form EC8A) → Ward / Registration Area
            (Form EC8B) → Local Government Area (Form EC8C) → State (Form EC8D) → National
            (Form EC8E).
          </li>
          <li>
            <strong>Provenance &amp; Unofficial Labelling:</strong> Non-INEC feeds (media live
            blogs, observer partner JSON feeds, or structured LLM extraction) are labelled{" "}
            <strong>Unofficial</strong> with their source link visible until an editor verifies
            them against INEC IReV.
          </li>
          <li>
            <strong>Merge Rule &amp; Conflict Detection:</strong> Display priority follows{" "}
            <em>Verified INEC &gt; Verified Other &gt; Highest-confidence Unofficial</em>. When two
            active sources disagree beyond tolerance, the unit is flagged as a{" "}
            <strong>Conflict</strong> for side-by-side moderation in{" "}
            <Link href="/admin/review" className="text-[#E0221E] font-semibold underline">
              Admin Review
            </Link>
            .
          </li>
          <li>
            <strong>Presidential 25% Rule (Constitution s.134(2)):</strong> Tracks both national
            plurality and ≥25% of valid votes across at least 24 of 37 units (36 states + FCT,
            noting INEC/judicial interpretation regarding FCT).
          </li>
        </ul>
      </section>

      <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6 space-y-3">
        <div className="flex items-center gap-2">
          <MapPin className="w-5 h-5 text-[#0E1F35]" aria-hidden="true" />
          <h2 className="text-lg font-bold text-[#0E1F35]">
            Geographic Data &amp; Party Colour Notice
          </h2>
        </div>
        <p className="text-sm text-slate-700 leading-relaxed">
          State (ADM1, 37 units) and LGA (ADM2, 774 units) vector boundaries are sourced from{" "}
          <strong>geoBoundaries gbOpen NGA</strong> (derived from <strong>GRID3</strong>) and
          licensed under{" "}
          <a
            href="https://creativecommons.org/licenses/by/4.0/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#E0221E] font-semibold underline"
          >
            Creative Commons Attribution 4.0 (CC BY 4.0)
          </a>
          . Ward geometries are not included in this release; wards and polling units are displayed
          in expandable tabular views.
        </p>
        <div className="flex items-start gap-2 rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600">
          <Database className="w-4 h-4 text-[#0E1F35] shrink-0 mt-0.5" aria-hidden="true" />
          <p>
            Party colours and initials avatars are development placeholders chosen to remain
            colour-blind friendly and distinct from brand accents; official party palettes should be
            confirmed prior to production deployment.
          </p>
        </div>
      </section>
    </div>
  );
}
