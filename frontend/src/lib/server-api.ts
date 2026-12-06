import {
  fetchChamber,
  fetchConstituencyResults,
  fetchElections,
  fetchParties,
  fetchRaces,
  fetchResults,
  fetchSinglePollingUnit,
  fetchStateHistory,
} from "./api";
import type {
  ChamberPayload,
  ElectionItem,
  PartiesPayload,
  ResultsPayload,
  SinglePuPayload,
  StateHistoryPayload,
} from "./types";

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
    const elections = await fetchElections({
      revalidate: SERVER_META_REVALIDATE_SECONDS,
      timeoutMs: 5_000,
      retries: 1,
    });

    let raceParam: string | number | null = raceQuery?.trim() || null;

    if (!raceParam && election && office) {
      const races = await fetchRaces(
        { election, office, limit: 20 },
        { revalidate: SERVER_META_REVALIDATE_SECONDS, timeoutMs: 5_000, retries: 1 }
      );
      if (races[0]) raceParam = races[0].id;
    } else if (!raceParam && election) {
      const racesByEl = await fetchRaces(
        { election, limit: 20 },
        { revalidate: SERVER_META_REVALIDATE_SECONDS, timeoutMs: 5_000, retries: 1 }
      );
      if (racesByEl[0]) {
        raceParam = racesByEl[0].id;
      } else {
        const racesByOff = await fetchRaces(
          { office: election, limit: 20 },
          { revalidate: SERVER_META_REVALIDATE_SECONDS, timeoutMs: 5_000, retries: 1 }
        );
        if (racesByOff[0]) raceParam = racesByOff[0].id;
      }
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
      // First look for an exact state-scoped or national race in this election+office
      const races = await fetchRaces(
        { election, office, state: office === "presidential" ? undefined : stateSlug, limit: 20 },
        { revalidate: SERVER_META_REVALIDATE_SECONDS, timeoutMs: 5_000, retries: 1 }
      );
      const match =
        races.find((r) => r.state_slug === null || r.state_slug === stateSlug) ??
        races[0];
      if (match) {
        raceParam = match.id;
      } else if (office === "governorship") {
        // Check if this state has an off-cycle governorship race in its own election
        const offCycleRaces = await fetchRaces(
          { office: "governorship", state: stateSlug, limit: 10 },
          { revalidate: SERVER_META_REVALIDATE_SECONDS, timeoutMs: 5_000, retries: 1 }
        );
        if (offCycleRaces[0]) raceParam = offCycleRaces[0].id;
      }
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

export async function loadSinglePuInitialData(options: {
  election: string;
  office: string;
  stateSlug: string;
  lgaSlug: string;
  wardSlug: string;
  puCode: string;
  raceQuery?: string;
}): Promise<{
  raceParam: string | number | null;
  initialData: SinglePuPayload | null;
  initialParties: PartiesPayload | null;
}> {
  const { election, office, stateSlug, lgaSlug, wardSlug, puCode, raceQuery } = options;
  try {
    let raceParam: string | number | null = raceQuery?.trim() || null;
    if (!raceParam) {
      const races = await fetchRaces(
        { election, office, state: office === "presidential" ? undefined : stateSlug, limit: 20 },
        { revalidate: SERVER_META_REVALIDATE_SECONDS, timeoutMs: 5_000, retries: 1 }
      );
      const match =
        races.find((r) => r.state_slug === null || r.state_slug === stateSlug) ?? races[0];
      if (match) {
        raceParam = match.id;
      } else if (office === "governorship") {
        const offCycleRaces = await fetchRaces(
          { office: "governorship", state: stateSlug, limit: 10 },
          { revalidate: SERVER_META_REVALIDATE_SECONDS, timeoutMs: 5_000, retries: 1 }
        );
        if (offCycleRaces[0]) raceParam = offCycleRaces[0].id;
      }
    }

    const [initialData, initialParties] = await Promise.all([
      fetchSinglePollingUnit(
        {
          race: raceParam,
          state: stateSlug,
          lga: lgaSlug,
          ward: wardSlug,
          puCode,
        },
        { revalidate: SERVER_RESULTS_REVALIDATE_SECONDS, timeoutMs: 5_000, retries: 1 }
      ),
      fetchParties({
        revalidate: SERVER_META_REVALIDATE_SECONDS,
        timeoutMs: 5_000,
        retries: 1,
      }),
    ]);
    return {
      raceParam: raceParam ?? initialData.race.id,
      initialData,
      initialParties,
    };
  } catch {
    return {
      raceParam: raceQuery ?? null,
      initialData: null,
      initialParties: null,
    };
  }
}

export async function loadChamberInitialData(options: {
  election?: string;
  office: string;
  stateSlug?: string;
}): Promise<{
  initialChamber: ChamberPayload | null;
  initialElections: ElectionItem[];
  initialParties: PartiesPayload | null;
}> {
  try {
    const [initialChamber, initialElections, initialParties] = await Promise.all([
      fetchChamber(
        { election: options.election, office: options.office, state: options.stateSlug },
        { revalidate: SERVER_RESULTS_REVALIDATE_SECONDS, timeoutMs: 5_000, retries: 1 }
      ),
      fetchElections({
        revalidate: SERVER_META_REVALIDATE_SECONDS,
        timeoutMs: 5_000,
        retries: 1,
      }),
      fetchParties({
        revalidate: SERVER_META_REVALIDATE_SECONDS,
        timeoutMs: 5_000,
        retries: 1,
      }),
    ]);
    return { initialChamber, initialElections, initialParties };
  } catch {
    return { initialChamber: null, initialElections: [], initialParties: null };
  }
}

export async function loadConstituencyInitialData(options: {
  election: string;
  office: string;
  stateSlug: string;
  districtSlug: string;
}): Promise<{
  initialResults: ResultsPayload | null;
  initialParties: PartiesPayload | null;
}> {
  try {
    const [initialResults, initialParties] = await Promise.all([
      fetchConstituencyResults(
        {
          election: options.election,
          office: options.office,
          state: options.stateSlug,
          district: options.districtSlug,
        },
        { revalidate: SERVER_RESULTS_REVALIDATE_SECONDS, timeoutMs: 5_000, retries: 1 }
      ),
      fetchParties({
        revalidate: SERVER_META_REVALIDATE_SECONDS,
        timeoutMs: 5_000,
        retries: 1,
      }),
    ]);
    return { initialResults, initialParties };
  } catch {
    return { initialResults: null, initialParties: null };
  }
}

export async function loadStateHistoryInitialData(
  stateSlug: string
): Promise<StateHistoryPayload | null> {
  try {
    return await fetchStateHistory(stateSlug, {
      revalidate: SERVER_META_REVALIDATE_SECONDS,
      timeoutMs: 5_000,
      retries: 1,
    });
  } catch {
    return null;
  }
}

export async function loadElectionsInitialData(): Promise<ElectionItem[]> {
  try {
    return await fetchElections({
      revalidate: SERVER_META_REVALIDATE_SECONDS,
      timeoutMs: 5_000,
      retries: 1,
    });
  } catch {
    return [];
  }
}
