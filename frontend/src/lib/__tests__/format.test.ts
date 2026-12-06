import { describe, expect, it } from "vitest";
import {
  callStatusLabel,
  formatCompactNumber,
  formatNumber,
  formatPct,
  formatSignedPctDiff,
  formatWatDateTime,
  formatWatShortTime,
  formatWatTime,
  getInitials,
} from "../format";

describe("formatting & WAT time utilities", () => {
  it("formats integers and compact numbers in British English locale", () => {
    expect(formatNumber(1234567)).toBe("1,234,567");
    expect(formatNumber(null)).toBe("0");
    expect(formatCompactNumber(2_540_000)).toBe("2.54m");
    expect(formatCompactNumber(18_460)).toBe("18.5k");
    expect(formatCompactNumber(420)).toBe("420");
  });

  it("formats percentages and signed baseline differences", () => {
    expect(formatPct(42.38, 1)).toBe("42.4%");
    expect(formatPct(undefined, 2)).toBe("0.00%");
    expect(formatSignedPctDiff(4.25, 1)).toBe("+4.3 pts");
    expect(formatSignedPctDiff(-1.4, 1)).toBe("-1.4 pts");
    expect(formatSignedPctDiff(0, 1)).toBe("0.0 pts");
  });

  it("formats UTC ISO timestamps in Africa/Lagos (WAT = UTC+1)", () => {
    expect(formatWatTime("2027-02-20T14:05:09Z")).toBe("15:05:09 WAT");
    expect(formatWatTime("2027-02-20T23:30:00Z")).toBe("00:30:00 WAT");
    expect(formatWatShortTime("2027-02-20T14:05:09Z")).toBe("15:05 WAT");
    expect(formatWatDateTime("2027-02-20T23:30:00Z")).toBe("2027-02-21 00:30:00 WAT");
    expect(formatWatTime(null)).toBe("--:--:-- WAT");
  });

  it("extracts initials and call status labels cleanly", () => {
    expect(getInitials("Demo Candidate A (APC)")).toBe("DA");
    expect(getInitials("Amina Bello")).toBe("AB");
    expect(callStatusLabel("declared")).toBe("Declared by INEC");
    expect(callStatusLabel("called")).toBe("Projected winner");
    expect(callStatusLabel("too_early_to_call")).toBe("Too early to call");
  });
});
