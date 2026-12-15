import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Agent",
  robots: { index: false, follow: false },
  manifest: "/agent.webmanifest",
  appleWebApp: { capable: true, title: "PDP Agent", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#333333",
};

export default function AgentLayout({ children }: { children: ReactNode }) {
  return children;
}
