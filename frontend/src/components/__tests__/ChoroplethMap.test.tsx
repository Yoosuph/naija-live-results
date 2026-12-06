import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UnitResult } from "@/lib/types";
import { ChoroplethMap } from "../ChoroplethMap";

const GEO_DIR = path.resolve(__dirname, "../../../public/geo");

function readGeoFile(rel: string): string {
  return fs.readFileSync(path.join(GEO_DIR, rel), "utf8");
}

function makeUnit(slug: string, name: string): UnitResult {
  return {
    slug,
    name,
    state_slug: slug,
    lga_slug: null,
    ward_slug: null,
    pu_code: null,
    registered_voters: 2_500_000,
    accredited_voters: 1_200_000,
    valid_votes: 1_100_000,
    rejected_votes: 20_000,
    total_votes_cast: 1_120_000,
    units_reported: 800,
    units_expected: 1000,
    reporting_pct: 80,
    turnout_pct: 44.8,
    status: "verified",
    source_id: "inec-irev",
    source_name: "INEC IReV (demo)",
    source_url: null,
    confidence: 1,
    leader_candidate_id: 1,
    leader_name: "Demo Candidate A",
    leader_party: "APC",
    leader_color: "#2F6EA6",
    leader_tint: "#D6E3F0",
    leader_votes: 600_000,
    leader_pct: 54.5,
    runner_up_party: "PDP",
    margin_votes: 200_000,
    margin_pct: 18.2,
    is_tie: false,
    call_status: "called",
    votes_by_candidate: {},
    votes_by_party: { APC: 600_000, PDP: 400_000, LP: 100_000 },
  };
}

describe("ChoroplethMap", () => {
  beforeEach(() => {
    const nigeriaRaw = readGeoFile("nigeria-states.geojson");
    const kanoRaw = readGeoFile("states/kano.geojson");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("nigeria-states.geojson")) {
          return new Response(nigeriaRaw, { status: 200 });
        }
        if (url.includes("states/kano.geojson")) {
          return new Response(kanoRaw, { status: 200 });
        }
        return new Response("Not found", { status: 404 });
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders all 37 state paths with non-scaling-stroke and navigates on Enter", async () => {
    const onSelectUnit = vi.fn();
    const units = [makeUnit("kano", "Kano"), makeUnit("lagos", "Lagos"), makeUnit("fct", "FCT")];

    const { container } = render(
      <ChoroplethMap
        title="Results by state"
        geojsonUrl="/geo/nigeria-states.geojson"
        units={units}
        unitKindLabel="State"
        onSelectUnit={onSelectUnit}
      />
    );

    await waitFor(() => {
      const paths = container.querySelectorAll("path[data-unit-slug]");
      expect(paths).toHaveLength(37);
    });

    const kanoPath = container.querySelector('path[data-unit-slug="kano"]') as SVGPathElement;
    expect(kanoPath).not.toBeNull();
    expect(kanoPath.getAttribute("vector-effect")).toBe("non-scaling-stroke");

    kanoPath.focus();
    fireEvent.keyDown(kanoPath, { key: "Enter" });
    expect(onSelectUnit).toHaveBeenCalledWith("kano");
  });

  it("renders all 44 Kano LGA paths", async () => {
    const { container } = render(
      <ChoroplethMap
        title="President results by LGA"
        geojsonUrl="/geo/states/kano.geojson"
        units={[makeUnit("kano-municipal", "Kano Municipal")]}
        unitKindLabel="LGA"
        onSelectUnit={vi.fn()}
      />
    );

    await waitFor(() => {
      const paths = container.querySelectorAll("path[data-unit-slug]");
      expect(paths).toHaveLength(44);
    });
  });

  it("updates SVG transform on keyboard zoom (+, -, 0, arrows) and button clicks within 1-8x", async () => {
    const { container } = render(
      <ChoroplethMap
        title="Results by state"
        geojsonUrl="/geo/nigeria-states.geojson"
        units={[makeUnit("kano", "Kano")]}
        unitKindLabel="State"
        onSelectUnit={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(container.querySelectorAll("path[data-unit-slug]")).toHaveLength(37);
    });

    const region = screen.getByRole("region", {
      name: /Results by state interactive map controls and canvas/i,
    });
    const group = screen.getByTestId("map-viewport-group");
    expect(group.getAttribute("transform")).toBe("translate(0, 0) scale(1)");

    // Keyboard zoom in (+)
    region.focus();
    fireEvent.keyDown(region, { key: "+" });
    expect(group.getAttribute("transform")).toContain("scale(1.5)");
    expect(screen.getByTestId("map-zoom-level")).toHaveTextContent("1.5×");

    // Keyboard pan right/left changes translation
    const transformBeforePan = group.getAttribute("transform");
    fireEvent.keyDown(region, { key: "ArrowRight" });
    expect(group.getAttribute("transform")).not.toBe(transformBeforePan);

    // Keyboard reset (0)
    fireEvent.keyDown(region, { key: "0" });
    expect(group.getAttribute("transform")).toBe("translate(0, 0) scale(1)");

    // Clamp at max 8x via button clicks
    const zoomInBtn = screen.getByRole("button", { name: "Zoom in" });
    for (let i = 0; i < 10; i += 1) {
      fireEvent.click(zoomInBtn);
    }
    expect(screen.getByTestId("map-zoom-level")).toHaveTextContent("8.0×");
    expect(group.getAttribute("transform")).toContain("scale(8)");

    // Reset button restores 1.0x
    fireEvent.click(screen.getByRole("button", { name: "Reset map zoom" }));
    expect(screen.getByTestId("map-zoom-level")).toHaveTextContent("1.0×");
  });

  it("shows tooltip on first touch tap and navigates on second tap or View link", async () => {
    const onSelectUnit = vi.fn();
    const { container } = render(
      <ChoroplethMap
        title="President results by LGA"
        geojsonUrl="/geo/states/kano.geojson"
        units={[makeUnit("kano-municipal", "Kano Municipal")]}
        unitKindLabel="LGA"
        onSelectUnit={onSelectUnit}
      />
    );

    await waitFor(() => {
      expect(container.querySelectorAll("path[data-unit-slug]")).toHaveLength(44);
    });

    const svg = container.querySelector("svg")!;
    const lgaPath = container.querySelector(
      'path[data-unit-slug="kano-municipal"]'
    ) as SVGPathElement;

    // First tap: pointerdown with touch + click -> opens tooltip, does NOT navigate yet
    fireEvent.pointerDown(svg, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100 });
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100 });
    fireEvent.click(lgaPath);

    expect(onSelectUnit).not.toHaveBeenCalled();
    const viewBtn = screen.getByRole("button", { name: /View LGA ›/i });
    expect(viewBtn).toBeInTheDocument();

    // Second tap on same unit navigates
    fireEvent.pointerDown(svg, { pointerId: 2, pointerType: "touch", clientX: 100, clientY: 100 });
    fireEvent.pointerUp(window, { pointerId: 2, pointerType: "touch", clientX: 100, clientY: 100 });
    fireEvent.click(lgaPath);

    expect(onSelectUnit).toHaveBeenCalledWith("kano-municipal");
  });

  it("positions the tooltip beside the hovered unit rather than in a fixed corner", async () => {
    const { container } = render(
      <ChoroplethMap
        title="Results by state"
        geojsonUrl="/geo/nigeria-states.geojson"
        units={[makeUnit("kano", "Kano")]}
        unitKindLabel="State"
        onSelectUnit={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(container.querySelectorAll("path[data-unit-slug]")).toHaveLength(37);
    });

    const stage = screen.getByTestId("map-stage");
    const kanoPath = container.querySelector('path[data-unit-slug="kano"]') as SVGPathElement;

    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 800,
      bottom: 500,
      width: 800,
      height: 500,
      toJSON() {
        return {};
      },
    } as DOMRect);
    vi.spyOn(kanoPath, "getBoundingClientRect").mockReturnValue({
      x: 200,
      y: 150,
      left: 200,
      top: 150,
      right: 280,
      bottom: 210,
      width: 80,
      height: 60,
      toJSON() {
        return {};
      },
    } as DOMRect);

    fireEvent.pointerEnter(kanoPath, { pointerType: "mouse", clientX: 230, clientY: 170 });

    const tooltip = await screen.findByTestId("map-tooltip");
    expect(tooltip).toHaveAttribute("data-side", "right");
    const left = Number.parseFloat((tooltip as HTMLElement).style.left);
    expect(left).toBeGreaterThanOrEqual(280);
    expect(left).toBeLessThan(500);
  });
});
