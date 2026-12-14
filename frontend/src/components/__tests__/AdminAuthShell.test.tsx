import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ADMIN_SESSION_TOKEN_KEY, ADMIN_SESSION_USER_KEY, AdminAuthShell } from "../AdminAuthShell";

function signIn(role: string) {
  const user = { id: 1, username: role, role };
  window.sessionStorage.setItem(ADMIN_SESSION_TOKEN_KEY, "tok");
  window.sessionStorage.setItem(ADMIN_SESSION_USER_KEY, JSON.stringify(user));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(user), { status: 200, headers: { "Content-Type": "application/json" } }))
  );
}

function shell() {
  return (
    <AdminAuthShell activeTab="agents" title="Agents" subtitle="s">
      {({ canMutate }) => <p>{`canMutate ${String(canMutate)}`}</p>}
    </AdminAuthShell>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("AdminAuthShell", () => {
  it.each([
    ["desk", true],
    ["reviewer", true],
    ["admin", true],
    ["principal", false],
    ["viewer", false],
  ])("%s can change things: %s", async (role, expected) => {
    signIn(role);
    render(shell());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByText(`canMutate ${String(expected)}`)).toBeInTheDocument();
  });

  it("has election days, agents and the room as its only sections", async () => {
    signIn("admin");
    render(shell());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const nav = screen.getByRole("navigation", { name: "Admin sections" });
    const links = Array.from(nav.querySelectorAll("a")).map((a) => [a.textContent, a.getAttribute("href")]);
    expect(links).toEqual([
      ["Election days", "/admin/election-days"],
      ["Agents", "/admin/agents"],
      ["Room ↗", "/room"],
    ]);
  });

  it("points agents to the agent app from the sign-in card", () => {
    render(shell());
    const link = screen.getByRole("link", { name: /open the agent app/i });
    expect(link.getAttribute("href")).toBe("/agent");
    expect(link.parentElement).toHaveTextContent("Agent? Open the agent app");
  });
});
