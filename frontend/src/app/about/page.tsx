import type { Metadata } from "next";
import Link from "next/link";
import { brand } from "@/lib/brand";

export const metadata: Metadata = {
  title: "Methodology & Legal Notice",
};

export default function AboutPage() {
  return (
    <div className="max-w-[740px] mx-auto px-4 sm:px-6 space-y-8">
      <div className="border-b border-[#EEEEEE] pb-2.5 text-[12px]">
        <Link href="/" className="text-[#4774CC] hover:underline">
          ← Back to National Results
        </Link>
      </div>

      <header className="text-center space-y-3">
        <h1 className="text-[28px] sm:text-[42px] leading-[1.1] font-bold text-[#333333] tracking-[0.01em]">
          Methodology &amp; legal notice
        </h1>
        <p className="text-[14px] text-[#666666] max-w-xl mx-auto leading-[1.5]">
          {brand.productName} ({brand.tagline}) is an open, multi-tier Nigerian election results
          collation tracker designed for transparency across polling units, wards, LGAs, states,
          and the Federal Capital Territory.
        </p>
      </header>

      <section className="space-y-3">
        <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1">
          Legal disclaimer: Only INEC declares results
        </h3>
        <p className="text-[14px] text-[#333333] leading-[1.55]">
          All numbers currently displayed across {brand.productName} are{" "}
          <strong>simulated demonstration data</strong>. In real Nigerian elections under the
          Electoral Act, only the{" "}
          <strong>Independent National Electoral Commission (INEC)</strong> is legally empowered to
          collate, return, and declare official election results.
        </p>
        <p className="text-[14px] text-[#333333] leading-[1.55]">
          Official scanned Polling Unit result sheets (Form EC8A) are published by INEC on the{" "}
          <a
            href="https://www.inecelectionresults.ng"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#4774CC] hover:underline"
          >
            INEC Result Viewing Portal (IReV)
          </a>
          .
        </p>
      </section>

      <section className="space-y-3">
        <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1">
          Collation hierarchy &amp; merge methodology
        </h3>
        <ul className="list-disc pl-5 text-[14px] text-[#333333] space-y-2 leading-[1.55]">
          <li>
            <strong>Collation tiers:</strong> Polling Unit (Form EC8A) → Ward / Registration Area
            (Form EC8B) → Local Government Area (Form EC8C) → State (Form EC8D) → National (Form
            EC8E).
          </li>
          <li>
            <strong>Provenance &amp; unofficial labelling:</strong> Non-INEC feeds (media live
            blogs, observer partner JSON feeds, or structured LLM extraction) are labelled{" "}
            <strong>Unofficial</strong> with their source link visible until an editor verifies
            them against INEC IReV.
          </li>
          <li>
            <strong>Merge rule &amp; conflict detection:</strong> Display priority follows{" "}
            <em>Verified INEC &gt; Verified Other &gt; Highest-confidence Unofficial</em>. When two
            active sources disagree beyond tolerance, the unit is flagged as a{" "}
            <strong>Conflict</strong> for side-by-side moderation in{" "}
            <Link href="/admin/review" className="text-[#4774CC] hover:underline">
              Admin Review
            </Link>
            .
          </li>
          <li>
            <strong>Presidential 25% rule (Constitution s.134(2)):</strong> Tracks both national
            plurality and ≥25% of valid votes across at least 24 of 37 units (36 states + FCT,
            noting INEC/judicial interpretation regarding FCT).
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1">
          Geographic data, contact &amp; party colour notice
        </h3>
        <p className="text-[14px] text-[#333333] leading-[1.55]">
          State (ADM1, 37 units) and LGA (ADM2, 774 units) vector boundaries are sourced from{" "}
          <strong>geoBoundaries gbOpen NGA</strong> (derived from <strong>GRID3</strong>) and
          licensed under{" "}
          <a
            href="https://creativecommons.org/licenses/by/4.0/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#4774CC] hover:underline"
          >
            Creative Commons Attribution 4.0 (CC BY 4.0)
          </a>
          .
        </p>
        <ul className="list-disc pl-5 text-[14px] text-[#333333] space-y-1.5 leading-[1.55]">
          <li>
            Ward boundaries: GRID3 NGA Operational Wards v4.0, CIESIN Columbia University,{" "}
            <a
              href="https://creativecommons.org/licenses/by-sa/4.0/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#4774CC] hover:underline"
            >
              CC BY-SA 4.0
            </a>
          </li>
          <li>
            Polling units: INEC register; locations from INEC PU locator, approximate
          </li>
        </ul>
        <p className="text-[14px] text-[#333333] leading-[1.55]">
          Editorial enquiries ({brand.domain}):{" "}
          <a href={`mailto:${brand.contactEmail}`} className="text-[#4774CC] hover:underline">
            {brand.contactEmail}
          </a>{" "}
          · © {brand.copyrightOwner} ·{" "}
          <a
            href={brand.credits.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#4774CC] hover:underline"
          >
            {brand.credits.text}
          </a>
          .
        </p>
        <p className="bg-[#F4F4F4] border-l-2 border-[#999999] px-4 py-3 text-[12.6px] text-[#666666] leading-[1.5]">
          Party colours are development placeholders chosen to remain muted, newsroom-legible, and
          distinct from brand accents; official party palettes should be confirmed prior to
          production deployment.
        </p>
      </section>
    </div>
  );
}
