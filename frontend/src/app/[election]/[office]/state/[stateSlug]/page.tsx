import type { Metadata } from "next";
import { notFound } from "next/navigation";
import adminUnitsJson from "@/data/admin-units.json";
import { StateClient } from "@/components/StateClient";
import { loadScopedInitialData } from "@/lib/server-api";
import type { AdminUnitsMap } from "@/lib/types";

const ADMIN_UNITS = adminUnitsJson as AdminUnitsMap;

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ election: string; office: string; stateSlug: string }>;
}): Promise<Metadata> {
  const { election, stateSlug } = await params;
  const stateName = ADMIN_UNITS[stateSlug]?.name ?? stateSlug;
  return {
    title: `${stateName} ${election} Election Results (Demo)`,
  };
}

export default async function StateResultsPage({
  params,
  searchParams,
}: {
  params: Promise<{ election: string; office: string; stateSlug: string }>;
  searchParams: Promise<{ race?: string }>;
}) {
  const { election, office, stateSlug } = await params;
  if (!ADMIN_UNITS[stateSlug]) {
    notFound();
  }
  const sp = await searchParams;
  const { raceParam, initialResults } = await loadScopedInitialData({
    election,
    office,
    level: "state",
    stateSlug,
    raceQuery: sp.race,
  });

  return (
    <StateClient
      electionSlug={election}
      office={office}
      stateSlug={stateSlug}
      raceParam={raceParam}
      initialResults={initialResults}
    />
  );
}
