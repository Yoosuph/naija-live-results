import type { Metadata } from "next";
import { Poppins } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";
import { DemoBanner } from "@/components/DemoBanner";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";

const poppins = Poppins({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-poppins",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Naija Live Results | Nigerian Election Results Tracker (Demo)",
  description:
    "Live Nigerian election results dashboard tracking states, LGAs, wards, polling units, and Constitution s.134(2) 25% thresholds. Demo platform.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-GB" className={poppins.variable}>
      <body className="min-h-screen flex flex-col bg-[#F9F8FA] text-[#0E1F35] antialiased">
        <DemoBanner />
        <SiteHeader />
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {children}
        </main>
        <SiteFooter />
      </body>
    </html>
  );
}
