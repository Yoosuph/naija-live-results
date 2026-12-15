import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/room/coverage" }));

import {
  ADMIN_SESSION_TOKEN_KEY,
  ADMIN_SESSION_USER_KEY,
} from "@/lib/staff-session";
import { RoomShell, useRoom } from "../RoomShell";

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function signIn(role: string, status = "live") {
  const user = { id: 1, username: role, role };
  window.sessionStorage.setItem(ADMIN_SESSION_TOKEN_KEY, "tok");
  window.sessionStorage.setItem(ADMIN_SESSION_USER_KEY, JSON.stringify(user));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/api/auth/me")) return json(user);
      if (url.includes("/api/room/day")) {
        return json({
          day: { slug: "d", name: "Governorship", date: "2027-03-06", status },
          races: [],
        });
      }
      return json({});
    }),
  );
}

function Probe() {
  const { canAct, role } = useRoom();
  return <p>{`role ${role} canAct ${String(canAct)}`}</p>;
}

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("RoomShell", () => {
  it("shows unofficial label and rehearsal banner on rehearsal day", async () => {
    signIn("desk", "rehearsal");
    render(
      <RoomShell>
        <Probe />
      </RoomShell>,
    );
    await settle();
    expect(
      screen.getByText("PDP agent reports — unofficial"),
    ).toBeInTheDocument();
    expect(screen.getByText("REHEARSAL — simulated data")).toBeInTheDocument();
    expect(screen.getByText(/Updated .* WAT/)).toBeInTheDocument();
  });

  it("shows no rehearsal banner on a live day", async () => {
    signIn("desk", "live");
    render(
      <RoomShell>
        <Probe />
      </RoomShell>,
    );
    await settle();
    expect(
      screen.getByText("PDP agent reports — unofficial"),
    ).toBeInTheDocument();
    expect(screen.queryByText("REHEARSAL — simulated data")).toBeNull();
  });

  it("has the room tabs, marks the active one and links the Principal view", async () => {
    signIn("desk");
    render(
      <RoomShell>
        <Probe />
      </RoomShell>,
    );
    await settle();
    const tabs = screen.getByRole("navigation", { name: "Room sections" });
    const href = (name: string) =>
      screen.getByRole("link", { name }).getAttribute("href");
    expect(tabs).toBeInTheDocument();
    expect(href("Overview")).toBe("/room");
    expect(href("Coverage")).toBe("/room/coverage");
    expect(href("Results")).toBe("/room/results");
    expect(href("Incidents")).toBe("/room/incidents");
    expect(href("Principal view")).toBe("/principal");
    expect(screen.getByRole("link", { name: "Coverage" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("desk can act, principal cannot", async () => {
    signIn("desk");
    const { unmount } = render(
      <RoomShell>
        <Probe />
      </RoomShell>,
    );
    await settle();
    expect(screen.getByText("role desk canAct true")).toBeInTheDocument();
    unmount();
    window.sessionStorage.clear();

    signIn("principal");
    render(
      <RoomShell>
        <Probe />
      </RoomShell>,
    );
    await settle();
    expect(screen.getByText("role principal canAct false")).toBeInTheDocument();
  });

  it("asks staff to sign in when there is no session", async () => {
    vi.stubGlobal("fetch", vi.fn());
    render(
      <RoomShell>
        <Probe />
      </RoomShell>,
    );
    await settle();
    expect(screen.getByLabelText("Username")).toBeInTheDocument();
    expect(screen.queryByText(/canAct/)).toBeNull();
  });

  it.each([
    ["desk", "rehearsal", true],
    ["admin", "rehearsal", true],
    ["desk", "live", false],
    ["viewer", "rehearsal", false],
  ])("live demo button for %s on a %s day: %s", async (role, status, shown) => {
    signIn(role, status);
    render(
      <RoomShell>
        <Probe />
      </RoomShell>,
    );
    await settle();
    await settle();
    expect(
      screen.queryByRole("button", { name: "Start live demo" }) !== null,
    ).toBe(shown);
  });
});
