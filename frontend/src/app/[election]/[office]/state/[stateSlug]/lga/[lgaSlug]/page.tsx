import { LgaClient } from "@/components/LgaClient";
import { loadScopedInitialData } from "@/lib/server-api";

export const dynamic = "force-dynamic";

export default async function LgaResultsPage({
  params,
  searchParams,
}: {
  params: Promise<{ election: string; office: string; stateSlug: string; lgaSlug: string }>;
  searchParams: Promise<{ race?: string }>;
}) {
  const { election, office, stateSlug, lgaSlug } = await params;
  const sp = await searchParams;
  const { raceParam, initialResults } = await loadScopedInitialData({
    election,
    office,
    level: "lga",
    stateSlug,
    lgaSlug,
    raceQuery: sp.race,
  });

  return (
    <LgaClient
      electionSlug={election}
      office={office}
      stateSlug={stateSlug}
      lgaSlug={lgaSlug}
      raceParam={raceParam}
      initialResults={initialResults}
    />
  );
}
