"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { brand } from "@/lib/brand";
import { PdpMark, PdpTricolour } from "./PdpBrand";

/** Jigawa-only header: the PDP mark and the ways in (the room, the agent app, the desk). */
export function SiteHeader() {
  const pathname = usePathname();
  const links = [
    { href: "/room", label: "Room", active: pathname.startsWith("/room") },
    {
      href: "/agent",
      label: "Agent app",
      active: pathname.startsWith("/agent"),
    },
    { href: "/admin", label: "Desk", active: pathname.startsWith("/admin") },
  ];

  return (
    <header className="relative bg-white">
      <div className="max-w-[1100px] mx-auto px-4 sm:px-6">
        <div
          data-testid="header-row-top"
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3"
        >
          <Link
            href="/"
            className="flex items-center gap-2 shrink-0 min-w-0 focus:outline-none focus-visible:underline"
          >
            <PdpMark size={26} />
            <span className="font-bold text-[17px] tracking-tight text-[#333333] whitespace-nowrap">
              {brand.shortName}
            </span>
            <span
              className="hidden sm:inline text-[#CCCCCC] font-light"
              aria-hidden="true"
            >
              |
            </span>
            <span className="hidden sm:inline font-bold text-[16px] text-[#333333] whitespace-nowrap">
              Jigawa
            </span>
          </Link>

          <nav
            aria-label="Primary navigation"
            className="flex items-center gap-3 sm:gap-4 shrink-0"
          >
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={link.active ? "page" : undefined}
                className={`press whitespace-nowrap text-[12px] font-medium uppercase tracking-[0.05em] ${
                  link.active
                    ? "text-[#000000] font-bold underline underline-offset-4"
                    : "text-[#666666] hover:text-[#333333]"
                }`}
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
      </div>
      <PdpTricolour />
    </header>
  );
}
