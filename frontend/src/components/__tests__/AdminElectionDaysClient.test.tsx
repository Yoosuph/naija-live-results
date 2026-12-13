import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminElectionDaysPanel } from "../AdminElectionDaysClient";

const DAY = {
  slug: "drill",
  name: "Rehearsal drill",
  date: "2027-02-20",
  status: "rehearsal",
  races: [
    {
      id: 5,
      office: "governorship",
      name: "Jigawa Governorship",
      candidates: [
        { id: 1, party: "PDP", name: "A" },
        { id: 2, party: "APC", name: "B" },
      ],
    },
  ],
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => vi.unstubAllGlobals());

describe("AdminElectionDaysPanel", () => {
  it("offers only the allowed moves and wipes rehearsal data after typing the slug", async () => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
      if (String(url).endsWith("/wipe-rehearsal")) return json({ reports: 4, evidence: 2 });
      if (init.method === "PATCH") return json({ ...DAY, status: "setup" });
      return json([DAY]);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<AdminElectionDaysPanel token="t" />);

    const card = await screen.findByRole("region", { name: "Rehearsal drill" });
    expect(within(card).getByText("Jigawa Governorship")).toBeInTheDocument();
    expect(within(card).getByText("PDP, APC")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Back to setup" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Go live" })).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Close day" })).not.toBeInTheDocument();

    const wipe = within(card).getByRole("button", { name: "Wipe rehearsal data" });
    expect(wipe).toBeDisabled();
    fireEvent.change(within(card).getByLabelText("Type drill to confirm"), { target: { value: "drill" } });
    expect(wipe).toBeEnabled();
    fireEvent.click(wipe);
    expect(await within(card).findByText("Wiped 4 reports and 2 files.")).toBeInTheDocument();
    // The list reloads after the wipe; let it settle before the test ends.
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/election-days")).length).toBe(2)
    );
    const wipeCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/wipe-rehearsal"))!;
    expect(wipeCall[1]?.method).toBe("POST");
  });

  it("adds a race with a constituency and candidates", async () => {
    const setupDay = { ...DAY, status: "setup", races: [] };
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) => {
      if (String(url).endsWith("/races")) return json({ id: 9 }, 201);
      return json([setupDay]);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<AdminElectionDaysPanel token="t" />);
    const card = await screen.findByRole("region", { name: "Rehearsal drill" });
    fireEvent.change(within(card).getByLabelText("Office"), { target: { value: "senate" } });
    fireEvent.change(within(card).getByLabelText("Constituency slug"), { target: { value: "jigawa-north-east" } });
    fireEvent.change(within(card).getByLabelText("Race name"), { target: { value: "Jigawa North-East Senate" } });
    fireEvent.change(within(card).getByLabelText("Party 1"), { target: { value: "pdp" } });
    fireEvent.change(within(card).getByLabelText("Candidate 1"), { target: { value: "A" } });
    fireEvent.click(within(card).getByRole("button", { name: "Add candidate" }));
    fireEvent.change(within(card).getByLabelText("Party 2"), { target: { value: "APC" } });
    fireEvent.change(within(card).getByLabelText("Candidate 2"), { target: { value: "B" } });
    fireEvent.click(within(card).getByRole("button", { name: "Add race" }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/election-days/drill/races"))).toBe(true)
    );
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/election-days")).length).toBe(2)
    );
    const raceCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/races"))!;
    expect(JSON.parse(String(raceCall[1]?.body))).toEqual({
      office: "senate",
      constituency_slug: "jigawa-north-east",
      name: "Jigawa North-East Senate",
      candidates: [
        { party: "PDP", name: "A" },
        { party: "APC", name: "B" },
      ],
    });
  });
});
