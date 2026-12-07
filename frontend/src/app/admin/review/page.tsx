import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default function AdminReviewRedirectPage() {
  redirect("/admin/data-health");
}
