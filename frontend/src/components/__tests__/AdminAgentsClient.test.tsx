import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminAgentsPanel, splitCsvBatches } from "../AdminAgentsClient";

const HEADER = "full_name,phone,role,assignment_code,is_reserve";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type Call = { url: string; init: RequestInit };
let calls: Call[];

function stubApi(importResponses: unknown[]) {
  calls = [];
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url: String(url), init });
      if (String(url).includes("/api/admin/agents/import")) return json(importResponses[i++]);
      if (String(url).includes("/api/admin/agents")) return json({ items: [], total: 0 });
      throw new Error(`unexpected ${url}`);
    })
  );
}

/** The roster reloads after an import; let that finish before the test ends. */
async function waitForRosterRefresh() {
  await waitFor(() =>
    expect(calls.filter((c) => c.url.includes("/api/admin/agents?")).length).toBeGreaterThanOrEqual(2)
  );
}

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:pins");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

describe("splitCsvBatches", () => {
  it("repeats the header and keeps original line numbers via line_offset", () => {
    const rows = Array.from({ length: 1200 }, (_, i) => `Agent ${i},+23480${String(i).padStart(8, "0")},pu,17/06/01/001,no`);
    const batches = splitCsvBatches([HEADER, ...rows, ""].join("\r\n"));
    expect(batches.map((b) => b.lineOffset)).toEqual([0, 500, 1000]);
    expect(batches.map((b) => b.csv.split("\n").length)).toEqual([501, 501, 201]);
    for (const b of batches) expect(b.csv.split("\n")[0]).toBe(HEADER);
  });
});

describe("AdminAgentsPanel import", () => {
  it("shows PINs once with a downloadable PIN sheet and errors by line", async () => {
    stubApi([
      {
        created: [
          { id: 1, full_name: "Aisha Bello", phone: "+2348030000001", role: "pu", assignment_code: "17/06/01/003", is_reserve: false, pin: "482916" },
          { id: 2, full_name: "Bello, Musa", phone: "+2348030000002", role: "ward", assignment_code: "17/06/01", is_reserve: false, pin: "730158" },
        ],
        errors: [{ line: 3, error: "Phone already registered" }],
      },
    ]);
    render(<AdminAgentsPanel token="staff-tok" />);
    fireEvent.change(screen.getByLabelText("Agent CSV"), {
      target: { value: `${HEADER}\nAisha Bello,08030000001,pu,17/06/01/003,no\nx,08030000001,pu,17/06/01/001,no\n"Bello, Musa",08030000002,ward,17/06/01,no` },
    });
    fireEvent.click(screen.getByRole("button", { name: "Import agents" }));

    const pins = await screen.findByRole("table", { name: "New agents and PINs" });
    expect(within(pins).getByText("482916")).toBeInTheDocument();
    expect(within(pins).getByText("730158")).toBeInTheDocument();
    expect(screen.getByText("Line 3: Phone already registered")).toBeInTheDocument();
    expect(screen.getByText(/cannot be shown again/)).toBeInTheDocument();
    await waitForRosterRefresh();

    const importCall = calls.find((c) => c.url.includes("/import"))!;
    expect(new Headers(importCall.init.headers).get("Authorization")).toBe("Bearer staff-tok");
    expect(JSON.parse(String(importCall.init.body)).line_offset).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: "Download PIN sheet (CSV)" }));
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0]![0] as Blob;
    const text = new TextDecoder().decode(await blob.arrayBuffer());
    expect(text.trim().split("\n")).toEqual([
      "full_name,phone,role,assignment_code,pin",
      "Aisha Bello,+2348030000001,pu,17/06/01/003,482916",
      '"Bello, Musa",+2348030000002,ward,17/06/01,730158',
    ]);
  });

  it("sends a 1,200-row file as three batches with progress", async () => {
    stubApi([
      { created: [], errors: [] },
      { created: [], errors: [] },
      { created: [], errors: [{ line: 1102, error: "Unknown unit code 17/99/01/001" }] },
    ]);
    render(<AdminAgentsPanel token="t" />);
    const rows = Array.from({ length: 1200 }, (_, i) => `A ${i},+2348${String(i).padStart(9, "0")},pu,17/06/01/001,no`);
    fireEvent.change(screen.getByLabelText("Agent CSV"), { target: { value: [HEADER, ...rows].join("\n") } });
    fireEvent.click(screen.getByRole("button", { name: "Import agents" }));
    expect(await screen.findByText("Line 1102: Unknown unit code 17/99/01/001")).toBeInTheDocument();
    const offsets = calls
      .filter((c) => c.url.includes("/import"))
      .map((c) => JSON.parse(String(c.init.body)).line_offset);
    expect(offsets).toEqual([0, 500, 1000]);
    expect(screen.getByText("Batch 3 of 3 done")).toBeInTheDocument();
    await waitForRosterRefresh();
  });
});
