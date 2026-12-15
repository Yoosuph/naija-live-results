import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Principal view",
  robots: { index: false, follow: false },
};

/** Full screen for the big display: no site header or footer. */
export default function PrincipalLayout({ children }: { children: ReactNode }) {
  return <main className="flex-1 w-full bg-white">{children}</main>;
}
