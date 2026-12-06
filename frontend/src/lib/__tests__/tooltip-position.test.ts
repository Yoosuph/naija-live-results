import { describe, expect, it } from "vitest";
import { placeTooltip } from "../tooltip-position";

const container = { containerWidth: 800, containerHeight: 500, tipWidth: 224, tipHeight: 160 };

describe("placeTooltip", () => {
  it("places the tooltip to the right of a mid-map shape", () => {
    const p = placeTooltip({
      ...container,
      shape: { x: 200, y: 150, width: 80, height: 60 },
    });
    expect(p.side).toBe("right");
    expect(p.left).toBe(200 + 80 + 12);
    expect(p.left + 224).toBeLessThanOrEqual(800 - 8);
    expect(p.top).toBeGreaterThanOrEqual(8);
    expect(p.top + 160).toBeLessThanOrEqual(500 - 8);
  });

  it("flips to the left when the shape is against the right edge", () => {
    const p = placeTooltip({
      ...container,
      shape: { x: 720, y: 200, width: 70, height: 50 },
      point: { x: 750, y: 220 },
    });
    expect(p.side).toBe("left");
    expect(p.left + 224).toBeLessThanOrEqual(720 - 12 + 0.5);
    expect(p.left).toBeGreaterThanOrEqual(8);
  });

  it("places below when there is no room left or right", () => {
    const p = placeTooltip({
      containerWidth: 260,
      containerHeight: 500,
      tipWidth: 224,
      tipHeight: 160,
      shape: { x: 10, y: 40, width: 240, height: 80 },
    });
    expect(p.side).toBe("bottom");
    expect(p.top).toBeGreaterThanOrEqual(40 + 80);
  });

  it("places above when there is no room below, left or right", () => {
    const p = placeTooltip({
      containerWidth: 260,
      containerHeight: 400,
      tipWidth: 224,
      tipHeight: 160,
      shape: { x: 10, y: 280, width: 240, height: 80 },
    });
    expect(p.side).toBe("top");
    expect(p.top + 160).toBeLessThanOrEqual(280);
  });

  it("clamps inside a small container when no side fully fits", () => {
    const p = placeTooltip({
      containerWidth: 200,
      containerHeight: 180,
      tipWidth: 180,
      tipHeight: 160,
      shape: { x: 20, y: 20, width: 160, height: 140 },
    });
    expect(p.left).toBeGreaterThanOrEqual(8);
    expect(p.top).toBeGreaterThanOrEqual(8);
    expect(p.left + 180).toBeLessThanOrEqual(200 - 8);
    expect(p.top + 160).toBeLessThanOrEqual(180 - 8);
  });

  it("keeps the tooltip off both the cursor and the shape", () => {
    const p = placeTooltip({
      ...container,
      shape: { x: 100, y: 100, width: 120, height: 80 },
      point: { x: 250, y: 130 },
    });
    expect(p.side).toBe("right");
    expect(p.left).toBeGreaterThanOrEqual(250 + 12);
  });
});
