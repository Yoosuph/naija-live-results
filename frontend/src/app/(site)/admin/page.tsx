import { redirect } from "next/navigation";

/** The staff console opens on election days; the room is the live view. */
export default function AdminPage() {
  redirect("/admin/election-days");
}
