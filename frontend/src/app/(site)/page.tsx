import { redirect } from "next/navigation";

/** The platform is the Jigawa situation room: the front door opens it. */
export default function HomePage(): never {
  redirect("/room");
}
