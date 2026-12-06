import { DashboardClient } from "@/components/DashboardClient";
import { loadDashboardInitialData } from "@/lib/server-api";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ race?: string }>;
}) {
  const sp = await searchParams;
  const { raceParam, initialResults, initialElections } = await loadDashboardInitialData({
    raceQuery: sp.race,
  });

  return (
    <DashboardClient
      raceParam={raceParam}
      initialResults={initialResults}
      initialElections={initialElections}
    />
  );
}
