import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/room/incidents" }));

import { CriticalBanner } from "../CriticalBanner";
import { IncidentsView } from "../IncidentsView";
import { ReviewBar } from "../ReviewBar";
import { RoomShell } from "../RoomShell";
import type { RoomIncident, RoomIncidentItem, RoomUnitReport } from "../types";
import {
  json,
  RoomSession,
  settle,
  signInAs,
  stubFetch,
} from "./room-test-utils";

function incident(
  uuid: string,
  severity: RoomIncident["severity"],
  time: string,
  extra: Partial<RoomIncidentItem> = {},
) {
  return {
    uuid,
    unit_code: "17/06/01/003",
    unit_name: `Unit ${uuid}`,
    lga_name: "Dutse",
    category: "ballot_snatching",
    severity,
    description: `What happened at ${uuid}`,
    ongoing: true,
    server_time: time,
    status: "open" as const,
    assignee: null,
    actions: [],
    ...extra,
  };
}

const ITEMS = [
  incident("m1", "medium", "2027-03-06T10:00:00Z", {
    set_aside: true,
    lga_name: "Kazaure",
  }),
  incident("c1", "critical", "2027-03-06T09:00:00Z"),
  incident("c2", "critical", "2027-03-06T09:30:00Z", {
    status: "acknowledged",
    actions: [
      {
        id: 1,
        report_uuid: "c2",
        kind: "incident",
        action: "acknowledge",
        assignee: null,
        note: "On it",
        actor: "desk",
        actor_role: "desk",
        created_at: "2027-03-06T09:31:00Z",
      },
    ],
  }),
];

const posts: { url: string; body: unknown }[] = [];

function stubRoom(role: string, critical = 2, unacknowledged = critical) {
  posts.length = 0;
  const routes = signInAs(role);
  stubFetch([
    ...routes,
    ["/api/room/incidents?", () => json({ items: ITEMS, watermark: "w" })],
    [
      "/api/room/overview",
      () =>
        json({
          incidents_open: { critical, high: 0, medium: 1, low: 0 },
          critical_unacknowledged: unacknowledged,
          latest_critical: critical
            ? [
                {
                  ...incident("c2", "critical", "2027-03-06T09:30:00Z"),
                  unit_name: "Gida Dubu",
                },
              ]
            : [],
        }),
    ],
  ]);
  const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
  const original = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts.push({ url, body: JSON.parse(String(init.body)) });
      return json({ id: 9 }, 201);
    }
    return original(url, init);
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

async function renderQueue(role: string) {
  stubRoom(role);
  render(
    <RoomShell>
      <IncidentsView />
    </RoomShell>,
  );
  await settle(5);
}

describe("IncidentsView", () => {
  it("sorts critical first", async () => {
    await renderQueue("desk");
    const cards = within(
      screen.getByRole("list", { name: "Incidents" }),
    ).getAllByRole("article");
    expect(cards.map((c) => c.getAttribute("data-uuid"))).toEqual([
      "c2",
      "c1",
      "m1",
    ]);
    expect(cards[0]).toHaveTextContent("ballot snatching");
    expect(cards[0]).toHaveTextContent("On it");
    expect(within(cards[0]!).getByText("critical")).toHaveStyle({
      backgroundColor: "#E0221E",
    });
  });

  it("marks an incident that is set aside for review", async () => {
    await renderQueue("desk");
    const cards = within(
      screen.getByRole("list", { name: "Incidents" }),
    ).getAllByRole("article");
    const setAside = cards.find((c) => c.getAttribute("data-uuid") === "m1")!;
    expect(setAside).toHaveTextContent(
      /Set aside — release it from the overview/,
    );
    const counted = cards.find((c) => c.getAttribute("data-uuid") === "c1")!;
    expect(counted).not.toHaveTextContent(/Set aside/);
  });

  it("principal sees no action buttons", async () => {
    await renderQueue("principal");
    const list = screen.getByRole("list", { name: "Incidents" });
    expect(within(list).getAllByRole("article")).toHaveLength(3);
    for (const name of [
      /Acknowledge/,
      /Assign/,
      /Escalate/,
      /Resolve/,
      /^Note/,
    ]) {
      expect(within(list).queryByRole("button", { name })).toBeNull();
    }
  });

  it("assign asks for a name", async () => {
    await renderQueue("desk");
    const card = screen.getAllByRole("article")[1]!;
    fireEvent.click(within(card).getByRole("button", { name: "Assign…" }));
    fireEvent.click(within(card).getByRole("button", { name: "Save" }));
    expect(posts).toHaveLength(0);
    expect(within(card).getByRole("alert")).toHaveTextContent(
      "Say who it is assigned to",
    );
    fireEvent.change(within(card).getByLabelText("Assign to"), {
      target: { value: "Ward coordinator Chamo" },
    });
    fireEvent.click(within(card).getByRole("button", { name: "Save" }));
    await settle();
    expect(posts).toEqual([
      {
        url: expect.stringContaining("/api/room/incidents/c1/actions"),
        body: { action: "assign", assignee: "Ward coordinator Chamo" },
      },
    ]);
  });

  it("escalation names the legal or security team", async () => {
    await renderQueue("desk");
    const card = screen.getAllByRole("article")[1]!;
    fireEvent.click(within(card).getByRole("button", { name: "Escalate…" }));
    fireEvent.change(within(card).getByLabelText("Escalate to"), {
      target: { value: "Security" },
    });
    fireEvent.change(within(card).getByLabelText("Note"), {
      target: { value: "Thugs still there" },
    });
    fireEvent.click(within(card).getByRole("button", { name: "Save" }));
    await settle();
    expect(posts[0]!.body).toEqual({
      action: "escalate",
      note: "Security: Thugs still there",
    });
  });

  it("filters by severity, with a count on each choice", async () => {
    await renderQueue("desk");
    const group = screen.getByRole("group", { name: "Severity" });
    expect(
      within(group).getByRole("button", { name: "All severities 3" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(group).getByRole("button", { name: "High 0" }),
    ).toBeDisabled();
    fireEvent.click(within(group).getByRole("button", { name: "Critical 2" }));
    const cards = within(
      screen.getByRole("list", { name: "Incidents" }),
    ).getAllByRole("article");
    expect(cards.map((c) => c.getAttribute("data-uuid"))).toEqual(["c2", "c1"]);
  });

  it("filters by LGA and says so when nothing matches", async () => {
    await renderQueue("desk");
    const lga = screen.getByLabelText("LGA");
    expect(
      within(lga)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["All LGAs", "Dutse (2)", "Kazaure (1)"]);
    fireEvent.change(lga, { target: { value: "Kazaure" } });
    expect(
      within(screen.getByRole("list", { name: "Incidents" }))
        .getAllByRole("article")
        .map((c) => c.getAttribute("data-uuid")),
    ).toEqual(["m1"]);
    fireEvent.click(screen.getByRole("button", { name: "Critical 2" }));
    expect(screen.queryByRole("list", { name: "Incidents" })).toBeNull();
    expect(
      screen.getByText("No incidents match these filters."),
    ).toBeInTheDocument();
  });

  it("filters open and all", async () => {
    await renderQueue("desk");
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    await settle();
    const calls = (
      globalThis.fetch as unknown as ReturnType<typeof vi.fn>
    ).mock.calls.map((c) => String(c[0]));
    expect(
      calls.some((u) => u.includes("/api/room/incidents?status=all")),
    ).toBe(true);
  });
});

describe("CriticalBanner", () => {
  it("stays loud while any critical incident is unacknowledged", async () => {
    stubRoom("desk", 2, 1);
    render(
      <RoomSession>
        <CriticalBanner />
      </RoomSession>,
    );
    await settle(5);
    const banner = screen.getByRole("region", { name: "Critical incidents" });
    expect(banner).toHaveTextContent("1 critical incident needs acknowledging");
    expect(banner).toHaveTextContent("2 open");
    expect(banner.getAttribute("data-tone")).toBe("alarm");
  });

  it("calms to a slim bar once the desk has picked up every critical incident", async () => {
    stubRoom("desk", 2, 0);
    render(
      <RoomSession>
        <CriticalBanner />
      </RoomSession>,
    );
    await settle(5);
    const banner = screen.getByRole("region", { name: "Critical incidents" });
    expect(banner).toHaveTextContent("2 critical incidents being handled");
    expect(banner).not.toHaveTextContent("need acknowledging");
    expect(banner.getAttribute("data-tone")).toBe("calm");
    expect(within(banner).getByRole("link").getAttribute("href")).toBe(
      "/room/incidents",
    );
  });

  it("critical banner shows on every room page and hides when none", async () => {
    stubRoom("principal", 2);
    const { unmount } = render(
      <RoomShell>
        <p>Any room page</p>
      </RoomShell>,
    );
    await settle(5);
    const banner = screen.getByRole("region", { name: "Critical incidents" });
    expect(banner).toHaveTextContent("2 critical incidents need acknowledging");
    expect(banner.getAttribute("data-tone")).toBe("alarm");
    expect(banner).toHaveTextContent("Gida Dubu");
    expect(banner).toHaveTextContent("Dutse");
    expect(within(banner).getByRole("link").getAttribute("href")).toBe(
      "/room/incidents",
    );
    expect(banner.className).toContain("notice-enter");
    unmount();

    stubRoom("principal", 0);
    render(
      <RoomSession>
        <CriticalBanner />
      </RoomSession>,
    );
    await settle(5);
    expect(
      screen.queryByRole("region", { name: "Critical incidents" }),
    ).toBeNull();
  });
});

describe("ReviewBar", () => {
  const setAside: RoomUnitReport = {
    id: 1,
    uuid: "r1",
    type: "result",
    race_id: 1,
    server_time: "2027-03-06T10:00:00Z",
    device_time: null,
    payload: {},
    flags: [],
    supersedes_uuid: null,
    superseded: false,
    counted: false,
    quarantine_reason: "other_day",
    is_rehearsal: false,
    entered_by_proxy: false,
    review: null,
    incident: null,
    actions: [],
    evidence: [],
  };

  it("release sends release action", async () => {
    stubRoom("desk");
    render(
      <RoomSession>
        <ReviewBar report={setAside} />
      </RoomSession>,
    );
    expect(screen.queryByRole("button", { name: "Verify" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Note for the desk log"), {
      target: { value: "Phone had the wrong day" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Release" }));
    await settle();
    expect(posts).toEqual([
      {
        url: expect.stringContaining("/api/room/reports/r1/review"),
        body: { action: "release", note: "Phone had the wrong day" },
      },
    ]);
  });

  it("offers verify, flag and reject on a counted result, not release", async () => {
    stubRoom("desk");
    render(
      <RoomSession>
        <ReviewBar
          report={{ ...setAside, quarantine_reason: null, counted: true }}
        />
      </RoomSession>,
    );
    expect(screen.queryByRole("button", { name: "Release" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    await settle();
    expect(posts[0]!.body).toEqual({ action: "reject" });
  });
});
