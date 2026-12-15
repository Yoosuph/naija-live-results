import { describe, expect, it } from "vitest";
import { type FigureInput, resultFlags } from "../checks";

// Mirrors backend/tests/situation/test_checks.py so both sides flag sheets identically.
const BASE: FigureInput = {
  registered: 500,
  accredited: 300,
  rejected: 5,
  total_valid: 290,
  total_used: 295,
  votes: { PDP: 150, APC: 140 },
};
const withChanges = (changes: Partial<FigureInput>): FigureInput => ({ ...BASE, ...changes });

describe("resultFlags", () => {
  it("clean sheet has no flags", () => {
    expect(resultFlags(BASE)).toEqual([]);
  });

  it("over-voting", () => {
    const flags = resultFlags(withChanges({ total_used: 310, rejected: 20 }));
    expect(flags).toContain("over_voting");
    expect(flags).not.toContain("total_mismatch");
  });

  it("accredited above register is also high turnout", () => {
    expect(resultFlags(withChanges({ accredited: 520 }))).toEqual([
      "accredited_exceeds_registered",
      "high_turnout",
    ]);
  });

  it("party sum mismatch", () => {
    expect(resultFlags(withChanges({ votes: { PDP: 150, APC: 130 } }))).toEqual([
      "party_sum_mismatch",
    ]);
  });

  it("total mismatch", () => {
    expect(resultFlags(withChanges({ rejected: 9 }))).toEqual(["total_mismatch"]);
  });

  it("unknown register skips register checks", () => {
    const flags = resultFlags(withChanges({ registered: 0, accredited: 520 }));
    expect(flags).not.toContain("high_turnout");
    expect(flags).not.toContain("accredited_exceeds_registered");
  });

  it("high turnout threshold", () => {
    expect(resultFlags(withChanges({ accredited: 460, total_used: 295 }))).toEqual([
      "high_turnout",
    ]);
    expect(resultFlags(withChanges({ accredited: 460 }), 0.95)).toEqual([]);
  });
});
