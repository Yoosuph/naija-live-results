import { readFileSync } from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JigawaMap, STATUS_COLOURS } from "../JigawaMap";
import { loadLgaShapes, loadPuPoints } from "../jigawa-geo";

const PUBLIC = path.resolve(__dirname, "../../../public");
const read = (p: string) => readFileSync(path.join(PUBLIC, p), "utf8");

function stubGeo() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const rel = url.replace(/^.*?\/geo\//, "geo/");
      return new Response(read(rel), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
}

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(stubGeo);
afterEach(() => vi.unstubAllGlobals());

describe("jigawa-geo", () => {
  it("loads the 27 LGA shapes keyed by slug", async () => {
    const fc = await loadLgaShapes();
    expect(fc.features).toHaveLength(27);
    expect(fc.features.map((f) => f.properties?.slug)).toContain("dutse");
  });

  it("loads polling-unit points for the asked LGAs, skipping rows without coordinates", async () => {
    const points = await loadPuPoints(["dutse"]);
    expect(points.length).toBeGreaterThan(50);
    const first = points[0]!;
    expect(first.code).toMatch(/^17\/\d\d\/\d\d\/\d\d\d$/);
    expect(first.lat).toBeGreaterThan(10);
    expect(first.lat).toBeLessThan(14);
    expect(first.lon).toBeGreaterThan(7);
    expect(first.lon).toBeLessThan(11);
    expect(
      points.every((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon)),
    ).toBe(true);
  });
});

describe("JigawaMap", () => {
  it("renders 27 LGA shapes with names", async () => {
    render(
      <JigawaMap
        ariaLabel="Jigawa map"
        lgaFill={() => "#CCCCCC"}
        lgaLabel={(s) => `label for ${s}`}
      />,
    );
    await settle();
    const map = screen.getByRole("group", { name: "Jigawa map" });
    const shapes = within(map).getAllByRole("button");
    expect(shapes).toHaveLength(27);
    expect(
      within(map).getByRole("button", { name: "Dutse — label for dutse" }),
    ).toBeInTheDocument();
  });

  it("fills each LGA from lgaFill", async () => {
    render(
      <JigawaMap
        ariaLabel="Jigawa map"
        lgaFill={(slug) => (slug === "dutse" ? "#007A33" : "#CCCCCC")}
      />,
    );
    await settle();
    expect(screen.getByRole("button", { name: /^Dutse/ })).toHaveAttribute(
      "fill",
      "#007A33",
    );
    expect(screen.getByRole("button", { name: /^Hadejia/ })).toHaveAttribute(
      "fill",
      "#CCCCCC",
    );
  });

  it("clicking or pressing Enter on an LGA calls onSelectLga", async () => {
    const onSelectLga = vi.fn();
    render(
      <JigawaMap
        ariaLabel="Jigawa map"
        lgaFill={() => "#CCCCCC"}
        onSelectLga={onSelectLga}
      />,
    );
    await settle();
    fireEvent.click(screen.getByRole("button", { name: /^Dutse/ }));
    fireEvent.keyDown(screen.getByRole("button", { name: /^Hadejia/ }), {
      key: "Enter",
    });
    expect(onSelectLga.mock.calls).toEqual([["dutse"], ["hadejia"]]);
  });

  it("marks the selected LGA", async () => {
    render(
      <JigawaMap
        ariaLabel="Jigawa map"
        lgaFill={() => "#CCCCCC"}
        selectedLga="dutse"
      />,
    );
    await settle();
    expect(screen.getByRole("button", { name: /^Dutse/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: /^Hadejia/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("draws points grouped by colour", async () => {
    const points = [
      {
        code: "17/06/01/001",
        lat: 11.7,
        lon: 9.35,
        color: STATUS_COLOURS.result_in,
      },
      {
        code: "17/06/01/002",
        lat: 11.69,
        lon: 9.34,
        color: STATUS_COLOURS.result_in,
      },
      {
        code: "17/06/01/003",
        lat: 11.9,
        lon: 9.38,
        color: STATUS_COLOURS.incident,
      },
    ];
    const { container } = render(
      <JigawaMap
        ariaLabel="Jigawa map"
        lgaFill={() => "#CCCCCC"}
        points={points}
      />,
    );
    await settle();
    const groups = container.querySelectorAll("path[data-dot-colour]");
    expect(groups).toHaveLength(2);
    expect(
      [...groups].map((g) => g.getAttribute("data-dot-colour")).sort(),
    ).toEqual([STATUS_COLOURS.incident, STATUS_COLOURS.result_in].sort());
    expect(
      container.querySelector(
        `path[data-dot-colour="${STATUS_COLOURS.result_in}"]`,
      ),
    ).toHaveAttribute("data-count", "2");
  });

  it("shows the legend", async () => {
    render(
      <JigawaMap
        ariaLabel="Jigawa map"
        lgaFill={() => "#CCCCCC"}
        legend={[
          { label: "Result in", color: STATUS_COLOURS.result_in },
          { label: "Silent", color: STATUS_COLOURS.silent },
        ]}
      />,
    );
    await settle();
    const legend = screen.getByRole("list", { name: "Map legend" });
    expect(within(legend).getByText("Result in")).toBeInTheDocument();
    expect(within(legend).getByText("Silent")).toBeInTheDocument();
  });

  it("uses the agreed status colours", () => {
    expect(STATUS_COLOURS).toEqual({
      none: "#CCCCCC",
      checked_in: "#9DC3E6",
      opened: "#4774CC",
      closed: "#8A5A00",
      result_in: "#007A33",
      silent: "#333333",
      incident: "#E0221E",
    });
  });

  it("draws LGA borders in a dark line so each LGA stands out", async () => {
    render(<JigawaMap ariaLabel="Jigawa map" lgaFill={() => "#CCCCCC"} />);
    await settle();
    const stroke = screen
      .getByRole("button", { name: /^Dutse/ })
      .getAttribute("stroke");
    expect(stroke).not.toBe("#FFFFFF");
    expect(stroke).toMatch(/^#[0-3]/);
    expect(
      Number(
        screen
          .getByRole("button", { name: /^Dutse/ })
          .getAttribute("stroke-width"),
      ),
    ).toBeGreaterThanOrEqual(1.2);
  });

  it("shows every detail line in the tooltip on hover", async () => {
    render(
      <JigawaMap
        ariaLabel="Jigawa map"
        lgaFill={() => "#CCCCCC"}
        lgaDetail={(slug) =>
          slug === "dutse"
            ? ["41 of 160 PUs reported (25.6%)", "Turnout 48.0%"]
            : []
        }
      />,
    );
    await settle();
    fireEvent.mouseMove(screen.getByRole("button", { name: /^Dutse/ }), {
      clientX: 10,
      clientY: 10,
    });
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("Dutse");
    expect(tip).toHaveTextContent("41 of 160 PUs reported (25.6%)");
    expect(tip).toHaveTextContent("Turnout 48.0%");
  });

  it("isolates the focused LGA: others fade, its wards are drawn with borders and tooltips", async () => {
    const onSelectWard = vi.fn();
    render(
      <JigawaMap
        ariaLabel="Jigawa map"
        lgaFill={() => "#3E8A55"}
        focusLga="dutse"
        wards={{
          fill: (code) => (code === "17/06/01" ? "#2F6EA6" : "#CCCCCC"),
          detail: (code) =>
            code === "17/06/01" ? ["2 of 9 PUs reported (22.2%)"] : [],
          onSelect: onSelectWard,
        }}
      />,
    );
    await settle();
    await settle();
    const map = screen.getByRole("group", { name: "Jigawa map" });
    const abaya = within(map).getByRole("button", { name: /^Abaya ward/ });
    expect(abaya).toHaveAttribute("fill", "#2F6EA6");
    expect(abaya.getAttribute("stroke")).toMatch(/^#[0-5]/);
    const wards = within(map).getAllByRole("button", { name: / ward/ });
    expect(wards.length).toBeGreaterThanOrEqual(10);
    expect(
      within(map).getByRole("button", { name: /^Hadejia/ }),
    ).toHaveAttribute("data-faded", "true");
    expect(within(map).getByText("Abaya")).toBeInTheDocument();
    // LGA outlines are coarser than ward shapes: wards are never clipped away; they draw
    // their own heavy outer edge, and the coarse LGA shape underneath fades.
    const wardGroup = map.querySelector("[data-wards-of='dutse']")!;
    expect(wardGroup.querySelector("[clip-path]")).toBeNull();
    expect(wardGroup.querySelector("[data-ward-edge]")).not.toBeNull();
    const coarse = within(map).getByRole("button", { name: /^Dutse/ });
    expect(coarse).toHaveAttribute("data-faded", "true");
    expect(coarse).toHaveAttribute("stroke", "none");

    fireEvent.mouseMove(abaya, { clientX: 5, clientY: 5 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("Abaya ward");
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "2 of 9 PUs reported (22.2%)",
    );
    fireEvent.click(abaya);
    expect(onSelectWard).toHaveBeenCalledWith("17/06/01");
  });

  it("draws agents away from their unit as triangles with a dashed line to the unit", async () => {
    const onSelect = vi.fn();
    render(
      <JigawaMap
        ariaLabel="Jigawa map"
        lgaFill={() => "#CCCCCC"}
        points={[
          {
            code: "17/06/01/003",
            lat: 11.91604,
            lon: 9.38477,
            color: "#9DC3E6",
          },
        ]}
        agents={{
          markers: [
            {
              id: 7,
              unitCode: "17/06/01/003",
              lat: 11.96104,
              lon: 9.38477,
              unitLat: 11.91604,
              unitLon: 9.38477,
              title: "Far Agent",
              detail: [
                "Dagwaje Pri. Sch.",
                "5.0 km from the unit",
                "Check-in · 10:42",
              ],
            },
          ],
          onSelect,
        }}
      />,
    );
    await settle();
    const map = screen.getByRole("group", { name: "Jigawa map" });
    const marker = within(map).getByRole("button", { name: /^Far Agent/ });
    expect(marker).toHaveAttribute("data-agent-away", "7");
    expect(marker.getAttribute("aria-label")).toContain("5.0 km from the unit");
    // A different shape from the round polling-unit dots, and a line back to the unit.
    expect(marker.tagName.toLowerCase()).toBe("path");
    expect(marker.getAttribute("d")).toMatch(/Z$/);
    const line = map.querySelector("line[data-agent-line='7']")!;
    expect(line.getAttribute("stroke-dasharray")).toBeTruthy();

    fireEvent.mouseMove(marker, { clientX: 10, clientY: 10 });
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("Far Agent");
    expect(tip).toHaveTextContent("5.0 km from the unit");

    fireEvent.click(marker);
    expect(onSelect).toHaveBeenCalledWith("17/06/01/003");
  });
});
