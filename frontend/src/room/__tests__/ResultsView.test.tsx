import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/room/results",
  useSearchParams: () => new URLSearchParams("race_id=2"),
}));

import { LgaRuleTracker } from "../LgaRuleTracker";
import { PartyBar, ResultsView } from "../ResultsView";
import { RoomShell } from "../RoomShell";
import type { LgaRuleRow, RoomTotals } from "../types";
import { DAY, json, settle, signInAs, stubFetch } from "./room-test-utils";

function totals(
  reported: number,
  expected: number,
  votes: Record<string, number> = {},
): RoomTotals {
  const valid = Object.values(votes).reduce((a, b) => a + b, 0);
  const leader = valid
    ? Object.entries(votes).sort((a, b) => b[1] - a[1])[0]![0]
    : null;
  return {
    pus_reported: reported,
    pus_expected: expected,
    reported_share: expected ? reported / expected : null,
    registered: valid ? valid * 2 : 0,
    accredited: valid,
    rejected: 0,
    total_valid: valid,
    total_used: valid,
    votes,
    turnout: valid ? 0.5 : null,
    leader,
    our_share: valid ? (votes.PDP ?? 0) / valid : null,
  };
}

const RACES = [
  {
    id: 1,
    name: "Jigawa Governorship",
    office: "governorship",
    scope_label: "Jigawa State",
    pus_expected: 405,
  },
  {
    id: 2,
    name: "House of Assembly — Dutse",
    office: "state_assembly",
    scope_label: "Dutse",
    pus_expected: 267,
  },
];

function results(url: string) {
  const q = new URL(url, "http://x").searchParams;
  const level = q.get("level") ?? "state";
  const race = { ...RACES.find((r) => String(r.id) === q.get("race_id"))! };
  const base = { day: DAY, race, level, our_party: "PDP" };
  if (level === "state") {
    return json({
      ...base,
      code: "17",
      name: "Jigawa",
      totals: totals(2, 267, { PDP: 600, APC: 300 }),
      children: [
        {
          code: "17/06",
          slug: "dutse",
          name: "Dutse",
          totals: totals(2, 267, { PDP: 600, APC: 300 }),
        },
        {
          code: "17/11",
          slug: "hadejia",
          name: "Hadejia",
          totals: totals(0, 0),
        },
      ],
    });
  }
  if (level === "lga") {
    return json({
      ...base,
      code: "17/06",
      slug: "dutse",
      name: "Dutse",
      totals: totals(2, 267, { PDP: 600, APC: 300 }),
      children: [
        {
          code: "17/06/01",
          slug: "chamo",
          name: "Chamo",
          totals: totals(2, 12, { PDP: 600, APC: 300 }),
        },
      ],
    });
  }
  return json({
    ...base,
    code: "17/06/01",
    name: "Chamo",
    lga: { code: "17/06", name: "Dutse" },
    totals: totals(2, 12, { PDP: 600, APC: 300 }),
    pus: [
      {
        code: "17/06/01/003",
        name: "Dagwaje Pri. School",
        figures: {
          registered: 1000,
          accredited: 410,
          rejected: 10,
          total_valid: 400,
          total_used: 410,
          votes: { PDP: 300, APC: 100 },
        },
        state: "conflict",
        report_uuid: "u1",
        flags: ["party_sum_mismatch"],
        coverage: "result_in",
      },
      {
        code: "17/06/01/004",
        name: "Gida Dubu",
        figures: null,
        state: null,
        report_uuid: null,
        flags: [],
        coverage: "none",
      },
    ],
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("ResultsView", () => {
  it("LGA map shows its wards with tooltips; clicking a ward opens it", async () => {
    const routes = signInAs("desk");
    routes[1] = [
      "/api/room/day",
      () => json({ day: DAY, races: RACES, our_party: "PDP" }),
    ];
    const calls = stubFetch([
      ...routes,
      ["/api/room/results", results],
      ["/api/parties", () => json({ parties: [] })],
    ]);
    render(
      <RoomShell>
        <ResultsView />
      </RoomShell>,
    );
    await settle(5);
    const table = screen.getByRole("table", { name: "Results by LGA" });
    fireEvent.click(within(table).getByRole("button", { name: "Dutse" }));
    await settle(6);
    const map = screen.getByRole("group", { name: /Jigawa map/ });
    const ward = within(map).getByRole("button", { name: /^Abaya ward/ });
    fireEvent.mouseMove(ward, { clientX: 5, clientY: 5 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("Abaya ward");
    expect(screen.getByRole("tooltip")).toHaveTextContent("PUs reported");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Leading: PDP");
    fireEvent.click(ward);
    await settle(4);
    expect(calls.some((u) => u.includes("level=ward&code=17%2F06%2F01"))).toBe(
      true,
    );
  });

  it("drills from state to LGA to ward to PU and keeps race", async () => {
    const routes = signInAs("desk");
    routes[1] = [
      "/api/room/day",
      () => json({ day: DAY, races: RACES, our_party: "PDP" }),
    ];
    const calls = stubFetch([
      ...routes,
      ["/api/room/results", results],
      ["/api/parties", () => json({ parties: [] })],
    ]);
    render(
      <RoomShell>
        <ResultsView />
      </RoomShell>,
    );
    await settle(5);
    expect(
      calls.some((u) => u.includes("/api/room/results?race_id=2&level=state")),
    ).toBe(true);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(
      "Jigawa",
    );
    expect(screen.getAllByText(/0\.7% of PUs reported/).length).toBeGreaterThan(
      0,
    );
    const table = screen.getByRole("table", { name: "Results by LGA" });
    const hadejia = within(table).getByRole("row", { name: /Hadejia/ });
    expect(hadejia).toHaveTextContent("—");
    expect(hadejia.querySelector("[data-share-bar]")).toBeNull();
    const dutse = within(table).getByRole("row", { name: /Dutse/ });
    expect(dutse.querySelector("img[src^='/parties/']")).not.toBeNull();
    expect(dutse.querySelector("[data-share-bar]")).not.toBeNull();

    fireEvent.click(within(table).getByRole("button", { name: "Dutse" }));
    await settle(4);
    expect(
      calls.some((u) => u.includes("race_id=2&level=lga&code=17%2F06")),
    ).toBe(true);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(
      "Dutse",
    );

    fireEvent.click(
      within(screen.getByRole("table", { name: "Results by ward" })).getByRole(
        "button",
        { name: "Chamo" },
      ),
    );
    await settle(4);
    expect(
      calls.some((u) => u.includes("race_id=2&level=ward&code=17%2F06%2F01")),
    ).toBe(true);
    const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(nav).toHaveTextContent("Jigawa");
    expect(nav).toHaveTextContent("Dutse");
    expect(nav).toHaveTextContent("Chamo");

    const pus = screen.getByRole("table", { name: "Results by polling unit" });
    const row = within(pus).getByRole("row", { name: /Dagwaje/ });
    expect(row).toHaveTextContent("Conflict");
    expect(row).toHaveTextContent(
      "Party votes do not add up to total valid votes",
    );
    expect(within(row).getByRole("link").getAttribute("href")).toBe(
      "/room/units/17/06/01/003",
    );
    expect(
      within(pus).getByRole("row", { name: /Gida Dubu/ }),
    ).toHaveTextContent("No result yet");

    fireEvent.click(within(nav).getByRole("button", { name: "Jigawa" }));
    await settle(4);
    expect(
      screen.getByRole("table", { name: "Results by LGA" }),
    ).toBeInTheDocument();
    expect(new URL(window.location.href).searchParams.get("race_id")).toBe("2");
  });
});

describe("LgaRuleTracker", () => {
  it("shows a dash, not 0, before any LGA has results", () => {
    const rows: LgaRuleRow[] = Array.from({ length: 27 }, (_, i) => ({
      lga_slug: `lga-${i}`,
      share: null,
      met: null,
      provisional: false,
    }));
    render(
      <LgaRuleTracker
        party="PDP"
        lgaNames={{}}
        rule={{
          rows,
          met_count: 0,
          provisional_met_count: 0,
          needed: 18,
          total_lgas: 27,
        }}
      />,
    );
    const region = screen.getByRole("region", {
      name: "25% in two-thirds of LGAs",
    });
    expect(region).toHaveTextContent("PDP ≥ 25% in — of 27 LGAs · needs 18");
    expect(region).not.toHaveTextContent(/in 0 of 27/);
  });

  it("tracker counts met and provisional separately and shows needs 18", () => {
    const names: Record<string, string> = {};
    const rows: LgaRuleRow[] = Array.from({ length: 27 }, (_, i) => {
      const slug = `lga-${i}`;
      names[slug] = `LGA ${i}`;
      if (i < 10)
        return { lga_slug: slug, share: 0.4, met: true, provisional: false };
      if (i < 13)
        return { lga_slug: slug, share: 0.3, met: true, provisional: true };
      if (i < 20)
        return { lga_slug: slug, share: 0.1, met: false, provisional: false };
      return { lga_slug: slug, share: null, met: null, provisional: false };
    });
    render(
      <LgaRuleTracker
        party="PDP"
        lgaNames={names}
        rule={{
          rows,
          met_count: 10,
          provisional_met_count: 3,
          needed: 18,
          total_lgas: 27,
        }}
      />,
    );
    const tracker = screen.getByRole("region", {
      name: "25% in two-thirds of LGAs",
    });
    expect(tracker).toHaveTextContent("PDP ≥ 25% in 10 of 27 LGAs · needs 18");
    expect(tracker).toHaveTextContent("+3 provisional");
    const cells = within(tracker).getAllByRole("listitem");
    expect(cells).toHaveLength(27);
    const states = cells.map((c) => c.getAttribute("data-state"));
    expect(states.filter((s) => s === "met")).toHaveLength(10);
    expect(states.filter((s) => s === "provisional")).toHaveLength(3);
    expect(states.filter((s) => s === "not-met")).toHaveLength(7);
    expect(states.filter((s) => s === "no-reports")).toHaveLength(7);
    expect(cells[0]).toHaveAccessibleName(/LGA 0: 40\.0%, met/);
  });
});

describe("PartyBar", () => {
  it("lists each party with its logo", () => {
    const { container } = render(
      <PartyBar
        colours={{ PDP: "#3E8A55", APC: "#2F6EA6" }}
        totals={{
          pus_reported: 2,
          pus_expected: 10,
          reported_share: 0.2,
          registered: 900,
          accredited: 500,
          rejected: 10,
          total_valid: 490,
          total_used: 500,
          votes: { PDP: 300, APC: 190 },
          turnout: 0.55,
          leader: "PDP",
          our_share: 300 / 490,
        }}
      />,
    );
    const items = container.querySelectorAll("li");
    expect(items[0]!.querySelector("img")?.getAttribute("src")).toBe(
      "/parties/pdp.png",
    );
    expect(items[1]!.querySelector("img")?.getAttribute("src")).toBe(
      "/parties/apc.png",
    );
  });

  it("ranks parties in a list with votes, share and a bar each", () => {
    render(
      <PartyBar
        colours={{ PDP: "#3E8A55", APC: "#2F6EA6" }}
        totals={{
          pus_reported: 2,
          pus_expected: 10,
          reported_share: 0.2,
          registered: 900,
          accredited: 500,
          rejected: 10,
          total_valid: 490,
          total_used: 500,
          votes: { APC: 190, PDP: 300 },
          turnout: 0.55,
          leader: "PDP",
          our_share: 300 / 490,
        }}
      />,
    );
    const rows = within(
      screen.getByRole("list", { name: "Votes by party" }),
    ).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(/PDP\s*300\s*61\.2%/);
    expect(rows[1]).toHaveTextContent(/APC\s*190\s*38\.8%/);
    const bar = rows[1]!.querySelector(
      "[data-share-bar] > span",
    ) as HTMLElement;
    expect(parseFloat(bar.style.width)).toBeCloseTo(38.78, 1);
  });
});
