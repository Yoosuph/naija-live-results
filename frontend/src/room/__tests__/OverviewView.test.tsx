import { readFileSync } from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/room" }));

import {
  ADMIN_SESSION_TOKEN_KEY,
  ADMIN_SESSION_USER_KEY,
} from "@/lib/staff-session";
import { OverviewView } from "../OverviewView";
import { RoomShell } from "../RoomShell";
import type { RoomFeedItem, RoomOverview, RoomTotals } from "../types";

const PUBLIC = path.resolve(__dirname, "../../../public");

function totals(over: Partial<RoomTotals> = {}): RoomTotals {
  return {
    pus_reported: 0,
    pus_expected: 100,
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

const DAY = {
  slug: "gov-2027",
  name: "Governorship 2027",
  date: "2027-03-06",
  status: "live" as const,
};
const RACES = [
  {
    id: 2,
    name: "Jigawa State House of Assembly — Dutse",
    office: "state_assembly",
    scope_label: "Dutse",
    pus_expected: 40,
  },
  {
    id: 1,
    name: "Jigawa Governorship",
    office: "governorship",
    scope_label: "Jigawa State",
    pus_expected: 100,
  },
];

function overview(withResults: boolean, raceId = 1): RoomOverview {
  const dutse = withResults
    ? totals({
        pus_reported: 12,
        pus_expected: 60,
        reported_share: 0.2,
        registered: 6000,
        accredited: 3000,
        total_valid: 2900,
        votes: { PDP: 1700, APC: 1200 },
        turnout: 0.5,
        leader: "PDP",
        our_share: 1700 / 2900,
      })
    : totals({ pus_expected: 60 });
  const hadejia = withResults
    ? totals({
        pus_expected: 40,
        pus_reported: 4,
        reported_share: 0.1,
        votes: { APC: 900, PDP: 500 },
        total_valid: 1400,
        leader: "APC",
        our_share: 500 / 1400,
        registered: 2000,
        accredited: 1450,
        turnout: 0.725,
      })
    : totals({ pus_expected: 40 });
  return {
    day: DAY,
    race: RACES.find((r) => r.id === raceId) ?? null,
    our_party: "PDP",
    watermark: "w",
    lgas: [
      { slug: "dutse", code: "17/06", name: "Dutse" },
      { slug: "hadejia", code: "17/11", name: "Hadejia" },
    ],
    totals: withResults
      ? totals({
          pus_reported: 16,
          reported_share: 0.16,
          registered: 8000,
          accredited: 4450,
          total_valid: 4300,
          votes: { PDP: 2200, APC: 2100 },
          turnout: 4450 / 8000,
          leader: "PDP",
          our_share: 2200 / 4300,
        })
      : totals(),
    by_lga: { dutse, hadejia },
    lga_rule: {
      rows: [],
      met_count: 0,
      provisional_met_count: 0,
      needed: 2,
      total_lgas: 2,
    },
    coverage_counts: { none: 90, result_in: withResults ? 10 : 0 },
    incidents_open: {
      critical: withResults ? 1 : 0,
      high: 0,
      medium: 0,
      low: 0,
    },
    latest_critical: [],
    conflicts: withResults ? 2 : 0,
    set_aside: withResults ? 3 : 0,
  };
}

function feedItem(
  id: number,
  unit: string,
  extra: Partial<RoomFeedItem> = {},
): RoomFeedItem {
  return {
    id,
    uuid: `u${id}`,
    type: "checkin",
    level: "pu",
    unit_code: `17/06/01/00${id}`,
    unit_name: unit,
    lga_name: "Dutse",
    server_time: "2027-03-06T08:00:00Z",
    severity: null,
    quarantined: false,
    summary: null,
    ...extra,
  };
}

let calls: string[] = [];
let feedPages: RoomFeedItem[][] = [];
let withResults = true;

function respond(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  calls = [];
  feedPages = [
    [feedItem(2, "Kudai Pri. School"), feedItem(1, "Abaya Pri. Sch")],
  ];
  withResults = true;
  window.sessionStorage.setItem(ADMIN_SESSION_TOKEN_KEY, "tok");
  window.sessionStorage.setItem(
    ADMIN_SESSION_USER_KEY,
    JSON.stringify({ id: 1, username: "desk", role: "desk" }),
  );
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
          { status: 200 },
        );
      }
      if (url.endsWith("/api/auth/me"))
        return respond({ id: 1, username: "desk", role: "desk" });
      if (url.endsWith("/api/parties")) {
        return respond({
          note: "",
          parties: [
            {
              code: "PDP",
              name: "PDP",
              color: "#3E8A55",
              tint: "#D9EBDD",
              text_color: "#FFFFFF",
            },
            {
              code: "APC",
              name: "APC",
              color: "#2F6EA6",
              tint: "#D6E3F0",
              text_color: "#FFFFFF",
            },
          ],
        });
      }
      if (url.includes("/api/room/day"))
        return respond({ day: DAY, races: RACES, our_party: "PDP" });
      if (url.includes("/api/room/overview")) {
        const race = Number(
          new URL(url, "http://x").searchParams.get("race_id") ?? 1,
        );
        return respond(overview(withResults, race));
      }
      if (url.includes("/api/room/coverage")) {
        return respond({
          day: DAY,
          units: [["17/06/01/001", "result_in", "result", false, null]],
          stages: [],
          by_lga: {
            dutse: { incident: 1, total: 60 },
            hadejia: { incident: 0, total: 40 },
          },
          watermark: "w",
        });
      }
      if (url.includes("/api/room/results")) {
        return respond({
          day: DAY,
          race: RACES[1],
          level: "lga",
          our_party: "PDP",
          code: "17/06",
          slug: "dutse",
          name: "Dutse",
          totals: overview(withResults).by_lga.dutse,
          children: [
            {
              code: "17/06/01",
              slug: "abaya",
              name: "Abaya",
              totals: totals({
                pus_expected: 9,
                pus_reported: 2,
                reported_share: 2 / 9,
                total_valid: 500,
                votes: { APC: 300, PDP: 200 },
                leader: "APC",
                our_share: 0.4,
                turnout: 0.5,
              }),
            },
          ],
        });
      }
      if (url.includes("/api/room/agents-away")) {
        return respond({
          day: DAY,
          far_metres: 1000,
          agents: AGENTS_AWAY,
          watermark: "w",
        });
      }
      if (url.includes("/api/room/feed")) {
        const page = feedPages.length > 1 ? feedPages.shift()! : feedPages[0]!;
        return respond({ items: page, watermark: "w" });
      }
      return respond({});
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

async function settle(ms = 0) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const AGENTS_AWAY = [
  {
    agent_id: 7,
    name: "Far Agent",
    role: "pu",
    unit_code: "17/06/01/003",
    unit_name: "Dagwaje Pri. Sch.",
    lga_slug: "dutse",
    unit_lat: 11.91604,
    unit_lon: 9.38477,
    lat: 11.96104,
    lon: 9.38477,
    accuracy_m: 20,
    distance_m: 5004,
    report_type: "checkin",
    server_time: "2027-02-06T09:42:00Z",
  },
  {
    agent_id: 8,
    name: "Second Agent",
    role: "pu",
    unit_code: "17/12/01/001",
    unit_name: "Hadejia Unit",
    lga_slug: "hadejia",
    unit_lat: 12.45,
    unit_lon: 10.04,
    lat: 12.49,
    lon: 10.04,
    accuracy_m: 20,
    distance_m: 4400,
    report_type: "opening",
    server_time: "2027-02-06T09:50:00Z",
  },
];

function renderOverview(): ReturnType<typeof render> {
  const wrap = (node: ReactNode) => <RoomShell>{node}</RoomShell>;
  return render(wrap(<OverviewView />));
}

describe("OverviewView", () => {
  it("shows % of PUs reported beside every total", async () => {
    renderOverview();
    await settle();
    const headline = screen.getByRole("region", { name: "Headline" });
    expect(
      within(headline).getByText("PDP", { selector: "[data-stat='leader']" }),
    ).toBeInTheDocument();
    expect(
      within(headline).getAllByText(/16\.0% of PUs reported/).length,
    ).toBeGreaterThanOrEqual(3);
    expect(within(headline).getByText("2,200")).toBeInTheDocument();
    expect(
      headline.querySelector("img[src='/parties/pdp.png']"),
    ).not.toBeNull();
    expect(within(headline).getByText("51.2%")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "LGAs" });
    const dutse = within(table).getByRole("row", { name: /Dutse/ });
    expect(dutse).toHaveTextContent("12 / 60");
    expect(dutse).toHaveTextContent("20.0% of PUs reported");
  });

  it("LGA rows show the leader's logo and a PDP share bar", async () => {
    renderOverview();
    await settle();
    const table = screen.getByRole("table", { name: "LGAs" });
    const dutse = within(table).getByRole("row", { name: /Dutse/ });
    const hadejia = within(table).getByRole("row", { name: /Hadejia/ });
    expect(dutse.querySelector("img[src='/parties/pdp.png']")).not.toBeNull();
    expect(hadejia.querySelector("img[src='/parties/apc.png']")).not.toBeNull();
    const bar = (row: HTMLElement) =>
      row.querySelector("[data-share-bar] > span") as HTMLElement | null;
    expect(parseFloat(bar(dutse)!.style.width)).toBeCloseTo(58.62, 1);
    expect(parseFloat(bar(hadejia)!.style.width)).toBeCloseTo(35.71, 1);
  });

  it("shows — when no reports", async () => {
    withResults = false;
    renderOverview();
    await settle();
    const headline = screen.getByRole("region", { name: "Headline" });
    expect(
      within(headline).getByText("—", { selector: "[data-stat='leader']" }),
    ).toBeInTheDocument();
    expect(within(headline).queryByText(/0\.0%/)).toBeNull();
    expect(
      within(headline).getAllByText(/—% of PUs reported/).length,
    ).toBeGreaterThanOrEqual(1);
    const row = within(screen.getByRole("table", { name: "LGAs" })).getByRole(
      "row",
      { name: /Dutse/ },
    );
    expect(row).not.toHaveTextContent("0.0%");
    expect(row).toHaveTextContent("—");
    // No results: no share bar at all, never an empty bar that reads as 0%.
    expect(row.querySelector("[data-share-bar]")).toBeNull();
    expect(row.querySelector("img[src^='/parties/']")).toBeNull();
  });

  it("opens on the leader map once results are in, and toggles to coverage", async () => {
    renderOverview();
    await settle();
    const map = screen.getByRole("group", { name: /Jigawa map/ });
    const dutse = () => within(map).getByRole("button", { name: /^Dutse/ });
    expect(screen.getByRole("button", { name: "Leader" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(dutse().getAttribute("fill")).toBe("#3E8A55");
    expect(
      within(map)
        .getByRole("button", { name: /^Hadejia/ })
        .getAttribute("fill"),
    ).toBe("#2F6EA6");
    expect(
      within(map)
        .getByRole("button", { name: /^Ringim/ })
        .getAttribute("fill"),
    ).toBe("#CCCCCC");

    fireEvent.click(screen.getByRole("button", { name: "Coverage" }));
    expect(screen.getByRole("button", { name: "Coverage" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(dutse().getAttribute("fill")).not.toBe("#3E8A55");
  });

  it("opens on the coverage map before any result is in", async () => {
    withResults = false;
    renderOverview();
    await settle();
    expect(screen.getByRole("button", { name: "Coverage" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("hides polling-unit dots until asked, so LGA borders stay clear", async () => {
    renderOverview();
    await settle();
    await settle();
    const map = screen.getByRole("group", { name: /Jigawa map/ });
    expect(map.querySelector("[data-dot-colour]")).toBeNull();
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Show polling units" }),
    );
    await settle();
    expect(map.querySelector("[data-dot-colour]")).not.toBeNull();
  });

  it("LGA tooltip gives reported share, leader, turnout and open incidents", async () => {
    renderOverview();
    await settle();
    const map = screen.getByRole("group", { name: /Jigawa map/ });
    fireEvent.mouseMove(within(map).getByRole("button", { name: /^Dutse/ }), {
      clientX: 10,
      clientY: 10,
    });
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("12 of 60 PUs reported (20.0%)");
    expect(tip).toHaveTextContent("Leading: PDP 58.6% · APC 41.4%");
    expect(tip).toHaveTextContent("Turnout 50.0%");
    expect(tip).toHaveTextContent("Open incidents: 1");
  });

  it("clicking an LGA isolates it with its wards; back returns to Jigawa", async () => {
    renderOverview();
    await settle();
    const map = screen.getByRole("group", { name: /Jigawa map/ });
    fireEvent.click(within(map).getByRole("button", { name: /^Dutse/ }));
    await settle();
    await settle();
    expect(
      calls.some((u) => u.includes("/api/room/results?level=lga&code=17%2F06")),
    ).toBe(true);
    const abaya = within(map).getByRole("button", { name: /^Abaya ward/ });
    expect(abaya).toHaveAttribute("fill", "#2F6EA6");
    fireEvent.mouseMove(abaya, { clientX: 5, clientY: 5 });
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "2 of 9 PUs reported (22.2%)",
    );
    expect(map.querySelector("[data-dot-colour]")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Back to Jigawa" }));
    await settle();
    expect(
      within(map).queryByRole("button", { name: /^Abaya ward/ }),
    ).toBeNull();
  });

  it("new feed items appear at the top", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    feedPages = [
      [feedItem(2, "Kudai Pri. School"), feedItem(1, "Abaya Pri. Sch")],
      [
        feedItem(3, "Gida Dubu", {
          type: "incident",
          severity: "critical",
          quarantined: true,
        }),
        feedItem(2, "Kudai Pri. School"),
        feedItem(1, "Abaya Pri. Sch"),
      ],
    ];
    renderOverview();
    await settle();
    const feed = () => screen.getByRole("list", { name: "Live updates" });
    expect(within(feed()).getAllByRole("listitem")[0]).toHaveTextContent(
      "Kudai Pri. School",
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    await settle();
    const first = within(feed()).getAllByRole("listitem")[0]!;
    expect(first).toHaveTextContent("Gida Dubu");
    expect(first).toHaveTextContent(/critical/i);
    expect(first).toHaveTextContent("Set aside");
    expect(first).toHaveTextContent("WAT");
    expect(first.className).toContain("notice-enter");
    expect(within(first).getByRole("link").getAttribute("href")).toBe(
      "/room/units/17/06/01/003",
    );
  });

  it("race switcher changes the race_id polled", async () => {
    renderOverview();
    await settle();
    const switcher = screen.getByRole("combobox", { name: "Race" });
    expect((switcher as HTMLSelectElement).options[0]!.textContent).toMatch(
      /Governorship/,
    );
    fireEvent.change(switcher, { target: { value: "2" } });
    await settle();
    expect(calls.some((u) => u.includes("/api/room/overview?race_id=2"))).toBe(
      true,
    );
  });

  it("shows agents away from their unit, with a button to hide them", async () => {
    renderOverview();
    await settle();
    const map = screen.getByRole("group", { name: /Jigawa map/ });
    const far = within(map).getByRole("button", { name: /^Far Agent/ });
    expect(far.getAttribute("aria-label")).toContain("Dagwaje Pri. Sch.");
    expect(far.getAttribute("aria-label")).toContain("5.0 km from the unit");
    expect(
      within(map).getByRole("button", { name: /^Second Agent/ }),
    ).toBeInTheDocument();

    const hide = screen.getByRole("button", { name: "Hide agents (2)" });
    fireEvent.click(hide);
    expect(
      within(map).queryByRole("button", { name: /^Far Agent/ }),
    ).toBeNull();
    const show = screen.getByRole("button", { name: "Show agents (2)" });
    fireEvent.click(show);
    expect(
      within(map).getByRole("button", { name: /^Far Agent/ }),
    ).toBeInTheDocument();

    // Inside an LGA only its own agents show.
    fireEvent.click(within(map).getByRole("button", { name: /^Dutse/ }));
    await settle();
    expect(
      within(map).getByRole("button", { name: /^Far Agent/ }),
    ).toBeInTheDocument();
    expect(
      within(map).queryByRole("button", { name: /^Second Agent/ }),
    ).toBeNull();
  });

  it("never asks for agent positions when signed in below desk level", async () => {
    window.sessionStorage.setItem(
      ADMIN_SESSION_USER_KEY,
      JSON.stringify({ id: 2, username: "viewer", role: "viewer" }),
    );
    const desk = fetch;
    const asViewer = vi.fn(async (url: string) =>
      url.endsWith("/api/auth/me")
        ? new Response(
            JSON.stringify({ id: 2, username: "viewer", role: "viewer" }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            },
          )
        : desk(url),
    );
    vi.stubGlobal("fetch", asViewer);
    renderOverview();
    await settle();
    const urls = asViewer.mock.calls.map(([u]) => String(u));
    expect(urls.some((u) => u.includes("/api/room/agents-away"))).toBe(false);
    expect(screen.queryByRole("button", { name: /agents \(/ })).toBeNull();
  });
});
