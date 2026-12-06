import { fetchElections, fetchRaces, fetchResults } from "./api";
import type { ElectionItem, ResultsPayload } from "./types";

export async function loadDashboardInitialData(options: {
  election?: string;
  office?: string;
  raceQuery?: string;
}): Promise<{
  raceParam: string | number | null;
  initialResults: ResultsPayload | null;
  initialElections: ElectionItem[];
}> {
  const { election, office, raceQuery } = options;

  try {
    const [elections, races] = await Promise.all([fetchElections(), fetchRaces()]);
    let raceParam: string | number | null = raceQuery?.trim() || null;

    if (!raceParam && election && office) {
      const match =
        races.find((r) => r.election_slug === election && r.office === office) ??
        races.find((r) => r.office === office);
      if (match) raceParam = match.id;
    } else if (!raceParam && election) {
      const byElection = races.find((r) => r.election_slug === election);
      const byOffice = races.find((r) => r.office === election);
      const match = byElection ?? byOffice;
      if (match) raceParam = match.id;
    }

    const initialResults = await fetchResults({
      race: raceParam,
      level: "national",
    });

    return {
      raceParam: raceParam ?? initialResults.race.id,
      initialResults,
      initialElections: elections,
    };
  } catch {
    return {
      raceParam: raceQuery ?? null,
      initialResults: null,
      initialElections: [],
    };
  }
}

export async function loadScopedInitialData(options: {
  election: string;
  office: string;
  level: "state" | "lga";
  stateSlug: string;
  lgaSlug?: string;
  raceQuery?: string;
}): Promise<{
  raceParam: string | number | null;
  initialResults: ResultsPayload | null;
}> {
  const { election, office, level, stateSlug, lgaSlug, raceQuery } = options;
  try {
    let raceParam: string | number | null = raceQuery?.trim() || null;
    if (!raceParam) {
      const races = await fetchRaces();
      const match =
        races.find(
          (r) =>
            r.election_slug === election &&
            r.office === office &&
            (r.state_slug === null || r.state_slug === stateSlug)
        ) ??
        races.find((r) => r.election_slug === election && r.office === office) ??
        races.find((r) => r.office === office);
      if (match) raceParam = match.id;
    }

    const initialResults = await fetchResults({
      race: raceParam,
      level,
      state: stateSlug,
      lga: lgaSlug,
    });
    return {
      raceParam: raceParam ?? initialResults.race.id,
      initialResults,
    };
  } catch {
    return {
      raceParam: raceQuery ?? null,
      initialResults: null,
    };
  }
}
