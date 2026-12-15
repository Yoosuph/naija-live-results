import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import NotFound from "../not-found";

describe("not-found page (Jigawa only)", () => {
  it("offers the way home and lists no national pages", () => {
    const { container } = render(<NotFound />);
    const hrefs = Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href") ?? "");
    expect(hrefs.filter((h) => /^\/(20\d\d|elections|about)(\/|$)/.test(h))).toEqual([]);
    expect(container.textContent).not.toMatch(/president|Kano/i);
    expect(screen.getByRole("link", { name: /home/i }).getAttribute("href")).toBe("/");
  });
});
