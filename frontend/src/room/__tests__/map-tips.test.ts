import { describe, expect, it } from "vitest";
import { areaTip, coverageTip, statusCountsByWard } from "../map-tips";
import type { RoomTotals } from "../types";

function totals(over: Partial<RoomTotals> = {}): RoomTotals {
  return {
    pus_reported: 0,
    pus_expected: 160,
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

describe("areaTip", () => {
  it("shows dashes, never 0%, before anything is reported", () => {
    expect(areaTip(totals(), "PDP", 0)).toEqual([
      "0 of 160 PUs reported (—%)",
      "Leading: —",
      "Turnout —",
      "Open incidents: 0",
    ]);
  });

  it("gives reported share, the top two parties, turnout and incidents", () => {
    const t = totals({
      pus_reported: 41,
      reported_share: 41 / 160,
      total_valid: 1000,
      votes: { PDP: 460, APC: 410, SDP: 130 },
      leader: "PDP",
      our_share: 0.46,
      turnout: 0.48,
    });
    expect(areaTip(t, "PDP", 2)).toEqual([
      "41 of 160 PUs reported (25.6%)",
      "Leading: PDP 46.0% · APC 41.0%",
      "Turnout 48.0%",
      "Open incidents: 2",
    ]);
  });

  it("always shows our party, even when it is third", () => {
    const t = totals({
      pus_reported: 10,
      reported_share: 10 / 160,
      total_valid: 1000,
      votes: { APC: 500, SDP: 300, PDP: 200 },
      leader: "APC",
      our_share: 0.2,
      turnout: 0.4,
    });
    expect(areaTip(t, "PDP", undefined)[1]).toBe(
      "Leading: APC 50.0% · SDP 30.0% · PDP 20.0%",
    );
    expect(areaTip(t, "PDP", undefined)[3]).toBe("Open incidents: —");
  });

  it("leaves the incidents line out where the screen does not show incidents", () => {
    expect(areaTip(totals(), "PDP", null)).toHaveLength(3);
  });

  it("says when an area has no polling units in the race", () => {
    expect(areaTip(undefined, "PDP", 0)).toEqual([
      "No polling units in this race",
    ]);
    expect(areaTip(totals({ pus_expected: 0 }), "PDP", 0)).toEqual([
      "No polling units in this race",
    ]);
  });
});

describe("coverageTip", () => {
  it("counts units at each stage, with dashes for an area we know nothing about", () => {
    expect(
      coverageTip({
        total: 160,
        result_in: 12,
        closed: 3,
        opened: 40,
        checked_in: 30,
        none: 70,
        silent: 4,
        incident: 1,
      }),
    ).toEqual([
      "160 polling units",
      "Results in 12 · Closed 3 · Opened 40",
      "Checked in 30 · No report 70",
      "Silent 4 · Open incidents 1",
    ]);
    expect(coverageTip(undefined)).toEqual(["No polling units"]);
  });

  it("groups unit statuses by ward", () => {
    const byWard = statusCountsByWard([
      ["17/06/01/001", "result_in"],
      ["17/06/01/002", "none"],
      ["17/06/02/001", "incident"],
    ]);
    expect(byWard.get("17/06/01")).toEqual({ total: 2, result_in: 1, none: 1 });
    expect(byWard.get("17/06/02")).toEqual({ total: 1, incident: 1 });
  });
});
