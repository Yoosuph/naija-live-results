import "fake-indexeddb/auto";
import { render, screen } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeOutboxDb, enqueueReport, outboxIdle } from "../../outbox";
import { HomeView } from "../HomeView";
import { makeMe } from "./fixtures";

beforeEach(async () => {
  await outboxIdle();
  closeOutboxDb();
  globalThis.indexedDB = new IDBFactory();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            uuid: "srv-1",
            type: "checkin",
            race_id: null,
            unit_code: "17/06/01/003",
            server_time: "2027-03-06T06:05:00Z",
            flags: [],
            supersedes_uuid: null,
            evidence_count: 0,
            entered_by_agent_id: null,
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    )
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("HomeView", () => {
  it("shows the unit and a checklist with sent and waiting reports", async () => {
    await enqueueReport({
      uuid: "local-1",
      type: "opening",
      device_time: "2027-03-06T07:50:00Z",
      payload: {},
    });
    render(<HomeView me={makeMe()} />);
    expect(screen.getByText("Dagwaje Pri. School")).toBeInTheDocument();
    expect(screen.getByText(/17\/06\/01\/003/)).toBeInTheDocument();
    expect(await screen.findByText("Sent 07:05")).toBeInTheDocument();
    expect(await screen.findByText(/waiting to send/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Report an incident/ })).toHaveAttribute(
      "href",
      "#/report/incident"
    );
    expect(screen.queryByRole("link", { name: "My team" })).not.toBeInTheDocument();
  });

  it("points to the next report to send, counting saved ones as done", async () => {
    await enqueueReport({
      uuid: "local-1",
      type: "opening",
      device_time: "2027-03-06T07:50:00Z",
      payload: {},
    });
    render(<HomeView me={makeMe()} />);
    // Arrived was sent, opening is saved on the phone: accreditation is next.
    const next = await screen.findByRole("link", { name: /Next: Accreditation count/ });
    expect(next).toHaveAttribute("href", "#/report/accreditation");
  });

  it("shows no Next button when the server cannot be reached", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await enqueueReport({
      uuid: "local-1",
      type: "opening",
      device_time: "2027-03-06T07:50:00Z",
      payload: {},
    });
    render(<HomeView me={makeMe()} />);
    // The saved report shows once loading is done; the server list never arrives.
    expect(await screen.findByText(/waiting to send/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Next:/ })).not.toBeInTheDocument();
    expect(screen.queryByText("All your reports for today are in.")).not.toBeInTheDocument();
  });

  it("says every report is in once the checklist is done", async () => {
    render(<HomeView me={{ ...makeMe(), report_types: ["checkin", "incident"] }} />);
    expect(await screen.findByText("All your reports for today are in.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Next:/ })).not.toBeInTheDocument();
  });

  it("says reporting is not open when there is no election day", () => {
    render(<HomeView me={makeMe({ election_day: null, races: [] })} />);
    expect(
      screen.getByText("Reporting is not open yet. Your coordinator will tell you when.")
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Report an incident/ })).not.toBeInTheDocument();
  });

  it("supervisors get a team link", () => {
    const me = makeMe();
    me.agent.role = "ward";
    render(<HomeView me={{ ...me, report_types: ["checkin", "incident", "collation"] }} />);
    expect(screen.getByRole("link", { name: "My team" })).toHaveAttribute("href", "#/team");
  });
});
