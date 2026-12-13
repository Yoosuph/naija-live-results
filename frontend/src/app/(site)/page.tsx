import type { Metadata } from "next";
import Link from "next/link";
import { formatPageTitle } from "@/lib/brand";

export const metadata: Metadata = {
  title: { absolute: formatPageTitle("Jigawa") },
};

const DOORS = [
  {
    href: "/agent",
    action: "Open the agent app",
    title: "Polling unit agents",
    text: "Check in, report opening, accreditation and incidents, and send the EC8A result with a photo. Works without signal and sends when the network returns.",
  },
  {
    href: "/admin",
    action: "Open the desk",
    title: "Situation room desk",
    text: "Set up election days and races, import agents and hand out PINs, and run rehearsals.",
  },
];

export default function HomePage() {
  return (
    <div className="page-enter max-w-[900px] mx-auto px-4 sm:px-6 py-6 space-y-8">
      <div className="space-y-2 text-center">
        <h1 className="text-[28px] sm:text-[34px] font-bold text-[#333333] tracking-tight">
          PDP Situation Room — Jigawa
        </h1>
        <p className="text-[15px] text-[#666666]">
          Reports from PDP agents at all 4,522 polling units in Jigawa State.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {DOORS.map((door) => (
          <section key={door.href} className="section-enter flex flex-col gap-3 border border-[#CCCCCC] p-5">
            <h2 className="text-[18px] font-bold text-[#333333]">{door.title}</h2>
            <p className="flex-1 text-[14px] text-[#666666]">{door.text}</p>
            <Link
              href={door.href}
              className="press inline-flex min-h-[48px] items-center justify-center rounded bg-[#007A33] px-4 text-[16px] font-semibold text-white hover:bg-[#006B2D]"
            >
              {door.action}
            </Link>
          </section>
        ))}
      </div>
    </div>
  );
}
