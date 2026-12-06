import type { Metadata } from "next";
import { DashboardClient } from "@/components/DashboardClient";
import { formatPageTitle } from "@/lib/brand";
import { loadDashboardInitialData } from "@/lib/server-api";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: {
    absolute: formatPageTitle("2027 Presidential Election Results (Demo)"),
  },
};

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
