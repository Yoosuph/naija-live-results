import type { Metadata } from "next";
import { notFound } from "next/navigation";
import adminUnitsJson from "@/data/admin-units.json";
import { LgaClient } from "@/components/LgaClient";
import { loadScopedInitialData } from "@/lib/server-api";
import type { AdminUnitsMap } from "@/lib/types";

const ADMIN_UNITS = adminUnitsJson as AdminUnitsMap;

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ election: string; office: string; stateSlug: string; lgaSlug: string }>;
}): Promise<Metadata> {
  const { stateSlug, lgaSlug } = await params;
  const stateEntry = ADMIN_UNITS[stateSlug];
  const stateName = stateEntry?.name ?? stateSlug;
  const lgaName = stateEntry?.lgas.find((l) => l.slug === lgaSlug)?.name ?? lgaSlug;
  return {
    title: `${lgaName}, ${stateName} Results (Demo)`,
  };
}

export default async function LgaResultsPage({
  params,
  searchParams,
}: {
  params: Promise<{ election: string; office: string; stateSlug: string; lgaSlug: string }>;
  searchParams: Promise<{ race?: string }>;
}) {
  const { election, office, stateSlug, lgaSlug } = await params;
  const stateEntry = ADMIN_UNITS[stateSlug];
  if (!stateEntry || !stateEntry.lgas.some((l) => l.slug === lgaSlug)) {
    notFound();
  }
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
