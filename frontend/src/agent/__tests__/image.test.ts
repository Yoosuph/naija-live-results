import { describe, expect, it } from "vitest";
import { fitWithin } from "../image";

describe("fitWithin", () => {
  it("scales a landscape photo down to the longest side", () => {
    expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
  });

  it("leaves a small photo unchanged", () => {
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });

  it("scales a portrait photo by its height", () => {
    expect(fitWithin(3000, 4000, 1600)).toEqual({ width: 1200, height: 1600 });
  });
});
