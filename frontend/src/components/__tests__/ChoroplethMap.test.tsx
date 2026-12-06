import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsePuDirectoryJson } from "@/lib/pu-directory";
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
    const ikejaWardsRaw = readGeoFile("wards/lagos/ikeja.geojson");
    const bebejiWardsRaw = readGeoFile("wards/kano/bebeji.geojson");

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
        if (url.includes("wards/lagos/ikeja.geojson")) {
          return new Response(ikejaWardsRaw, { status: 200 });
        }
        if (url.includes("wards/kano/bebeji.geojson")) {
          return new Response(bebejiWardsRaw, { status: 200 });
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

  it("renders unmatched ward polygons in neutral grey with non-clickable tooltip", async () => {
    const onSelectUnit = vi.fn();
    const matchedWard = {
      ...makeUnit("anifowoshe-ikeja", "Anifowoshe/ikeja"),
      call_status: "leading" as const,
    };

    const { container } = render(
      <ChoroplethMap
        title="Results by ward"
        geojsonUrl="/geo/wards/lagos/ikeja.geojson"
        units={[matchedWard]}
        unitKindLabel="Ward"
        onSelectUnit={onSelectUnit}
      />
    );

    await waitFor(() => {
      expect(container.querySelectorAll("path[data-unmatched-key]")).toHaveLength(12);
    });

    const matchedPath = container.querySelector(
      'path[data-unit-slug="anifowoshe-ikeja"]'
    ) as SVGPathElement;
    expect(matchedPath).not.toBeNull();
    expect(matchedPath.getAttribute("fill")).toBe("#D6E3F0");
    fireEvent.click(matchedPath);
    expect(onSelectUnit).toHaveBeenCalledWith("anifowoshe-ikeja");

    onSelectUnit.mockClear();
    const unmatchedPath = container.querySelector("path[data-unmatched-key]") as SVGPathElement;
    expect(unmatchedPath.getAttribute("fill")).toBe("#E5E5E5");
    fireEvent.pointerEnter(unmatchedPath, { pointerType: "mouse", clientX: 120, clientY: 120 });

    const tooltip = await screen.findByTestId("map-tooltip");
    expect(tooltip).toHaveTextContent("No INEC ward matched");

    fireEvent.click(unmatchedPath);
    fireEvent.keyDown(unmatchedPath, { key: "Enter" });
    expect(onSelectUnit).not.toHaveBeenCalled();
  });

  it("renders PU dots from the directory format, scales on zoom, and shows honest coverage", async () => {
    const bebejiPusRaw = JSON.parse(readGeoFile("pus/kano/bebeji.json")) as unknown;
    const puDirectory = parsePuDirectoryJson(bebejiPusRaw);
    const seededPu: UnitResult = {
      ...makeUnit("19/04/01/001", "Anadariya, Cikin Gari I"),
      state_slug: "kano",
      lga_slug: "bebeji",
      ward_slug: "anadariya",
      pu_code: "19/04/01/001",
      valid_votes: 210,
    };

    const { container } = render(
      <ChoroplethMap
        title="Results by ward"
        geojsonUrl="/geo/wards/kano/bebeji.geojson"
        units={[makeUnit("anadariya", "Anadariya")]}
        unitKindLabel="Ward"
        pollingUnits={puDirectory}
        seededPollingUnits={[seededPu]}
        showPollingUnitsToggle={true}
        defaultShowPollingUnits={false}
        onSelectUnit={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(container.querySelectorAll("path[data-unit-slug]")).toHaveLength(14);
    });

    expect(container.querySelectorAll("circle[data-pu-code]")).toHaveLength(0);

    const toggleBtn = screen.getByRole("button", { name: /Polling units/i });
    fireEvent.click(toggleBtn);

    await waitFor(() => {
      expect(container.querySelectorAll("circle[data-pu-code]")).toHaveLength(92);
    });

    expect(screen.getByTestId("pu-coverage-note")).toHaveTextContent(
      "Locations shown for 92 of 161 polling units. Others have no checked location."
    );

    // Zoom in -> dot radius shrinks in SVG space so screen size stays ~2.5px
    const seededDot = container.querySelector(
      'circle[data-pu-code="19/04/01/001"]'
    ) as SVGCircleElement;
    expect(Number.parseFloat(seededDot.getAttribute("r") ?? "0")).toBeCloseTo(2.5, 2);

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(Number.parseFloat(seededDot.getAttribute("r") ?? "0")).toBeLessThan(2);

    // Hovering an unseeded PU dot shows the not-in-demo message
    const unseededDot = container.querySelector(
      'circle[data-pu-code="19/04/01/002"]'
    ) as SVGCircleElement;
    fireEvent.pointerEnter(unseededDot, { pointerType: "mouse", clientX: 150, clientY: 150 });

    const tooltip = await screen.findByTestId("map-tooltip");
    expect(tooltip).toHaveTextContent("19/04/01/002");
    expect(tooltip).toHaveTextContent("Location approximate (INEC PU locator)");
    expect(tooltip).toHaveTextContent("Results for this unit are not in the demo data");
  });

  it("falls back to table with a short note when ward geojson returns 404", async () => {
    const { container } = render(
      <ChoroplethMap
        title="Results by ward"
        geojsonUrl="/geo/wards/missing/unknown-lga.geojson"
        units={[makeUnit("ward-a", "Ward A")]}
        unitKindLabel="Ward"
        onSelectUnit={vi.fn()}
      />
    );

    const note = await screen.findByTestId("map-404-note");
    expect(note).toHaveTextContent("Ward boundary map is unavailable for this LGA");
    expect(container.querySelector("svg")).toBeNull();
    expect(screen.getByRole("button", { name: "Ward A" })).toBeInTheDocument();
  });
});
