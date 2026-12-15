import type { Metadata } from "next";
import type { ReactNode } from "react";
import { RoomShell } from "@/room/RoomShell";

export const metadata: Metadata = {
  title: "Situation room",
  robots: { index: false, follow: false },
};

export default function RoomLayout({ children }: { children: ReactNode }) {
  return <RoomShell>{children}</RoomShell>;
}
