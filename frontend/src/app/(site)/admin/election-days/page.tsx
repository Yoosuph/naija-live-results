import type { Metadata } from "next";
import { AdminElectionDaysClient } from "@/components/AdminElectionDaysClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Election days",
};

export default function AdminElectionDaysPage() {
  return <AdminElectionDaysClient />;
}
