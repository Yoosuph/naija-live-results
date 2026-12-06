import type { AdminUnitsMap } from "./types";

export interface AdminSearchResult {
  kind: "state" | "lga";
  name: string;
  slug: string;
  stateName: string;
  stateSlug: string;
  score: number;
}

const STATE_ALIASES: Record<string, string> = {
  abuja: "fct",
  "federal capital territory": "fct",
  nassarawa: "nasarawa",
  borno: "bornu",
  "akwa ibom": "akwa-ibom",
  "cross river": "cross-river",
};

function normaliseQuery(input: string): string {
  return input
    .toLowerCase()
    .replace(/[-_]+/g, " ")
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function searchAdminUnits(
  units: AdminUnitsMap,
  rawQuery: string,
  limit = 10
): AdminSearchResult[] {
  const q = normaliseQuery(rawQuery);
  if (!q) return [];

  const aliasedStateSlug = STATE_ALIASES[q];
  const matches: AdminSearchResult[] = [];

  for (const [stateSlug, stateEntry] of Object.entries(units)) {
    const stateNorm = normaliseQuery(stateEntry.name);
    let stateScore = 0;
    if (aliasedStateSlug === stateSlug || stateNorm === q || stateSlug === q) {
      stateScore = 100;
    } else if (stateNorm.startsWith(q)) {
      stateScore = 85;
    } else if (stateNorm.includes(q)) {
      stateScore = 70;
    }

    if (stateScore > 0) {
      matches.push({
        kind: "state",
        name: stateEntry.name,
        slug: stateSlug,
        stateName: stateEntry.name,
        stateSlug,
        score: stateScore,
      });
    }

    for (const lga of stateEntry.lgas) {
      const lgaNorm = normaliseQuery(lga.name);
      let lgaScore = 0;
      if (lgaNorm === q || lga.slug === q) {
        lgaScore = 95;
      } else if (lgaNorm.startsWith(q)) {
        lgaScore = 78;
      } else if (lgaNorm.includes(q)) {
        lgaScore = 62;
      } else if (normaliseQuery(`${lga.name} ${stateEntry.name}`).includes(q)) {
        lgaScore = 50;
      }

      if (lgaScore > 0) {
        matches.push({
          kind: "lga",
          name: lga.name,
          slug: lga.slug,
          stateName: stateEntry.name,
          stateSlug,
          score: lgaScore,
        });
      }
    }
  }

  return matches
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.kind !== b.kind) return a.kind === "state" ? -1 : 1;
      return a.name.localeCompare(b.name);
    })
    .slice(0, limit);
}
