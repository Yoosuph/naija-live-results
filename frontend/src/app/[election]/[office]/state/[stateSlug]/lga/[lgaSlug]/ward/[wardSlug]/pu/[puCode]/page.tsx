import type { Metadata } from "next";
import { notFound } from "next/navigation";
import adminUnitsJson from "@/data/admin-units.json";
import { PuClient } from "@/components/PuClient";
import { puSlugToCode } from "@/lib/pu-directory";
import { loadSinglePuInitialData } from "@/lib/server-api";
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
    puCode: string;
  }>;
}): Promise<Metadata> {
  const { stateSlug, lgaSlug, puCode } = await params;
  const stateEntry = ADMIN_UNITS[stateSlug];
  const stateName = stateEntry?.name ?? stateSlug;
  const lgaName = stateEntry?.lgas.find((l) => l.slug === lgaSlug)?.name ?? lgaSlug;
  const resolvedCode = puSlugToCode(puCode);
  return {
    title: `Polling Unit ${resolvedCode}, ${lgaName}, ${stateName} (Demo)`,
  };
}

export default async function PollingUnitDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{
    election: string;
    office: string;
    stateSlug: string;
    lgaSlug: string;
    wardSlug: string;
    puCode: string;
  }>;
  searchParams: Promise<{ race?: string }>;
}) {
  const { election, office, stateSlug, lgaSlug, wardSlug, puCode } = await params;
  const stateEntry = ADMIN_UNITS[stateSlug];
  if (!stateEntry || !stateEntry.lgas.some((l) => l.slug === lgaSlug)) {
    notFound();
  }

  const sp = await searchParams;
  const decodedCode = puSlugToCode(puCode);
  const { raceParam, initialData, initialParties } = await loadSinglePuInitialData({
    election,
    office,
    stateSlug,
    lgaSlug,
    wardSlug,
    puCode: decodedCode,
    raceQuery: sp.race,
  });

  return (
    <PuClient
      electionSlug={election}
      office={office}
      stateSlug={stateSlug}
      lgaSlug={lgaSlug}
      wardSlug={wardSlug}
      puCode={decodedCode}
      raceParam={raceParam}
      initialData={initialData}
      initialParties={initialParties}
    />
  );
}
