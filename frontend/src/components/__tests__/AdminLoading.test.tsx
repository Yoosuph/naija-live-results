import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminAgentsPanel } from "../AdminAgentsClient";
import { AdminElectionDaysPanel } from "../AdminElectionDaysClient";

afterEach(() => vi.unstubAllGlobals());

describe("admin loading placeholders", () => {
  it("roster shows placeholder rows, not an empty 'Roster (0)', until the list arrives", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(<AdminAgentsPanel token="t" />);
    expect(screen.getByRole("status", { name: "Loading agents" })).toBeInTheDocument();
    expect(screen.queryByText("Roster (0)")).toBeNull();
  });

  it("election days show placeholder cards while loading", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(<AdminElectionDaysPanel token="t" />);
    expect(screen.getByRole("status", { name: "Loading election days" })).toBeInTheDocument();
    expect(screen.queryByText("Loading…")).toBeNull();
  });
});
