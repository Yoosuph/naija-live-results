"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import adminUnitsJson from "@/data/admin-units.json";
import { brand } from "@/lib/brand";
import type { AdminUnitsMap } from "@/lib/types";
import { UnitSearchBox } from "./UnitSearchBox";

const ADMIN_UNITS = adminUnitsJson as AdminUnitsMap;

export function SiteHeader() {
  const pathname = usePathname();
  const [statesOpen, setStatesOpen] = useState(false);
  const headerRef = useRef<HTMLElement | null>(null);

  const statesList = useMemo(
    () =>
      Object.entries(ADMIN_UNITS)
        .map(([slug, entry]) => ({ slug, name: entry.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    []
  );

  // Extract election/office from pathname so search & state dropdown preserve active context
  const parts = pathname.split("/").filter(Boolean);
  let electionSlug = "2027";
  let office = "presidential";
  if (parts.length >= 2 && parts[0] !== "admin" && parts[0] !== "about") {
    electionSlug = parts[0] ?? "2027";
    office = parts[1] ?? "presidential";
  }

  useEffect(() => {
    function handleOutside(event: MouseEvent) {
      if (headerRef.current && !headerRef.current.contains(event.target as Node)) {
        setStatesOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  useEffect(() => {
    setStatesOpen(false);
  }, [pathname]);

  const officeNav = [
    { href: "/2027/presidential", label: "President", officeKey: "presidential" },
    { href: "/2027/governorship", label: "Governor", officeKey: "governorship" },
    { href: "/2027/senate", label: "Senate", officeKey: "senate" },
    { href: "/2027/house_of_reps", label: "House of Reps", officeKey: "house_of_reps" },
    { href: "/2027/state_assembly", label: "State Assembly", officeKey: "state_assembly" },
  ];

  return (
    <header ref={headerRef} className="relative bg-white border-b-[4px] border-[#333333]">
      <div className="max-w-[1100px] mx-auto px-4 sm:px-6">
        {/* Top row: wordmark + desktop nav + search + utility links */}
        <div className="flex items-center justify-between gap-4 py-2.5">
          <div className="flex items-center gap-5 min-w-0">
            <Link
              href="/"
              className="flex items-center gap-2 shrink-0 focus:outline-none focus-visible:underline"
            >
              <span
                aria-hidden="true"
                className="inline-block w-[3px] h-5"
                style={{ backgroundColor: brand.accentColour }}
              />
              <span className="font-bold text-[17px] tracking-tight text-[#333333] whitespace-nowrap">
                {brand.shortName}
              </span>
              <span className="text-[#CCCCCC] font-light" aria-hidden="true">
                |
              </span>
              <span className="font-bold text-[16px] text-[#333333] whitespace-nowrap">
                2027 <span className="font-normal">Election</span>
              </span>
            </Link>

            <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-3.5 lg:gap-4">
              {officeNav.map((item) => {
                const isActive =
                  (pathname === "/" && item.officeKey === "presidential") ||
                  pathname.includes(`/${item.officeKey}`);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`text-[12.5px] lg:text-[13px] font-medium uppercase tracking-[0.04em] whitespace-nowrap ${
                      isActive
                        ? "text-[#000000] font-bold underline underline-offset-4 decoration-2"
                        : "text-[#333333] hover:text-[#000000]"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}

              <Link
                href="/elections"
                className={`text-[12.5px] lg:text-[13px] font-medium uppercase tracking-[0.04em] whitespace-nowrap ${
                  pathname.startsWith("/elections")
                    ? "text-[#000000] font-bold underline underline-offset-4 decoration-2"
                    : "text-[#333333] hover:text-[#000000]"
                }`}
              >
                Elections
              </Link>

              <button
                type="button"
                aria-expanded={statesOpen}
                aria-controls="header-states-dropdown"
                onClick={() => setStatesOpen((v) => !v)}
                className="text-[12.5px] lg:text-[13px] font-medium uppercase tracking-[0.04em] text-[#333333] hover:text-[#000000] whitespace-nowrap cursor-pointer"
              >
                State results ▾
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden md:block w-44 lg:w-52">
              <UnitSearchBox electionSlug={electionSlug} office={office} />
            </div>

            <div className="flex items-center gap-3 text-[12px] font-medium uppercase tracking-[0.05em]">
              <Link
                href="/admin/review"
                className={`whitespace-nowrap ${
                  pathname.startsWith("/admin")
                    ? "text-[#000000] font-bold underline underline-offset-4"
                    : "text-[#666666] hover:text-[#333333]"
                }`}
              >
                Admin Review
              </Link>
              <Link
                href="/about"
                className={`whitespace-nowrap ${
                  pathname.startsWith("/about")
                    ? "text-[#000000] font-bold underline underline-offset-4"
                    : "text-[#666666] hover:text-[#333333]"
                }`}
              >
                About
              </Link>
            </div>
          </div>
        </div>

        {/* Mobile row 2: horizontally scrolling uppercase office links */}
        <nav
          aria-label="Mobile race navigation"
          className="md:hidden border-t border-[#EEEEEE] py-2 -mx-4 px-4 overflow-x-auto flex items-center gap-5 whitespace-nowrap"
        >
          {officeNav.map((item) => {
            const isActive =
              (pathname === "/" && item.officeKey === "presidential") ||
              pathname.includes(`/${item.officeKey}`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`text-[13px] font-medium uppercase tracking-[0.05em] shrink-0 ${
                  isActive
                    ? "text-[#000000] font-bold underline underline-offset-4 decoration-2"
                    : "text-[#333333]"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
          <Link
            href="/elections"
            className={`text-[13px] font-medium uppercase tracking-[0.05em] shrink-0 ${
              pathname.startsWith("/elections")
                ? "text-[#000000] font-bold underline underline-offset-4 decoration-2"
                : "text-[#333333]"
            }`}
          >
            Elections
          </Link>
          <button
            type="button"
            aria-expanded={statesOpen}
            aria-controls="header-states-dropdown"
            onClick={() => setStatesOpen((v) => !v)}
            className="text-[13px] font-medium uppercase tracking-[0.05em] text-[#333333] shrink-0"
          >
            State ▾
          </button>
        </nav>

        {/* Mobile row 3: search */}
        <div className="md:hidden pb-2.5">
          <UnitSearchBox electionSlug={electionSlug} office={office} />
        </div>
      </div>

      {/* State results dropdown listing all 37 units */}
      {statesOpen && (
        <div
          id="header-states-dropdown"
          className="absolute left-0 right-0 top-full z-50 bg-white border-t border-b border-[#CCCCCC]"
        >
          <div className="max-w-[1100px] mx-auto px-4 sm:px-6 py-4">
            <div className="flex items-center justify-between border-b border-[#EEEEEE] pb-2 mb-3">
              <p className="text-[11px] font-bold uppercase tracking-[0.05em] text-[#666666]">
                All 36 States &amp; FCT ({statesList.length})
              </p>
              <button
                type="button"
                onClick={() => setStatesOpen(false)}
                className="text-[12px] text-[#4774CC] hover:underline"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-x-4 gap-y-1.5 text-[13px]">
              {statesList.map((st) => (
                <Link
                  key={st.slug}
                  href={`/${encodeURIComponent(electionSlug)}/${encodeURIComponent(
                    [
                      "presidential",
                      "governorship",
                      "senate",
                      "house_of_reps",
                      "state_assembly",
                      "area_council",
                    ].includes(office)
                      ? office
                      : "presidential"
                  )}/state/${encodeURIComponent(st.slug)}`}
                  onClick={() => setStatesOpen(false)}
                  className="text-[#333333] hover:text-[#4774CC] hover:underline py-0.5"
                >
                  {st.name}
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
