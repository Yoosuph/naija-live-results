import type { Metadata } from "next";
import { AdminReviewClient } from "@/components/AdminReviewClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Admin Verification & Conflict Review",
};

export default function AdminReviewPage() {
  return <AdminReviewClient />;
}
