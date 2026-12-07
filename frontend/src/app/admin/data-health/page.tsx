import type { Metadata } from "next";
import { AdminDataHealthClient } from "@/components/AdminDataHealthClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Admin Data Health",
};

export default function AdminDataHealthPage() {
  return <AdminDataHealthClient />;
}
