import type { Metadata } from "next";
import { ElectionsIndexClient } from "@/components/ElectionsIndexClient";
import { loadElectionsInitialData } from "@/lib/server-api";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Elections Index (2015–2027) (Demo)",
};

export default async function ElectionsIndexPage() {
  const initialElections = await loadElectionsInitialData();
  return <ElectionsIndexClient initialElections={initialElections} />;
}
