import fs from "node:fs";
import path from "node:path";
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PARTY_LOGOS, PartyLogo } from "../PartyLogo";

describe("PartyLogo", () => {
  it("shows the party's logo as a small picture", () => {
    const { container } = render(<PartyLogo code="PDP" size={24} />);
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("/parties/pdp.png");
    expect(img.getAttribute("width")).toBe("24");
    // Decorative: the party code is always written beside it.
    expect(img.getAttribute("alt")).toBe("");
  });

  it("falls back to the party colour when there is no logo", () => {
    const { container } = render(
      <PartyLogo code="XYZ" colour="#123456" size={20} />,
    );
    expect(container.querySelector("img")).toBeNull();
    const swatch = container.querySelector(
      "[data-party-swatch]",
    ) as HTMLElement;
    expect(swatch.style.backgroundColor).toBe("rgb(18, 52, 86)");
  });

  it("falls back to the colour when the picture fails to load", () => {
    const { container } = render(<PartyLogo code="APC" colour="#2F6EA6" />);
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-party-swatch]")).not.toBeNull();
  });

  it("has a picture file for every party on the 2027 Jigawa ballots", () => {
    for (const code of [
      "AA",
      "ADC",
      "ADP",
      "APC",
      "APGA",
      "APM",
      "APP",
      "LP",
      "NDC",
      "NRM",
      "PDP",
      "PRP",
      "SDP",
    ]) {
      expect(PARTY_LOGOS.has(code)).toBe(true);
      const file = path.join(
        process.cwd(),
        "public",
        "parties",
        `${code.toLowerCase()}.png`,
      );
      expect(fs.existsSync(file)).toBe(true);
    }
  });

  it("is cached for offline use by the agent app", () => {
    const sw = fs.readFileSync(
      path.join(process.cwd(), "public", "sw.js"),
      "utf8",
    );
    for (const code of PARTY_LOGOS) {
      expect(sw).toContain(`/parties/${code.toLowerCase()}.png`);
    }
  });
});
