import type { Metadata } from "next";
import Link from "next/link";
import adminUnitsJson from "@/data/admin-units.json";
import { brand } from "@/lib/brand";
import { formatNumber } from "@/lib/format";
import type { AdminUnitsMap } from "@/lib/types";
import coverageJson from "../../../../public/geo/pus/coverage.json";

export const metadata: Metadata = {
  title: "Methodology & Legal Notice",
};

interface CoverageCounts {
  total: number;
  verified: number;
  corrected: number;
  place: number;
  ward: number;
  lga: number;
}

interface CoverageFile {
  generated: string;
  national: CoverageCounts;
  states: Record<string, CoverageCounts>;
}

const ADMIN_UNITS = adminUnitsJson as AdminUnitsMap;
const COVERAGE = coverageJson as CoverageFile;

export default function AboutPage() {
  const stateRows = Object.entries(COVERAGE.states)
    .map(([slug, counts]) => ({
      slug,
      name: ADMIN_UNITS[slug]?.name ?? slug,
      ...counts,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const nat = COVERAGE.national;

  return (
    <div className="max-w-[820px] mx-auto px-4 sm:px-6 space-y-8">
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
            <strong>Provenance &amp; automatic publishing:</strong> Results from monitored sources
            (INEC IReV, media live blogs, observer partner JSON feeds, and structured LLM
            extraction) publish automatically after automatic anomaly checks, labelled{" "}
            <strong>Unofficial</strong> with their source link and fetch time until INEC declares.
            Bad data (unit hierarchy mismatches, overvoting, turnout above registered voters, or
            tally errors) is quarantined automatically.
          </li>
          <li>
            <strong>Merge rule &amp; conflict resolution:</strong> Conflicts between sources are
            resolved automatically by a fixed deterministic rule (official source beats
            non-official, then higher confidence, then most recent fetch time, then lowest
            datapoint ID) and logged in the audit trail. Authorised admins retain optional
            controls in{" "}
            <Link href="/admin/data-health" className="text-[#4774CC] hover:underline">
              Admin Data Health
            </Link>{" "}
            to apply a Verified badge, override a unit tally, retract a datapoint, or inspect
            quarantined items.
          </li>
          <li>
            <strong>Presidential 25% rule (Constitution s.134(2)):</strong> Tracks both national
            plurality and ≥25% of valid votes across at least 24 of 37 units (36 states + FCT,
            noting INEC/judicial interpretation regarding FCT).
          </li>
        </ul>
      </section>

      <section className="space-y-4" aria-label="Polling unit locations">
        <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1">
          Polling unit locations
        </h3>
        <p className="text-[14px] text-[#333333] leading-[1.55]">
          Every one of INEC&apos;s {formatNumber(nat.total)} polling units across all 36 states and
          FCT has a map coordinate tagged with one of five precision tiers so readers can tell
          checked locator coordinates apart from estimates:
        </p>
        <ul className="list-disc pl-5 text-[14px] text-[#333333] space-y-1.5 leading-[1.55]">
          <li>
            <strong>Verified ({formatNumber(nat.verified)}):</strong> INEC PU locator coordinate
            that falls inside the polling unit&apos;s own LGA boundary (or within ~1 km where
            boundary datasets differ).
          </li>
          <li>
            <strong>Corrected ({formatNumber(nat.corrected)}):</strong> INEC PU locator coordinate
            that falls inside its LGA after fixing an obvious error (such as swapped latitude and
            longitude, sign, or shifted decimal point).
          </li>
          <li>
            <strong>Place-name estimate ({formatNumber(nat.place)}):</strong> Estimated from a named
            place inside the unit&apos;s ward (school, health facility, or OpenStreetMap place)
            sharing a distinctive word with the polling unit name or location, or from a sibling
            unit at the same INEC location text.
          </li>
          <li>
            <strong>Ward-only estimate ({formatNumber(nat.ward)}):</strong> Estimated deterministic
            spread position inside the unit&apos;s matched GRID3 ward polygon when no closer
            coordinate or named place was matched.
          </li>
          <li>
            <strong>LGA-only estimate ({formatNumber(nat.lga)}):</strong> Estimated deterministic
            spread position inside the unassigned area of the LGA when the unit&apos;s ward polygon
            is unmatched.
          </li>
        </ul>

        <div className="table-scroll overflow-x-auto pt-1">
          <table
            data-testid="pu-coverage-table"
            className="w-full text-left border-collapse text-[12px] tabular-nums"
          >
            <thead>
              <tr className="border-b-2 border-[#EEEEEE] text-[10.5px] uppercase tracking-[0.05em] text-[#666666]">
                <th className="py-2 pr-3 font-normal">State</th>
                <th className="py-2 px-2 text-right font-normal">Units</th>
                <th className="py-2 px-2 text-right font-normal">Verified</th>
                <th className="py-2 px-2 text-right font-normal">Corrected</th>
                <th className="py-2 px-2 text-right font-normal">Place-name</th>
                <th className="py-2 px-2 text-right font-normal">Ward-only</th>
                <th className="py-2 pl-2 text-right font-normal">LGA-only</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEEEEE]">
              {stateRows.map((row) => (
                <tr key={row.slug} className="news-row hover:bg-[#FAFAFA]">
                  <td className="py-1.5 pr-3 font-semibold text-[#333333] whitespace-nowrap">
                    <Link
                      href={`/2027/presidential/state/${encodeURIComponent(row.slug)}`}
                      className="text-[#4774CC] hover:underline"
                    >
                      {row.name}
                    </Link>
                  </td>
                  <td className="py-1.5 px-2 text-right text-[#333333]">
                    {formatNumber(row.total)}
                  </td>
                  <td className="py-1.5 px-2 text-right text-[#333333]">
                    {formatNumber(row.verified)}
                  </td>
                  <td className="py-1.5 px-2 text-right text-[#666666]">
                    {formatNumber(row.corrected)}
                  </td>
                  <td className="py-1.5 px-2 text-right text-[#333333]">
                    {formatNumber(row.place)}
                  </td>
                  <td className="py-1.5 px-2 text-right text-[#666666]">
                    {formatNumber(row.ward)}
                  </td>
                  <td className="py-1.5 pl-2 text-right text-[#666666]">
                    {formatNumber(row.lga)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-[#333333] font-bold text-[#333333] bg-[#F4F4F4]">
                <td className="py-2 pr-3">National total (36 states + FCT)</td>
                <td className="py-2 px-2 text-right">{formatNumber(nat.total)}</td>
                <td className="py-2 px-2 text-right">{formatNumber(nat.verified)}</td>
                <td className="py-2 px-2 text-right">{formatNumber(nat.corrected)}</td>
                <td className="py-2 px-2 text-right">{formatNumber(nat.place)}</td>
                <td className="py-2 px-2 text-right">{formatNumber(nat.ward)}</td>
                <td className="py-2 pl-2 text-right">{formatNumber(nat.lga)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1">
          Geographic data, sources &amp; licences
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
            <strong>INEC PU locator</strong> via{" "}
            <a
              href="https://github.com/mykeels/inec-polling-units"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#4774CC] hover:underline"
            >
              mykeels/inec-polling-units
            </a>{" "}
            (MIT)
          </li>
          <li>
            <strong>INEC register</strong> via{" "}
            <a
              href="https://github.com/saidiadegoke/nigeria-inec-geo"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#4774CC] hover:underline"
            >
              nigeria-inec-geo
            </a>{" "}
            (public INEC administrative data; scripts MIT)
          </li>
          <li>
            <strong>GRID3 NGA Operational Wards v4.0</strong> (CIESIN, Columbia University, 2026) (
            <a
              href="https://creativecommons.org/licenses/by-sa/4.0/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#4774CC] hover:underline"
            >
              CC BY-SA 4.0
            </a>
            )
          </li>
          <li>
            <strong>Senatorial districts and federal constituencies</strong> for all 176,846
            polling units via{" "}
            <a
              href="https://github.com/Emeka-Onwuepe/Polling_Units_in_Nigeria"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#4774CC] hover:underline"
            >
              Emeka-Onwuepe/Polling_Units_in_Nigeria
            </a>{" "}
            (scraped from INEC IReV; no licence stated; used with Yusuf&apos;s approval, pending
            confirmation). State Assembly constituencies remain demo groupings.
          </li>
          <li>
            <strong>Nigeria education facilities</strong>, GRID3/NMIS via HDX (
            <a
              href="https://creativecommons.org/licenses/by/4.0/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#4774CC] hover:underline"
            >
              CC BY 4.0
            </a>
            )
          </li>
          <li>
            <strong>GRID3 NGA Health Facilities v3.0</strong> (
            <a
              href="https://creativecommons.org/licenses/by/4.0/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#4774CC] hover:underline"
            >
              CC BY 4.0
            </a>
            )
          </li>
          <li>
            <strong>OpenStreetMap contributors</strong> (
            <a
              href="https://opendatacommons.org/licenses/odbl/1-0/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#4774CC] hover:underline"
            >
              ODbL 1.0
            </a>
            , &ldquo;© OpenStreetMap contributors&rdquo;)
          </li>
          <li>
            <strong>IP geolocation by DB-IP</strong> (
            <a
              href="https://db-ip.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#4774CC] hover:underline"
            >
              https://db-ip.com
            </a>
            ),{" "}
            <a
              href="https://creativecommons.org/licenses/by/4.0/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#4774CC] hover:underline"
            >
              CC BY 4.0
            </a>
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
