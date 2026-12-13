import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PDP_GREEN, PDP_RED, PdpMark, PdpTricolour } from "../PdpBrand";

describe("PDP brand", () => {
  it("draws the umbrella mark in party colours with an accessible name", () => {
    render(<PdpMark size={40} />);
    const mark = screen.getByRole("img", { name: "PDP" });
    const fills = Array.from(mark.querySelectorAll("path")).map((p) => p.getAttribute("fill"));
    expect(fills).toEqual(expect.arrayContaining([PDP_GREEN, "#FFFFFF", PDP_RED]));
    expect(mark.getAttribute("width")).toBe("40");
  });

  it("renders a green, white and red band hidden from screen readers", () => {
    const { container } = render(<PdpTricolour />);
    const band = container.firstElementChild as HTMLElement;
    expect(band.getAttribute("aria-hidden")).toBe("true");
    const colours = Array.from(band.children).map((c) => (c as HTMLElement).style.backgroundColor);
    expect(colours).toEqual(["rgb(0, 122, 51)", "rgb(255, 255, 255)", "rgb(224, 34, 30)"]);
  });
});
