import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RoomUnit, RoomUnitReport } from "../types";
import { UnitTimeline } from "../UnitTimeline";
import { DAY, json, RoomSession, settle, stubFetch } from "./room-test-utils";

function report(
  id: number,
  over: Partial<RoomUnitReport> = {},
): RoomUnitReport {
  return {
    id,
    uuid: `u${id}`,
    type: "checkin",
    race_id: null,
    server_time: "2027-03-06T08:00:00Z",
    device_time: "2027-03-06T07:59:00Z",
    payload: {},
    flags: [],
    supersedes_uuid: null,
    superseded: false,
    counted: false,
    quarantine_reason: null,
    is_rehearsal: false,
    entered_by_proxy: false,
    review: null,
    incident: null,
    actions: [],
    evidence: [],
    ...over,
  };
}

function unit(reports: RoomUnitReport[]): RoomUnit {
  return {
    day: DAY,
    unit: {
      code: "17/06/01/003",
      level: "pu",
      name: "Dagwaje Pri. School",
      lga_name: "Dutse",
      ward_name: "Chamo",
      lat: 11.9,
      lon: 9.38,
    },
    coverage: { status: "result_in", stage: "result_in", silent: false },
    reports,
    watermark: "w",
  };
}

const FIGURES = {
  registered: 1000,
  accredited: 410,
  rejected: 10,
  total_valid: 400,
  total_used: 410,
  votes: { PDP: 300, APC: 100 },
};

afterEach(() => vi.unstubAllGlobals());

async function show(body: RoomUnit) {
  stubFetch([["/api/room/units/17/06/01/003", () => json(body)]]);
  render(
    <RoomSession>
      <UnitTimeline code="17/06/01/003" />
    </RoomSession>,
  );
  await settle();
}

describe("UnitTimeline", () => {
  it("timeline marks superseded versions and set-aside reports", async () => {
    await show(
      unit([
        report(1, {
          type: "result",
          race_id: 1,
          payload: FIGURES,
          superseded: true,
        }),
        report(2, {
          type: "result",
          race_id: 1,
          payload: { ...FIGURES, votes: { PDP: 310, APC: 90 } },
          supersedes_uuid: "u1",
          counted: true,
          flags: ["party_sum_mismatch", "far_from_unit"],
        }),
        report(3, { quarantine_reason: "other_day" }),
      ]),
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Dagwaje Pri. School",
    );
    const items = within(
      screen.getByRole("list", { name: "Reports at this unit" }),
    ).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Superseded");
    expect(items[0]).not.toHaveTextContent("Counted");
    expect(items[1]).toHaveTextContent("Correction");
    expect(items[1]).toHaveTextContent("Counted");
    expect(items[1]).toHaveTextContent("310");
    expect(
      items[1]!.querySelector("img[src='/parties/pdp.png']"),
    ).not.toBeNull();
    expect(items[1]).toHaveTextContent(
      "Checks raised: Party votes do not add up to total valid votes; Far from the polling unit location",
    );
    expect(items[2]).toHaveTextContent("Set aside");
    expect(items[2]).toHaveTextContent(/different election day/);
    const irev = screen.getByRole("link", { name: /IReV/ });
    expect(irev.getAttribute("href")).toMatch(
      /^https:\/\/www\.inecelectionresults\.ng/,
    );
    expect(irev.parentElement).toHaveTextContent("17/06/01/003");
  });

  it("shows agent phone only when present", async () => {
    await show(
      unit([
        report(1, { agent: { name: "Musa Ibrahim", phone: "+2348031234567" } }),
        report(2),
      ]),
    );
    const items = within(
      screen.getByRole("list", { name: "Reports at this unit" }),
    ).getAllByRole("listitem");
    const tel = within(items[0]!).getByRole("link", { name: "+2348031234567" });
    expect(tel.getAttribute("href")).toBe("tel:+2348031234567");
    expect(items[0]).toHaveTextContent("Musa Ibrahim");
    expect(within(items[1]!).queryByRole("link", { name: /\+234/ })).toBeNull();
  });

  it("shows device time when far off", async () => {
    await show(
      unit([
        report(1, { device_time: "2027-03-06T07:30:00Z" }),
        report(2, {
          server_time: "2027-03-06T09:00:00Z",
          device_time: "2027-03-06T08:58:00Z",
        }),
      ]),
    );
    const items = within(
      screen.getByRole("list", { name: "Reports at this unit" }),
    ).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent(/Phone clock said 08:30 WAT/);
    expect(items[1]).not.toHaveTextContent(/Phone clock/);
  });

  it("shows evidence with its SHA-256", async () => {
    const sha = "a".repeat(64);
    URL.createObjectURL = vi.fn(() => "blob:photo");
    await show(
      unit([
        report(1, {
          type: "result",
          evidence: [
            {
              uuid: "e1",
              kind: "ec8a",
              variant: "full",
              content_type: "image/jpeg",
              size_bytes: 2048,
              sha256: sha,
              capture_time: null,
              server_time: "2027-03-06T08:00:00Z",
            },
          ],
        }),
      ]),
    );
    expect(screen.getByText(sha)).toBeInTheDocument();
  });
});
