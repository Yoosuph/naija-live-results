import type { Metadata } from "next";
import { notFound } from "next/navigation";
import adminUnitsJson from "@/data/admin-units.json";
import { WardClient } from "@/components/WardClient";
import { loadScopedInitialData } from "@/lib/server-api";
import type { AdminUnitsMap } from "@/lib/types";

const ADMIN_UNITS = adminUnitsJson as AdminUnitsMap;

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{
    election: string;
    office: string;
    stateSlug: string;
    lgaSlug: string;
    wardSlug: string;
  }>;
}): Promise<Metadata> {
  const { stateSlug, lgaSlug, wardSlug } = await params;
  const stateEntry = ADMIN_UNITS[stateSlug];
  const stateName = stateEntry?.name ?? stateSlug;
  const lgaName = stateEntry?.lgas.find((l) => l.slug === lgaSlug)?.name ?? lgaSlug;
  return {
    title: `${wardSlug}, ${lgaName}, ${stateName} Results (Demo)`,
  };
}

export default async function WardResultsPage({
  params,
  searchParams,
}: {
  params: Promise<{
    election: string;
    office: string;
    stateSlug: string;
    lgaSlug: string;
    wardSlug: string;
  }>;
  searchParams: Promise<{ race?: string; pu?: string }>;
}) {
  const { election, office, stateSlug, lgaSlug, wardSlug } = await params;
  const stateEntry = ADMIN_UNITS[stateSlug];
  if (!stateEntry || !stateEntry.lgas.some((l) => l.slug === lgaSlug)) {
    notFound();
  }

  const sp = await searchParams;
  const { raceParam, initialResults } = await loadScopedInitialData({
    election,
    office,
    level: "ward",
    stateSlug,
    lgaSlug,
    wardSlug,
    raceQuery: sp.race,
  });

  if (initialResults && !initialResults.ward) {
    notFound();
  }

  return (
    <WardClient
      electionSlug={election}
      office={office}
      stateSlug={stateSlug}
      lgaSlug={lgaSlug}
      wardSlug={wardSlug}
      raceParam={raceParam}
      initialPuCode={sp.pu ?? null}
      initialResults={initialResults}
    />
  );
}
