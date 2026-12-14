import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UnitSearch } from "../UnitSearch";
import { settle, stubFetch } from "./room-test-utils";

afterEach(() => vi.unstubAllGlobals());

describe("UnitSearch", () => {
  it("finds a unit by code or name and opens its timeline", async () => {
    stubFetch([]);
    render(<UnitSearch />);
    const box = screen.getByRole("searchbox", { name: "Find a unit" });
    fireEvent.focus(box);
    await settle(8);

    fireEvent.change(box, { target: { value: "Dagwaje" } });
    const byName = await screen.findByRole("link", {
      name: /Dagwaje Pri\. School/,
    });
    expect(byName.getAttribute("href")).toBe("/room/units/17/06/01/003");

    fireEvent.change(box, { target: { value: "17/06/01/003" } });
    expect(
      (
        await screen.findByRole("link", { name: /17\/06\/01\/003/ })
      ).getAttribute("href"),
    ).toBe("/room/units/17/06/01/003");

    fireEvent.change(box, { target: { value: "17/06" } });
    expect(
      (await screen.findByRole("link", { name: /^Dutse LGA/ })).getAttribute(
        "href",
      ),
    ).toBe("/room/units/17/06");

    fireEvent.change(box, { target: { value: "hadejia" } });
    expect(
      await screen.findByRole("link", { name: /^Hadejia LGA/ }),
    ).toBeInTheDocument();
  });
});
