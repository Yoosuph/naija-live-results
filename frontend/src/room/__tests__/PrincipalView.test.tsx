import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/principal" }));

import { PrincipalView } from "../PrincipalView";
import type { RoomOverview, RoomTotals } from "../types";
import { DAY, json, settle, signInAs, stubFetch } from "./room-test-utils";

function totals(over: Partial<RoomTotals>): RoomTotals {
  return {
    pus_reported: 0,
    pus_expected: 4522,
    reported_share: 0,
    registered: 0,
    accredited: 0,
    rejected: 0,
    total_valid: 0,
    total_used: 0,
    votes: {},
    turnout: null,
    leader: null,
    our_share: null,
    ...over,
  };
}

const OVERVIEW: RoomOverview & { latest_critical: unknown[] } = {
  day: DAY,
  race: {
    id: 1,
    name: "Jigawa Governorship",
    office: "governorship",
    scope_label: "Jigawa State",
    pus_expected: 4522,
  },
  our_party: "PDP",
  watermark: "w",
  lgas: [{ slug: "dutse", code: "17/06", name: "Dutse" }],
  totals: totals({
    pus_reported: 904,
    reported_share: 0.2,
    registered: 500000,
    accredited: 230000,
    total_valid: 220000,
    votes: { APC: 100000, PDP: 95000, NNPP: 25000 },
    turnout: 0.46,
    leader: "APC",
    our_share: 95000 / 220000,
  }),
  by_lga: {
    dutse: totals({
      pus_reported: 50,
      pus_expected: 267,
      reported_share: 0.19,
      votes: { PDP: 9000, APC: 8000 },
      total_valid: 17000,
      leader: "PDP",
      our_share: 9000 / 17000,
    }),
  },
  lga_rule: {
    rows: [{ lga_slug: "dutse", share: 0.53, met: true, provisional: true }],
    met_count: 0,
    provisional_met_count: 1,
    needed: 18,
    total_lgas: 27,
  },
  coverage_counts: {},
  incidents_open: { critical: 2, high: 1, medium: 0, low: 0 },
  latest_critical: [
    {
      uuid: "c1",
      unit_code: "17/06/01/003",
      unit_name: "Dagwaje Pri. School",
      lga_name: "Dutse",
      category: "ballot_snatching",
      severity: "critical",
      description: "Box taken",
      ongoing: true,
      server_time: "2027-03-06T10:00:00Z",
      status: "open",
      assignee: null,
      agent: { name: "Musa Ibrahim", phone: "+2348031234567" },
    },
  ],
  conflicts: 3,
  set_aside: 4,
};

let overviewCalls = 0;
let expire = false;
let noSpreadRule = false;
let noDay = false;

function stub() {
  overviewCalls = 0;
  const routes = signInAs("principal");
  stubFetch([
    ...(noDay
      ? ([
          [
            "/api/room/day",
            () => json({ day: null, races: [], our_party: "PDP" }),
          ],
          [
            "/api/room/overview",
            () => json({ detail: "No election day yet" }, 404),
          ],
        ] as [string, () => Response][])
      : []),
    ...routes,
    [
      "/api/parties",
      () =>
        json({
          parties: [
            { code: "PDP", color: "#3E8A55" },
            { code: "APC", color: "#2F6EA6" },
          ],
        }),
    ],
    [
      "/api/room/overview",
      () => {
        overviewCalls += 1;
        return expire && overviewCalls > 1
          ? json({ detail: "expired" }, 401)
          : json(noSpreadRule ? { ...OVERVIEW, lga_rule: null } : OVERVIEW);
      },
    ],
  ]);
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
  expire = false;
  noSpreadRule = false;
  noDay = false;
});

describe("PrincipalView", () => {
  it("principal shows unofficial label, coverage beside totals, and no phone numbers", async () => {
    stub();
    const { container } = render(<PrincipalView />);
    await settle(6);
    expect(
      screen.getByText("PDP agent reports — unofficial"),
    ).toBeInTheDocument();
    const board = screen.getByRole("list", { name: "Leader board" });
    const rows = within(board).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("PDP");
    expect(rows[0]).toHaveTextContent("95,000");
    expect(rows[0]).toHaveTextContent("43.2%");
    expect(rows[1]).toHaveTextContent("APC");
    expect(rows[2]).toHaveTextContent("NNPP");
    // Each party's logo sits beside its name; a party without one keeps its colour.
    expect(rows[0]!.querySelector("img")?.getAttribute("src")).toBe(
      "/parties/pdp.png",
    );
    expect(rows[1]!.querySelector("img")?.getAttribute("src")).toBe(
      "/parties/apc.png",
    );
    expect(rows[2]!.querySelector("[data-party-swatch]")).not.toBeNull();
    expect(
      screen.getAllByText(/20\.0% of PUs reported/).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("46.0%")).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "25% in two-thirds of LGAs" }),
    ).toHaveTextContent("needs 18");
    expect(
      screen.getByRole("region", { name: "Critical incidents open" }),
    ).toHaveTextContent("2");
    expect(
      screen.getByRole("region", { name: "Critical incidents open" }),
    ).toHaveTextContent("Dagwaje Pri. School");
    expect(container.textContent).toMatch(/Conflicting results\s*3/);
    expect(container.textContent).toMatch(/Set aside for review\s*4/);
    expect(container.textContent).not.toMatch(/\+234|08031234567|Musa Ibrahim/);
    expect(container.querySelector('a[href^="tel:"]')).toBeNull();
    expect(container.querySelector('a[href^="/room/units"]')).toBeNull();
  });

  it("draws each party's share as a bar sized to its share of valid votes", async () => {
    stub();
    render(<PrincipalView />);
    await settle(6);
    const rows = within(
      screen.getByRole("list", { name: "Leader board" }),
    ).getAllByRole("listitem");
    const width = (row: HTMLElement) =>
      (row.querySelector("[data-share-bar] > span") as HTMLElement).style.width;
    // PDP 95,000 of 220,000 valid; APC 100,000; NNPP 25,000.
    expect(parseFloat(width(rows[0]!))).toBeCloseTo(43.18, 1);
    expect(parseFloat(width(rows[1]!))).toBeCloseTo(45.45, 1);
    expect(parseFloat(width(rows[2]!))).toBeCloseTo(11.36, 1);
  });

  it("says no election day is set up instead of loading forever", async () => {
    noDay = true;
    stub();
    render(<PrincipalView />);
    await settle(6);
    expect(
      screen.getByText(/No election day has been set up yet/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("status", { name: /Loading the Principal view/ }),
    ).toBeNull();
  });

  it("LGA tooltip shows reported share, leader and turnout, without incident detail", async () => {
    stub();
    render(<PrincipalView />);
    await settle(6);
    const map = screen.getByRole("group", { name: /Jigawa map/ });
    fireEvent.mouseMove(within(map).getByRole("button", { name: /^Dutse/ }), {
      clientX: 5,
      clientY: 5,
    });
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("PUs reported");
    expect(tip).toHaveTextContent("Leading:");
    expect(tip).toHaveTextContent("Turnout");
    expect(tip).not.toHaveTextContent("Open incidents");
  });

  it("shows no 18-of-27 tracker for a race without the spread rule", async () => {
    noSpreadRule = true;
    stub();
    render(<PrincipalView />);
    await settle(6);
    expect(
      screen.getByRole("list", { name: "Leader board" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "25% in two-thirds of LGAs" }),
    ).toBeNull();
    expect(screen.queryByText(/needs 18/)).toBeNull();
  });

  it("principal keeps figures and shows sign-in bar on 401", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    expire = true;
    stub();
    render(<PrincipalView />);
    await settle(6);
    expect(screen.getAllByText("95,000").length).toBeGreaterThan(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    await settle(3);
    expect(screen.getAllByText("95,000").length).toBeGreaterThan(0);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Signed out — sign in again",
    );
  });
});
