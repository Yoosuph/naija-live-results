import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoverageView } from "../CoverageView";
import { STATUS_COLOURS } from "../JigawaMap";
import type { RoomCoverage } from "../types";
import { DAY, json, RoomSession, settle, stubFetch } from "./room-test-utils";

const COVERAGE: RoomCoverage = {
  day: DAY,
  lgas: [
    { slug: "dutse", code: "17/06", name: "Dutse" },
    { slug: "hadejia", code: "17/11", name: "Hadejia" },
  ],
  units: [
    ["17/06/01/001", "result_in", "result_in", false, null],
    ["17/06/01/002", "silent", "none", true, null],
    ["17/06/01/003", "checked_in", "checked_in", false, null],
    ["17/06/01/004", "incident", "opened", false, "critical"],
  ],
  stages: ["none", "checked_in", "opened", "closed", "result_in"],
  by_lga: {
    dutse: {
      none: 250,
      checked_in: 10,
      opened: 4,
      closed: 0,
      result_in: 3,
      silent: 40,
      incident: 1,
      total: 267,
    },
    hadejia: {
      none: 130,
      checked_in: 8,
      opened: 0,
      closed: 0,
      result_in: 0,
      silent: 2,
      incident: 0,
      total: 138,
    },
  },
  watermark: "w",
};

beforeEach(() => {
  stubFetch([
    ["/api/room/coverage", () => json(COVERAGE)],
    [
      "/api/room/agents-away",
      () =>
        json({
          far_metres: 1000,
          watermark: "w",
          agents: [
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
          ],
        }),
    ],
  ]);
});
afterEach(() => vi.unstubAllGlobals());

function renderCoverage() {
  return render(
    <RoomSession>
      <CoverageView />
    </RoomSession>,
  );
}

describe("CoverageView", () => {
  it("shows per-LGA counts and sorts by a column", async () => {
    renderCoverage();
    await settle();
    const table = screen.getByRole("table", { name: "Coverage by LGA" });
    const rows = () => within(table).getAllByRole("row").slice(1);
    expect(rows()[0]).toHaveTextContent("Dutse");
    expect(rows()[0]).toHaveTextContent("250");
    fireEvent.click(
      within(table).getByRole("button", { name: /Not checked in/ }),
    );
    expect(rows()[0]).toHaveTextContent("Dutse");
    fireEvent.click(
      within(table).getByRole("button", { name: /Not checked in/ }),
    );
    expect(rows()[0]).toHaveTextContent("Hadejia");
    fireEvent.click(within(table).getByRole("button", { name: /Silent/ }));
    expect(
      within(table).getByRole("columnheader", { name: /Silent/ }),
    ).toHaveAttribute("aria-sort");
  });

  it("filter chips hide other statuses", async () => {
    const { container } = renderCoverage();
    await settle(6);
    expect(
      container.querySelectorAll("path[data-dot-colour]").length,
    ).toBeGreaterThan(1);
    fireEvent.click(screen.getByRole("button", { name: /^Silent/ }));
    const groups = [...container.querySelectorAll("path[data-dot-colour]")].map(
      (g) => g.getAttribute("data-dot-colour"),
    );
    expect(groups).toEqual([STATUS_COLOURS.silent]);
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(
      container.querySelectorAll("path[data-dot-colour]").length,
    ).toBeGreaterThan(1);
  });

  it("lists silent units first when an LGA is selected", async () => {
    renderCoverage();
    await settle(6);
    fireEvent.click(screen.getByRole("button", { name: "Show Dutse" }));
    await settle();
    const list = screen.getByRole("list", { name: "Polling units in Dutse" });
    const items = within(list).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("17/06/01/002");
    expect(items[0]).toHaveTextContent("Silent");
    expect(items[1]).toHaveTextContent("17/06/01/004");
    expect(within(items[0]!).getByRole("link").getAttribute("href")).toBe(
      "/room/units/17/06/01/002",
    );
    expect(
      screen.getByRole("group", { name: /Jigawa map/ }).querySelector("svg"),
    ).toHaveAttribute("data-focus", "dutse");
  });

  it("LGA and ward tooltips count units at each stage; a selected LGA shows its wards", async () => {
    renderCoverage();
    await settle(6);
    const map = screen.getByRole("group", { name: /Jigawa map/ });
    fireEvent.mouseMove(within(map).getByRole("button", { name: /^Dutse/ }), {
      clientX: 5,
      clientY: 5,
    });
    expect(screen.getByRole("tooltip")).toHaveTextContent("267 polling units");
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "Silent 40 · Open incidents 1",
    );

    fireEvent.click(screen.getByRole("button", { name: "Show Dutse" }));
    await settle(4);
    const abaya = within(map).getByRole("button", { name: /^Abaya ward/ });
    fireEvent.mouseMove(abaya, { clientX: 5, clientY: 5 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("4 polling units");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Results in 1");
  });

  it("lists agents whose latest report came from far away from their unit", async () => {
    renderCoverage();
    await settle();
    const table = screen.getByRole("table", {
      name: "Agents away from their unit",
    });
    const row = within(table).getAllByRole("row")[1]!;
    expect(row).toHaveTextContent("Far Agent");
    expect(row).toHaveTextContent("Dagwaje Pri. Sch.");
    expect(row).toHaveTextContent("Dutse");
    expect(row).toHaveTextContent("5.0 km");
    expect(row).toHaveTextContent("Check-in");
    expect(
      within(row).getByRole("link", { name: "Dagwaje Pri. Sch." }),
    ).toHaveAttribute("href", "/room/units/17/06/01/003");
  });
});
