import { StateClient } from "@/components/StateClient";
import { loadScopedInitialData } from "@/lib/server-api";

export const dynamic = "force-dynamic";

export default async function StateResultsPage({
  params,
  searchParams,
}: {
  params: Promise<{ election: string; office: string; stateSlug: string }>;
  searchParams: Promise<{ race?: string }>;
}) {
  const { election, office, stateSlug } = await params;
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
