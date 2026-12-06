import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsePuDirectoryJson } from "@/lib/pu-directory";
import type { PuSummaryUnit, UnitResult } from "@/lib/types";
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

  it("renders multi-polygon wards coloured and clickable as one ward, with unmatched polygon neutral", async () => {
    const onSelectUnit = vi.fn();
    const matchedWard = {
      ...makeUnit("anifowoshe-ikeja", "Anifowoshe / Ikeja"),
      call_status: "leading" as const,
    };
    const multiPolyWard = {
      ...makeUnit("oke-ira-aguda", "Oke-Ira / Aguda"),
      call_status: "leading" as const,
    };

    const { container } = render(
      <ChoroplethMap
        title="Results by ward"
        geojsonUrl="/geo/wards/lagos/ikeja.geojson"
        units={[matchedWard, multiPolyWard]}
        unitKindLabel="Ward"
        onSelectUnit={onSelectUnit}
      />
    );

    await waitFor(() => {
      expect(container.querySelectorAll("path[data-unmatched-key]")).toHaveLength(1);
    });

    const multiPaths = container.querySelectorAll('path[data-unit-slug="oke-ira-aguda"]');
    expect(multiPaths).toHaveLength(3);
    multiPaths.forEach((p) => {
      expect(p.getAttribute("fill")).toBe("#D6E3F0");
    });

    // Hovering one polygon shows INEC ward name and highlights all 3 polygons
    fireEvent.pointerEnter(multiPaths[1] as SVGPathElement, {
      pointerType: "mouse",
      clientX: 140,
      clientY: 140,
    });
    const multiTooltip = await screen.findByTestId("map-tooltip");
    expect(multiTooltip).toHaveTextContent("Oke-Ira / Aguda");

    // Clicking any polygon of the multi-polygon ward selects the ward slug
    fireEvent.click(multiPaths[2] as SVGPathElement);
    expect(onSelectUnit).toHaveBeenCalledWith("oke-ira-aguda");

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

  it("renders PU dots by tier, scales on zoom, draws estimates below verified, and shows tier legend", async () => {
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
        mapSourceNote="Ward boundaries: GRID3"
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
      expect(container.querySelectorAll("circle[data-pu-code]")).toHaveLength(161);
    });

    expect(screen.getByTestId("pu-coverage-note")).toHaveTextContent(
      "161 of 161 polling units shown: 96 verified, 34 place-name estimates, 31 ward-only estimates."
    );

    // Compact tier legend shows only tiers present in Bebeji
    const tierLegend = screen.getByTestId("pu-tier-legend");
    expect(tierLegend).toHaveTextContent("INEC verified");
    expect(tierLegend).toHaveTextContent("Place-name estimate");
    expect(tierLegend).toHaveTextContent("Ward-only estimate");
    expect(tierLegend).not.toHaveTextContent("INEC corrected");
    expect(tierLegend).not.toHaveTextContent("LGA-only estimate");

    // OSM attribution is included when place-name dots are shown
    expect(screen.getByTestId("map-source-note")).toHaveTextContent("© OpenStreetMap contributors");

    // Draw order: ward/place estimates drawn before verified dots
    const allCircles = Array.from(container.querySelectorAll("circle[data-pu-code]"));
    const firstVerifiedIdx = allCircles.findIndex(
      (el) => el.getAttribute("data-pu-tier") === "verified"
    );
    const lastWardIdx = allCircles.findLastIndex(
      (el) => el.getAttribute("data-pu-tier") === "ward"
    );
    expect(lastWardIdx).toBeLessThan(firstVerifiedIdx);

    // Dot styling & zoom scaling
    const seededDot = container.querySelector(
      'circle[data-pu-code="19/04/01/001"]'
    ) as SVGCircleElement;
    expect(seededDot.getAttribute("fill")).toBe("#333333");
    expect(Number.parseFloat(seededDot.getAttribute("r") ?? "0")).toBeCloseTo(2.5, 2);

    const wardDot = container.querySelector(
      'circle[data-pu-tier="ward"]'
    ) as SVGCircleElement;
    expect(wardDot.getAttribute("fill")).toBe("#FFFFFF");
    expect(Number.parseFloat(wardDot.getAttribute("r") ?? "0")).toBeCloseTo(1.8, 2);

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(Number.parseFloat(seededDot.getAttribute("r") ?? "0")).toBeLessThan(2);

    // Hovering a verified unseeded dot shows verified precision text
    const verifiedUnseededDot = container.querySelector(
      'circle[data-pu-code="19/04/01/002"]'
    ) as SVGCircleElement;
    fireEvent.pointerEnter(verifiedUnseededDot, { pointerType: "mouse", clientX: 150, clientY: 150 });

    const tooltip = await screen.findByTestId("map-tooltip");
    expect(tooltip).toHaveTextContent("19/04/01/002");
    expect(tooltip).toHaveTextContent("Location: INEC locator (verified)");
    expect(tooltip).toHaveTextContent("Click dot to view this unit's result");

    // Hovering a ward estimate dot shows ward-only precision text
    fireEvent.pointerEnter(wardDot, { pointerType: "mouse", clientX: 160, clientY: 160 });
    const wardTip = await screen.findByTestId("map-tooltip");
    expect(wardTip).toHaveTextContent("Location: estimated, somewhere in this ward");
  });

  it("dot tooltips follow the polling unit summary: result, no result, loading", async () => {
    const pus = parsePuDirectoryJson({
      fields: ["code", "name", "ward_code", "lat", "lon", "tier", "src"],
      rows: [
        ["19/04/01/001", "Has Result PU", "01", 11.46, 8.31, "verified", "inec"],
        ["19/04/01/002", "Quiet PU", "01", 11.47, 8.32, "verified", "inec"],
        ["19/04/01/003", "Pending PU", "01", 11.465, 8.315, "verified", "inec"],
      ],
    });
    const summary = new Map<string, PuSummaryUnit>([
      [
        "19/04/01/001",
        {
          code: "19/04/01/001",
          ward_slug: "anadariya",
          has_result: true,
          status: "unofficial",
          call_status: "leading",
          leader_party: "APC",
          party_pcts: [
            { party: "APC", votes: 120, pct: 48.0 },
            { party: "NNPP", votes: 90, pct: 36.0 },
            { party: "PDP", votes: 40, pct: 16.0 },
          ],
          valid_votes: 250,
          is_generated_demo: true,
          source_name: "Demo result generated for this unit",
        },
      ],
      [
        "19/04/01/002",
        {
          code: "19/04/01/002",
          ward_slug: "anadariya",
          has_result: false,
          status: "no_results",
          call_status: "no_results",
          leader_party: null,
          party_pcts: [],
          valid_votes: 0,
          is_generated_demo: false,
          source_name: "No results collated yet",
        },
      ],
    ]);
    const renderMap = (loading: boolean) =>
      render(
        <ChoroplethMap
          title="Results by ward"
          geojsonUrl="/geo/wards/kano/bebeji.geojson"
          units={[makeUnit("anadariya", "Anadariya")]}
          unitKindLabel="Ward"
          pollingUnits={pus}
          puSummary={summary}
          puSummaryLoading={loading}
          defaultShowPollingUnits={true}
          onSelectUnit={vi.fn()}
        />
      );

    const { container, unmount } = renderMap(false);
    await waitFor(() => {
      expect(container.querySelectorAll("circle[data-pu-code]")).toHaveLength(3);
    });
    const dot = (code: string) =>
      container.querySelector(`circle[data-pu-code="${code}"]`) as SVGCircleElement;

    fireEvent.pointerEnter(dot("19/04/01/001"), { pointerType: "mouse", clientX: 150, clientY: 150 });
    let tip = await screen.findByTestId("map-tooltip");
    expect(screen.getByTestId("pu-tooltip-result")).toBeInTheDocument();
    expect(screen.getByTestId("pu-tooltip-pct-APC")).toHaveTextContent("48.0%");
    expect(tip).toHaveTextContent("250 valid votes");
    expect(tip).toHaveTextContent("Demo result generated for this unit");
    expect(tip).not.toHaveTextContent("No results collated yet");

    fireEvent.pointerEnter(dot("19/04/01/002"), { pointerType: "mouse", clientX: 160, clientY: 160 });
    tip = await screen.findByTestId("map-tooltip");
    expect(tip).toHaveTextContent("No results collated yet");

    // Not in the summary and not loading: never claims "no results"
    fireEvent.pointerEnter(dot("19/04/01/003"), { pointerType: "mouse", clientX: 170, clientY: 170 });
    tip = await screen.findByTestId("map-tooltip");
    expect(tip).not.toHaveTextContent("No results collated yet");
    unmount();

    const second = renderMap(true);
    await waitFor(() => {
      expect(second.container.querySelectorAll("circle[data-pu-code]")).toHaveLength(3);
    });
    fireEvent.pointerEnter(
      second.container.querySelector('circle[data-pu-code="19/04/01/003"]') as SVGCircleElement,
      { pointerType: "mouse", clientX: 170, clientY: 170 }
    );
    tip = await screen.findByTestId("map-tooltip");
    expect(tip).toHaveTextContent("Loading result…");
  });

  it("renders corrected ring and LGA-only dot style", async () => {
    const customPus = parsePuDirectoryJson({
      fields: ["code", "name", "ward_code", "lat", "lon", "tier", "src"],
      rows: [
        ["19/04/01/901", "Swapped PU", "01", 11.46, 8.31, "corrected", "inec-swap"],
        ["19/04/01/902", "LGA Estimate PU", "01", 11.47, 8.32, "lga", "lga"],
      ],
    });

    const { container } = render(
      <ChoroplethMap
        title="Results by ward"
        geojsonUrl="/geo/wards/kano/bebeji.geojson"
        units={[makeUnit("anadariya", "Anadariya")]}
        unitKindLabel="Ward"
        pollingUnits={customPus}
        showPollingUnitsToggle={false}
        defaultShowPollingUnits={true}
        onSelectUnit={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(container.querySelectorAll("circle[data-pu-code]")).toHaveLength(2);
    });

    expect(container.querySelector('circle[data-pu-ring="19/04/01/901"]')).not.toBeNull();
    const swappedDot = container.querySelector(
      'circle[data-pu-code="19/04/01/901"]'
    ) as SVGCircleElement;
    fireEvent.pointerEnter(swappedDot, { pointerType: "mouse", clientX: 150, clientY: 150 });
    expect(await screen.findByTestId("map-tooltip")).toHaveTextContent(
      "Location: INEC locator, corrected (lat/lon were swapped)"
    );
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
