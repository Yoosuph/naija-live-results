import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { OutboxEvidence, OutboxReport } from "../../outbox";
import type { MyReport, RaceBallot } from "../../types";
import { MyReportsList } from "../MyReportsList";

const races: RaceBallot[] = [
  { id: 5, office: "governorship", name: "Jigawa Governorship", candidates: [] },
];

const server: MyReport[] = [
  {
    uuid: "srv-result",
    type: "result",
    race_id: 5,
    unit_code: "17/06/01/003",
    server_time: "2027-03-06T15:10:00Z",
    flags: ["over_voting"],
    supersedes_uuid: null,
    evidence_count: 2,
    entered_by_agent_id: null,
  },
  {
    uuid: "srv-checkin",
    type: "checkin",
    race_id: null,
    unit_code: "17/06/01/003",
    server_time: "2027-03-06T06:00:00Z",
    flags: [],
    supersedes_uuid: null,
    evidence_count: 0,
    entered_by_agent_id: 77,
  },
];

const failed: OutboxReport = {
  uuid: "local-bad",
  body: {
    uuid: "local-bad",
    type: "incident",
    device_time: "2027-03-06T16:00:00Z",
    payload: {},
  },
  state: "failed",
  error: "payload.description: Field required",
  attempts: 0,
  nextAttemptAt: 0,
  seq: 2,
};
const waiting: OutboxReport = {
  uuid: "local-wait",
  body: { uuid: "local-wait", type: "close", device_time: "2027-03-06T12:00:00Z", payload: {} },
  state: "pending",
  attempts: 1,
  nextAttemptAt: 0,
  seq: 1,
};
const failedFile: OutboxEvidence = {
  uuid: "ev-1",
  meta: { uuid: "ev-1", reportUuid: "srv-result", kind: "video", variant: "original", contentType: "video/mp4" },
  data: null,
  size: 10,
  state: "failed",
  error: "File too large",
  attempts: 0,
  nextAttemptAt: 0,
  seq: 3,
};

describe("MyReportsList", () => {
  it("merges server and phone items newest first with plain status", () => {
    render(
      <MyReportsList
        agentId={1}
        races={races}
        server={server}
        outbox={{ reports: [failed, waiting], evidence: [failedFile] }}
      />
    );
    const items = screen.getAllByRole("listitem");
    expect(items.map((li) => li.getAttribute("data-uuid"))).toEqual([
      "local-bad",
      "srv-result",
      "local-wait",
      "srv-checkin",
    ]);
    expect(
      within(items[0]!).getByText("Could not send: payload.description: Field required")
    ).toBeInTheDocument();
    expect(within(items[1]!).getByText("Jigawa Governorship")).toBeInTheDocument();
    expect(
      within(items[1]!).getByText("More votes used than voters accredited")
    ).toBeInTheDocument();
    expect(within(items[1]!).getByText("2 files")).toBeInTheDocument();
    expect(within(items[1]!).getByText("A file could not be sent: File too large")).toBeInTheDocument();
    expect(within(items[2]!).getByText("Waiting")).toBeInTheDocument();
    expect(within(items[3]!).getByText("Entered by your supervisor")).toBeInTheDocument();
    expect(within(items[3]!).getByText("Sent")).toBeInTheDocument();
  });

  it("does not show a report twice once the server has it", () => {
    const sentLocal: OutboxReport = {
      ...waiting,
      uuid: "srv-result",
      body: { ...waiting.body, uuid: "srv-result" },
      state: "sent",
    };
    render(
      <MyReportsList agentId={1} races={races} server={server} outbox={{ reports: [sentLocal], evidence: [] }} />
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("says a set-aside report was received and the desk will check it", () => {
    const held: MyReport = { ...server[1]!, uuid: "srv-held", quarantined: true };
    const heldOnPhone: OutboxReport = { ...waiting, uuid: "local-held", state: "sent", heldForReview: true };
    render(
      <MyReportsList
        agentId={1}
        races={races}
        server={[held]}
        outbox={{ reports: [heldOnPhone], evidence: [] }}
      />
    );
    expect(screen.getAllByText("Received — the desk will check it")).toHaveLength(2);
  });

  it("says when there is nothing yet", () => {
    render(<MyReportsList agentId={1} races={races} server={[]} outbox={{ reports: [], evidence: [] }} />);
    expect(screen.getByText("No reports yet.")).toBeInTheDocument();
  });
});
