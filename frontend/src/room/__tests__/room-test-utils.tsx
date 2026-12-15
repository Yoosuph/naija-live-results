import { readFileSync } from "node:fs";
import path from "node:path";
import { act } from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";
import { RoomSessionContext, type RoomSessionValue } from "../useRoomPoll";

const PUBLIC = path.resolve(__dirname, "../../../public");

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Stub fetch: geo files come from /public on disk; `routes` answer API paths (first match wins). */
export function stubFetch(
  routes: [string, (url: string) => Response | Promise<Response>][],
): string[] {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(url);
      if (url.includes("/geo/")) {
        return new Response(
          readFileSync(
            path.join(PUBLIC, url.replace(/^.*?\/geo\//, "geo/")),
            "utf8",
          ),
        );
      }
      const route = routes.find(([part]) => url.includes(part));
      return route ? route[1](url) : json({ detail: "not stubbed" }, 404);
    }),
  );
  return calls;
}

export function RoomSession({
  children,
  token = "tok",
}: {
  children: ReactNode;
  token?: string;
}) {
  const value: RoomSessionValue = {
    token,
    onSignedOut: () => {},
    onUpdated: () => {},
    onFetching: () => {},
  };
  return (
    <RoomSessionContext.Provider value={value}>
      {children}
    </RoomSessionContext.Provider>
  );
}

export async function settle(rounds = 3) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

export const DAY = {
  slug: "gov-2027",
  name: "Governorship 2027",
  date: "2027-03-06",
  status: "live" as const,
};

/** Put a signed-in staff session in sessionStorage; returns the routes RoomShell needs. */
export function signInAs(role: string): [string, (url: string) => Response][] {
  const user = { id: 1, username: role, role };
  window.sessionStorage.setItem("pdp_jigawa_situation_room_admin_jwt", "tok");
  window.sessionStorage.setItem(
    "pdp_jigawa_situation_room_admin_user",
    JSON.stringify(user),
  );
  return [
    ["/api/auth/me", () => json(user)],
    ["/api/room/day", () => json({ day: DAY, races: [], our_party: "PDP" })],
  ];
}
