import { describe, expect, it } from "vitest";
import {
  NO_RESULTS_FILL,
  getContrastTextColor,
  getMarginTier,
  getUnitFillColor,
  marginToIntensity,
  parseHexColor,
  tintHexColor,
} from "../colors";

describe("colors & margin scale utilities", () => {
  it("parses 6-digit and 3-digit hex colours with fallback", () => {
    expect(parseHexColor("#1F6FB2")).toEqual({ r: 31, g: 111, b: 178 });
    expect(parseHexColor("#fff")).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseHexColor("invalid")).toEqual({ r: 149, g: 165, b: 166 });
  });

  it("tints colours monotonically from white toward full base colour", () => {
    expect(tintHexColor("#000000", 0)).toBe("#FFFFFF");
    expect(tintHexColor("#000000", 1)).toBe("#000000");
    const light = parseHexColor(tintHexColor("#1F6FB2", 0.48));
    const dark = parseHexColor(tintHexColor("#1F6FB2", 1.0));
    expect(light.r).toBeGreaterThan(dark.r);
    expect(light.g).toBeGreaterThan(dark.g);
  });

  it("maps call status and margin percentage to colour-blind friendly tiers", () => {
    expect(getMarginTier(2.1, "leading")).toBe("narrow");
    expect(getMarginTier(9.5, "leading")).toBe("moderate");
    expect(getMarginTier(22.0, "called")).toBe("strong");
    expect(getMarginTier(35.0, "declared")).toBe("landslide");
    expect(getMarginTier(10.0, "no_results")).toBe("none");

    expect(marginToIntensity(2.0, "too_early_to_call")).toBeCloseTo(0.42);
    expect(marginToIntensity(3.0, "leading")).toBeLessThan(marginToIntensity(20.0, "called"));
  });

  it("returns grey for no_results and tinted leader colour otherwise", () => {
    expect(
      getUnitFillColor({
        leaderColor: "#1F6FB2",
        marginPct: 20,
        callStatus: "no_results",
      })
    ).toBe(NO_RESULTS_FILL);

    const narrowFill = getUnitFillColor({
      leaderColor: "#1F6FB2",
      marginPct: 2.5,
      callStatus: "leading",
    });
    const wideFill = getUnitFillColor({
      leaderColor: "#1F6FB2",
      marginPct: 35,
      callStatus: "called",
    });
    expect(narrowFill).not.toBe(wideFill);
    expect(wideFill).toBe("#1F6FB2");
  });

  it("chooses accessible foreground text colour based on luminance", () => {
    expect(getContrastTextColor("#0E1F35")).toBe("#FFFFFF");
    expect(getContrastTextColor("#F1C40F")).toBe("#0E1F35");
  });
});
