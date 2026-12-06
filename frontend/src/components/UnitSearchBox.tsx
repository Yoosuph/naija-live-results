"use client";

import { useMemo, useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Search, MapPin } from "lucide-react";
import adminUnitsJson from "@/data/admin-units.json";
import { searchAdminUnits, type AdminSearchResult } from "@/lib/search";
import type { AdminUnitsMap } from "@/lib/types";

const ADMIN_UNITS = adminUnitsJson as AdminUnitsMap;

interface UnitSearchBoxProps {
  electionSlug?: string;
  office?: string;
}

export function UnitSearchBox({
  electionSlug = "2027",
  office = "presidential",
}: UnitSearchBoxProps) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const results = useMemo(() => {
    if (!query.trim()) return [];
    return searchAdminUnits(ADMIN_UNITS, query, 8);
  }, [query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [results]);

  useEffect(() => {
    function handleOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  function navigateTo(item: AdminSearchResult) {
    const base = `/${encodeURIComponent(electionSlug)}/${encodeURIComponent(office)}`;
    const url =
      item.kind === "state"
        ? `${base}/state/${item.stateSlug}`
        : `${base}/state/${item.stateSlug}/lga/${item.slug}`;
    setOpen(false);
    setQuery("");
    router.push(url);
  }

  return (
    <div ref={containerRef} className="relative w-full">
      <label htmlFor="unit-search-input" className="sr-only">
        Search Nigerian state or LGA
      </label>
      <div className="relative flex items-center">
        <Search
          className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none"
          aria-hidden="true"
        />
        <input
          id="unit-search-input"
          type="search"
          role="combobox"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (!open || results.length === 0) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIndex((idx) => Math.min(results.length - 1, idx + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIndex((idx) => Math.max(0, idx - 1));
            } else if (e.key === "Enter") {
              const picked = results[activeIndex];
              if (picked) {
                e.preventDefault();
                navigateTo(picked);
              }
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
          placeholder="Search state or LGA (e.g. Lagos, Ikeja, Abuja)..."
          className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#162A45] border border-white/15 text-xs sm:text-sm text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#E0221E]"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={open && results.length > 0}
          aria-controls="unit-search-listbox"
        />
      </div>

      {open && query.trim().length > 0 && (
        <ul
          id="unit-search-listbox"
          role="listbox"
          className="absolute z-50 mt-1.5 w-full bg-white text-[#0E1F35] rounded-2xl shadow-xl border border-slate-200 overflow-hidden divide-y divide-slate-100 max-h-80 overflow-y-auto"
        >
          {results.length === 0 ? (
            <li className="px-4 py-3 text-xs text-slate-500">
              No matching state or LGA found for &ldquo;{query}&rdquo;.
            </li>
          ) : (
            results.map((item, idx) => {
              const isActive = idx === activeIndex;
              return (
                <li key={`${item.kind}-${item.stateSlug}-${item.slug}`} role="option" aria-selected={isActive}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => navigateTo(item)}
                    className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-2 text-xs sm:text-sm transition-colors ${
                      isActive ? "bg-slate-100" : "bg-white hover:bg-slate-50"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <MapPin
                        className={`w-3.5 h-3.5 shrink-0 ${
                          item.kind === "state" ? "text-[#E0221E]" : "text-slate-400"
                        }`}
                        aria-hidden="true"
                      />
                      <span className="font-semibold truncate">{item.name}</span>
                      {item.kind === "lga" && (
                        <span className="text-slate-500 truncate">· {item.stateName}</span>
                      )}
                    </span>
                    <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                      {item.kind === "state" ? "State" : "LGA"}
                    </span>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
