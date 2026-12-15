"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { loadLgaShapes, loadPuDirectory, type PuEntry } from "./jigawa-geo";

interface Hit {
  code: string;
  label: string;
}

interface Directory {
  pus: PuEntry[];
  lgas: { slug: string; name: string; code: string }[];
  wards: { code: string; lgaName: string }[];
}

const MAX_HITS = 8;

async function loadDirectory(): Promise<Directory> {
  const shapes = await loadLgaShapes();
  const lgaList = shapes.features.map((f) => ({
    slug: f.properties.slug,
    name: f.properties.name,
  }));
  const pus = await loadPuDirectory(lgaList.map((l) => l.slug));
  const lgaCode = new Map<string, string>();
  const wards = new Map<string, string>();
  const nameOf = new Map(lgaList.map((l) => [l.slug, l.name]));
  for (const pu of pus) {
    const parts = pu.code.split("/");
    if (!lgaCode.has(pu.lgaSlug))
      lgaCode.set(pu.lgaSlug, parts.slice(0, 2).join("/"));
    wards.set(parts.slice(0, 3).join("/"), nameOf.get(pu.lgaSlug) ?? "");
  }
  return {
    pus,
    lgas: lgaList.map((l) => ({ ...l, code: lgaCode.get(l.slug) ?? "" })),
    wards: [...wards.entries()].map(([code, lgaName]) => ({ code, lgaName })),
  };
}

export function findUnits(dir: Directory, query: string): Hit[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const lgaNameOf = new Map(dir.lgas.map((l) => [l.slug, l.name]));
  const lgaHit = (l: Directory["lgas"][number]) => ({
    code: l.code,
    label: `${l.name} LGA · ${l.code}`,
  });
  const puHit = (p: PuEntry) => ({
    code: p.code,
    label: `${p.name} · ${p.code} · ${lgaNameOf.get(p.lgaSlug) ?? ""}`,
  });
  if (/^\d/.test(q)) {
    return [
      ...dir.lgas.filter((l) => l.code.startsWith(q)).map(lgaHit),
      ...dir.wards
        .filter((w) => w.code.startsWith(q))
        .map((w) => ({ code: w.code, label: `Ward ${w.code} · ${w.lgaName}` })),
      ...dir.pus.filter((p) => p.code.startsWith(q)).map(puHit),
    ].slice(0, MAX_HITS);
  }
  return [
    ...dir.lgas.filter((l) => l.name.toLowerCase().includes(q)).map(lgaHit),
    ...dir.pus.filter((p) => p.name.toLowerCase().includes(q)).map(puHit),
  ].slice(0, MAX_HITS);
}

/** Find a polling unit, ward or LGA by code or name and open its timeline. */
export function UnitSearch() {
  const [dir, setDir] = useState<Directory | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");

  function ensureLoaded() {
    if (dir || loading) return;
    setLoading(true);
    loadDirectory()
      .then(setDir)
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }

  const hits = useMemo(() => (dir ? findUnits(dir, query) : []), [dir, query]);
  const open = query.trim().length >= 2;

  return (
    <div className="relative w-full sm:w-72">
      <input
        type="search"
        aria-label="Find a unit"
        placeholder="Find a unit: name or code"
        value={query}
        onFocus={ensureLoaded}
        onChange={(e) => {
          ensureLoaded();
          setQuery(e.target.value);
        }}
        onKeyDown={(e) => e.key === "Escape" && setQuery("")}
        className="w-full border border-[#CCCCCC] px-2.5 py-1.5 text-[13px] text-[#333333] focus:outline-none focus:border-[#333333]"
      />
      {open && (
        <div className="absolute right-0 left-0 z-20 mt-1 border border-[#333333] bg-white shadow-sm">
          {!dir ? (
            <p className="px-3 py-2 text-[12px] text-[#666666]">
              Loading the unit list…
            </p>
          ) : hits.length === 0 ? (
            <p className="px-3 py-2 text-[12px] text-[#666666]">
              No unit matches “{query.trim()}”.
            </p>
          ) : (
            <ul
              aria-label="Matching units"
              className="divide-y divide-[#EEEEEE] max-h-80 overflow-y-auto"
            >
              {hits.map((hit) => (
                <li key={hit.code}>
                  <Link
                    href={`/room/units/${hit.code}`}
                    onClick={() => setQuery("")}
                    className="block px-3 py-2 text-[13px] text-[#333333] hover:bg-[#F9F9F9] focus-visible:bg-[#F4F4F4] outline-none"
                  >
                    {hit.label}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
