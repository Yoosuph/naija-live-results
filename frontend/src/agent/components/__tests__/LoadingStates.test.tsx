import "fake-indexeddb/auto";
import { render, screen } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { closeOutboxDb, outboxIdle } from "../../outbox";
import { clearCachedMe } from "../../session";
import { makeMe } from "./fixtures";

const api = vi.hoisted(() => ({
  fetchTeam: vi.fn(),
  fetchProxyBallot: vi.fn(),
  listMyReports: vi.fn(),
}));
vi.mock("../../agent-api", async (original) => ({
  ...(await original<typeof import("../../agent-api")>()),
  ...api,
}));

import { MyReportsView } from "../MyReportsView";
import { ProxyReportScreen, TeamView } from "../TeamView";

const never = () => new Promise<never>(() => {});

beforeEach(async () => {
  await outboxIdle();
  clearCachedMe();
  closeOutboxDb();
  globalThis.indexedDB = new IDBFactory();
  for (const fn of Object.values(api)) fn.mockReset();
});

describe("agent loading states", () => {
  it("team: shows placeholders while loading, the offline note only after a failed load", async () => {
    api.fetchTeam.mockImplementation(never);
    const { unmount } = render(<TeamView />);
    expect(screen.getByRole("status", { name: "Loading…" })).toBeInTheDocument();
    expect(screen.queryByText("Connect to the network to load your team.")).toBeNull();
    unmount();

    api.fetchTeam.mockRejectedValue(new Error("offline"));
    render(<TeamView />);
    expect(await screen.findByText("Connect to the network to load your team.")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Loading…" })).toBeNull();
  });

  it("proxy report: placeholders while the member's ballot loads", async () => {
    api.fetchTeam.mockImplementation(never);
    api.fetchProxyBallot.mockImplementation(never);
    render(<ProxyReportScreen agentId={7} type="checkin" onDone={() => {}} flushNow={async () => {}} />);
    expect(screen.getByRole("status", { name: "Loading…" })).toBeInTheDocument();
  });

  it("my reports: placeholders until the first load finishes", async () => {
    api.listMyReports.mockImplementation(never);
    render(<MyReportsView me={makeMe()} />);
    expect(screen.getByRole("status", { name: "Loading…" })).toBeInTheDocument();
  });
});
