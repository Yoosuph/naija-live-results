import type { Metadata } from "next";
import { Source_Sans_3 } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";
import { DemoBanner } from "@/components/DemoBanner";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";

const sourceSans3 = Source_Sans_3({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-source-sans-3",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Naija Live Results | Nigerian Election Results Tracker (Demo)",
  description:
    "Live Nigerian election results dashboard tracking states, LGAs, wards, polling units, and Constitution s.134(2) 25% thresholds. Demo platform.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-GB" className={sourceSans3.variable}>
      <body className="min-h-screen flex flex-col bg-white text-[#333333] text-[14px] leading-[1.4] antialiased">
        <DemoBanner />
        <SiteHeader />
        <main className="flex-1 w-full bg-white py-5 sm:py-6">
          {children}
        </main>
        <SiteFooter />
      </body>
    </html>
  );
}
