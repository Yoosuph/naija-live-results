import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ChamberDashboardClient } from "@/components/ChamberDashboardClient";
import { DashboardClient } from "@/components/DashboardClient";
import { loadChamberInitialData, loadDashboardInitialData } from "@/lib/server-api";

export const dynamic = "force-dynamic";

const OFFICE_LABELS: Record<string, string> = {
  presidential: "Presidential",
  governorship: "Governor",
  senate: "Senate",
  house_of_reps: "House of Reps",
  state_assembly: "State Assembly",
  area_council: "FCT Area Councils",
};

const CHAMBER_OFFICES = new Set([
  "governorship",
  "senate",
  "house_of_reps",
  "state_assembly",
  "area_council",
]);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ election: string; office: string }>;
}): Promise<Metadata> {
  const { election, office } = await params;
  const officeLabel = OFFICE_LABELS[office] ?? office;
  return {
    title: `${election} ${officeLabel} Election Results (Demo)`,
  };
}

export default async function RaceDashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ election: string; office: string }>;
  searchParams: Promise<{ race?: string }>;
}) {
  const { election, office } = await params;
  if (!(office in OFFICE_LABELS)) {
    notFound();
  }
  const sp = await searchParams;

  if (CHAMBER_OFFICES.has(office) && !sp.race) {
    const { initialChamber, initialElections, initialParties } = await loadChamberInitialData({
      election,
      office,
    });
    return (
      <ChamberDashboardClient
        electionSlug={election}
        office={office}
        initialChamber={initialChamber}
        initialElections={initialElections}
        initialParties={initialParties}
      />
    );
  }

  const { raceParam, initialResults, initialElections } = await loadDashboardInitialData({
    election,
    office,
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
