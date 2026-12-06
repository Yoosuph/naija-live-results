import { fetchElections, fetchRaces, fetchResults } from "./api";
import type { ElectionItem, ResultsPayload } from "./types";

const SERVER_META_REVALIDATE_SECONDS = 15;
const SERVER_RESULTS_REVALIDATE_SECONDS = 5;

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
    const [elections, races] = await Promise.all([
      fetchElections({ revalidate: SERVER_META_REVALIDATE_SECONDS, timeoutMs: 5_000, retries: 1 }),
      fetchRaces(undefined, {
        revalidate: SERVER_META_REVALIDATE_SECONDS,
        timeoutMs: 5_000,
        retries: 1,
      }),
    ]);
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

    const initialResults = await fetchResults(
      {
        race: raceParam,
        level: "national",
      },
      { revalidate: SERVER_RESULTS_REVALIDATE_SECONDS, timeoutMs: 5_000, retries: 1 }
    );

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
  level: "state" | "lga" | "ward";
  stateSlug: string;
  lgaSlug?: string;
  wardSlug?: string;
  raceQuery?: string;
}): Promise<{
  raceParam: string | number | null;
  initialResults: ResultsPayload | null;
}> {
  const { election, office, level, stateSlug, lgaSlug, wardSlug, raceQuery } = options;
  try {
    let raceParam: string | number | null = raceQuery?.trim() || null;
    if (!raceParam) {
      const races = await fetchRaces(undefined, {
        revalidate: SERVER_META_REVALIDATE_SECONDS,
        timeoutMs: 5_000,
        retries: 1,
      });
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

    const initialResults = await fetchResults(
      {
        race: raceParam,
        level,
        state: stateSlug,
        lga: lgaSlug,
        ward: wardSlug,
      },
      { revalidate: SERVER_RESULTS_REVALIDATE_SECONDS, timeoutMs: 5_000, retries: 1 }
    );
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
