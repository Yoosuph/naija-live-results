"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldCheck, Info, BarChart3, Menu, X } from "lucide-react";
import { useState } from "react";
import { UnitSearchBox } from "./UnitSearchBox";

export function SiteHeader() {
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Extract election/office from pathname if present so search navigates within active context
  const parts = pathname.split("/").filter(Boolean);
  let electionSlug = "2027";
  let office = "presidential";
  if (parts.length >= 2 && parts[0] !== "admin" && parts[0] !== "about") {
    electionSlug = parts[0] ?? "2027";
    office = parts[1] ?? "presidential";
  } else if (parts[0] === "presidential") {
    electionSlug = "2027";
    office = "presidential";
  }

  const navLinks = [
    { href: "/", label: "National Live", icon: BarChart3 },
    { href: "/admin/review", label: "Admin Review", icon: ShieldCheck },
    { href: "/about", label: "Methodology & Legal", icon: Info },
  ];

  return (
    <header className="bg-[#0E1F35] text-white border-b border-[#162A45] shadow-md">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between gap-4 py-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/"
              className="flex items-center gap-2.5 group focus:outline-none focus-visible:ring-2 focus-visible:ring-white rounded-lg"
            >
              <span className="w-9 h-9 rounded-xl bg-[#E0221E] flex items-center justify-center font-extrabold text-sm tracking-tight shadow-sm group-hover:scale-105 transition-transform">
                NL
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-base sm:text-lg tracking-tight text-white truncate">
                    Naija Live Results
                  </span>
                  <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#162A45] text-emerald-300 border border-emerald-400/30">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] animate-pulse" />
                    WAT
                  </span>
                </div>
                <p className="text-[11px] text-slate-300 hidden sm:block truncate">
                  Independent Nigerian Election Results &amp; Collation Tracker
                </p>
              </div>
            </Link>
          </div>

          <div className="hidden lg:block flex-1 max-w-sm">
            <UnitSearchBox electionSlug={electionSlug} office={office} />
          </div>

          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1.5">
            {navLinks.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === "/"
                  ? pathname === "/" ||
                    (!pathname.startsWith("/admin") && !pathname.startsWith("/about"))
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition-colors ${
                    active
                      ? "bg-[#162A45] text-white border border-white/15"
                      : "text-slate-300 hover:text-white hover:bg-[#162A45]/70"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileMenuOpen}
            className="md:hidden p-2 rounded-xl bg-[#162A45] text-slate-200 hover:text-white"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        {/* Mobile / tablet search + nav drawer */}
        <div className="lg:hidden pb-3">
          <UnitSearchBox electionSlug={electionSlug} office={office} />
        </div>

        {mobileMenuOpen && (
          <nav
            aria-label="Mobile navigation"
            className="md:hidden pb-4 pt-1 flex flex-col gap-1 border-t border-[#162A45]"
          >
            {navLinks.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="inline-flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm font-medium text-slate-200 hover:bg-[#162A45] hover:text-white"
                >
                  <Icon className="w-4 h-4" aria-hidden="true" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        )}
      </div>
    </header>
  );
}
