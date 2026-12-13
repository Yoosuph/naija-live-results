import type { Metadata } from "next";
import { AdminAgentsClient } from "@/components/AdminAgentsClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Agents",
};

export default function AdminAgentsPage() {
  return <AdminAgentsClient />;
}
