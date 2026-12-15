import type { ReactNode } from "react";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { UnofficialBanner } from "@/components/UnofficialBanner";

export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <UnofficialBanner />
      <SiteHeader />
      <main className="flex-1 w-full bg-white py-5 sm:py-6">{children}</main>
      <SiteFooter />
    </>
  );
}
