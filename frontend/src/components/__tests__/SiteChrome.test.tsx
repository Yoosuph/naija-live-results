import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

import { SiteFooter } from "../SiteFooter";
import { SiteHeader } from "../SiteHeader";

/** Links into the old national results pages, which this Jigawa-only platform no longer has. */
const NATIONAL = /^\/(20\d\d|elections|about)(\/|$)/;

function hrefs(root: HTMLElement): string[] {
  return within(root)
    .queryAllByRole("link")
    .map((a) => a.getAttribute("href") ?? "");
}

describe("site header (Jigawa only)", () => {
  it("has no national race navigation, state list or search", () => {
    const { container } = render(<SiteHeader />);
    expect(screen.queryByText(/president/i)).toBeNull();
    expect(screen.queryByText(/state results/i)).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByPlaceholderText(/search/i)).toBeNull();
    expect(hrefs(container).filter((h) => NATIONAL.test(h))).toEqual([]);
  });

  it("links to the room, the agent app and the desk", () => {
    render(<SiteHeader />);
    expect(screen.getByRole("link", { name: /^room$/i }).getAttribute("href")).toBe("/room");
    expect(screen.getByRole("link", { name: /agent app/i }).getAttribute("href")).toBe("/agent");
    expect(screen.getByRole("link", { name: /desk/i }).getAttribute("href")).toBe("/admin");
  });
});

describe("site footer (Jigawa only)", () => {
  it("lists no states or national pages and makes no demo-data claim", () => {
    const { container } = render(<SiteFooter />);
    expect(hrefs(container).filter((h) => NATIONAL.test(h))).toEqual([]);
    expect(screen.queryByText("Kano")).toBeNull();
    expect(container.textContent).not.toMatch(/simulated demonstration data/i);
    expect(container.textContent).toMatch(/Only INEC declares official results/);
  });

  it("keeps the credit link and the map data licences", () => {
    const { container } = render(<SiteFooter />);
    const credit = container.querySelector('a[href="https://innovatech-ng.com"]');
    expect(credit?.getAttribute("rel")).toContain("noopener");
    expect(container.textContent).toMatch(/GRID3/);
  });
});
