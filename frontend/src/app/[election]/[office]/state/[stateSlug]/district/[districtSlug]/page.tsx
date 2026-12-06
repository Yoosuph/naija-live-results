import type { Metadata } from "next";
import { notFound } from "next/navigation";
import adminUnitsJson from "@/data/admin-units.json";
import { ConstituencyClient } from "@/components/ConstituencyClient";
import { loadConstituencyInitialData } from "@/lib/server-api";
import type { AdminUnitsMap } from "@/lib/types";

const ADMIN_UNITS = adminUnitsJson as AdminUnitsMap;

const DISTRICT_OFFICES = new Set([
  "senate",
  "house_of_reps",
  "state_assembly",
  "area_council",
]);

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{
    election: string;
    office: string;
    stateSlug: string;
    districtSlug: string;
  }>;
}): Promise<Metadata> {
  const { election, stateSlug, districtSlug } = await params;
  const stateName = ADMIN_UNITS[stateSlug]?.name ?? stateSlug;
  const distLabel = districtSlug.replaceAll("-", " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return {
    title: `${distLabel}, ${stateName} ${election} Results (Demo)`,
  };
}

export default async function ConstituencyResultsPage({
  params,
}: {
  params: Promise<{
    election: string;
    office: string;
    stateSlug: string;
    districtSlug: string;
  }>;
}) {
  const { election, office, stateSlug, districtSlug } = await params;
  if (!ADMIN_UNITS[stateSlug] || !DISTRICT_OFFICES.has(office)) {
    notFound();
  }

  const { initialResults, initialParties } = await loadConstituencyInitialData({
    election,
    office,
    stateSlug,
    districtSlug,
  });

  return (
    <ConstituencyClient
      electionSlug={election}
      office={office}
      stateSlug={stateSlug}
      districtSlug={districtSlug}
      initialResults={initialResults}
      initialParties={initialParties}
    />
  );
}
