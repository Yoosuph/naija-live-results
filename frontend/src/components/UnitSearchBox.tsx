"use client";

import { useMemo, useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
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
    const lgaOffice =
      office === "presidential" || office === "governorship" ? office : "presidential";
    const lgaElection =
      office === "presidential" || office === "governorship" ? electionSlug : "2027";
    const url =
      item.kind === "state"
        ? `${base}/state/${item.stateSlug}`
        : `/${encodeURIComponent(lgaElection)}/${encodeURIComponent(lgaOffice)}/state/${
            item.stateSlug
          }/lga/${item.slug}`;
    setOpen(false);
    setQuery("");
    router.push(url);
  }

  return (
    <div ref={containerRef} className="relative w-full">
      <label htmlFor="unit-search-input" className="sr-only">
        Search Nigerian state or LGA
      </label>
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
        placeholder="Search state or LGA…"
        className="w-full px-2.5 py-1.5 rounded-[2px] bg-white border border-[#CCCCCC] text-[13px] text-[#333333] placeholder:text-[#787878] focus:outline-none focus:border-[#333333]"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={open && results.length > 0}
        aria-controls="unit-search-listbox"
      />

      {open && query.trim().length > 0 && (
        <ul
          id="unit-search-listbox"
          role="listbox"
          className="absolute z-50 mt-1 w-full bg-white text-[#333333] border border-[#CCCCCC] divide-y divide-[#EEEEEE] max-h-72 overflow-y-auto"
        >
          {results.length === 0 ? (
            <li className="px-3 py-2 text-[12px] text-[#787878]">
              No matching state or LGA found for &ldquo;{query}&rdquo;.
            </li>
          ) : (
            results.map((item, idx) => {
              const isActive = idx === activeIndex;
              return (
                <li
                  key={`${item.kind}-${item.stateSlug}-${item.slug}`}
                  role="option"
                  aria-selected={isActive}
                >
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => navigateTo(item)}
                    className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-[13px] ${
                      isActive ? "bg-[#F4F4F4]" : "bg-white hover:bg-[#F4F4F4]"
                    }`}
                  >
                    <span className="truncate">
                      <span className="font-semibold text-[#333333]">{item.name}</span>
                      {item.kind === "lga" && (
                        <span className="text-[#666666]"> · {item.stateName}</span>
                      )}
                    </span>
                    <span className="shrink-0 text-[10px] font-bold uppercase tracking-[0.04em] text-[#787878]">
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
