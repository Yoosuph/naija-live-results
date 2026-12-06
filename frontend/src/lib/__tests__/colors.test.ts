import { describe, expect, it } from "vitest";
import {
  NO_RESULTS_FILL,
  getContrastTextColor,
  getUnitFillColor,
  parseHexColor,
  resolvePartyColors,
  tintHexColor,
} from "../colors";

describe("colors & newsroom choropleth fill utilities", () => {
  it("parses 6-digit and 3-digit hex colours with fallback", () => {
    expect(parseHexColor("#2F6EA6")).toEqual({ r: 47, g: 110, b: 166 });
    expect(parseHexColor("#fff")).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseHexColor("invalid")).toEqual({ r: 140, g: 140, b: 140 });
  });

  it("tints colours monotonically from white toward full base colour", () => {
    expect(tintHexColor("#000000", 0)).toBe("#FFFFFF");
    expect(tintHexColor("#000000", 1)).toBe("#000000");
    const light = parseHexColor(tintHexColor("#2F6EA6", 0.3));
    const dark = parseHexColor(tintHexColor("#2F6EA6", 1.0));
    expect(light.r).toBeGreaterThan(dark.r);
    expect(light.g).toBeGreaterThan(dark.g);
  });

  it("maps callStatus to flat newsroom fills (#E5E5E5, tint for leading, full for called/declared)", () => {
    expect(
      getUnitFillColor({
        leaderColor: "#2F6EA6",
        leaderTint: "#D6E3F0",
        callStatus: "no_results",
      })
    ).toBe(NO_RESULTS_FILL);

    expect(
      getUnitFillColor({
        leaderColor: "#2F6EA6",
        leaderTint: "#D6E3F0",
        callStatus: "too_early_to_call",
      })
    ).toBe(NO_RESULTS_FILL);

    expect(
      getUnitFillColor({
        leaderColor: "#2F6EA6",
        leaderTint: "#D6E3F0",
        callStatus: "leading",
      })
    ).toBe("#D6E3F0");

    expect(
      getUnitFillColor({
        leaderColor: "#2F6EA6",
        leaderTint: "#D6E3F0",
        callStatus: "called",
      })
    ).toBe("#2F6EA6");

    expect(
      getUnitFillColor({
        leaderColor: "#3E8A55",
        leaderTint: "#D9EBDD",
        callStatus: "declared",
      })
    ).toBe("#3E8A55");
  });

  it("resolves party colours and tints from API map or fallback palette", () => {
    expect(resolvePartyColors("APC")).toEqual({ color: "#2F6EA6", tint: "#D6E3F0" });
    expect(
      resolvePartyColors("APC", {
        APC: {
          code: "APC",
          name: "All Progressives Congress",
          color: "#112233",
          tint: "#CCDDEE",
          text_color: "#FFFFFF",
        },
      })
    ).toEqual({ color: "#112233", tint: "#CCDDEE" });
  });

  it("chooses accessible foreground text colour based on luminance", () => {
    expect(getContrastTextColor("#2F6EA6")).toBe("#FFFFFF");
    expect(getContrastTextColor("#D6E3F0")).toBe("#333333");
  });
});
