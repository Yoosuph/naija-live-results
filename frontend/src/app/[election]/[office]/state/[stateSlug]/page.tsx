import type { Metadata } from "next";
import { notFound } from "next/navigation";
import adminUnitsJson from "@/data/admin-units.json";
import { StateChamberClient } from "@/components/StateChamberClient";
import { StateClient } from "@/components/StateClient";
import {
  loadChamberInitialData,
  loadScopedInitialData,
  loadStateHistoryInitialData,
} from "@/lib/server-api";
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

  if (DISTRICT_OFFICES.has(office) && !sp.race) {
    const [{ initialChamber, initialParties }, initialHistory] = await Promise.all([
      loadChamberInitialData({ election, office, stateSlug }),
      loadStateHistoryInitialData(stateSlug),
    ]);
    return (
      <StateChamberClient
        electionSlug={election}
        office={office}
        stateSlug={stateSlug}
        initialChamber={initialChamber}
        initialParties={initialParties}
        initialHistory={initialHistory}
      />
    );
  }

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
