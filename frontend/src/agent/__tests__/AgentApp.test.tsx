import "fake-indexeddb/auto";
import { act, render, screen } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentApp } from "../AgentApp";
import { closeOutboxDb, outboxIdle } from "../outbox";
import { setCachedMe, setToken } from "../session";
import { makeMe } from "../components/__tests__/fixtures";

beforeEach(async () => {
  await outboxIdle();
  localStorage.clear();
  window.location.hash = "";
  closeOutboxDb();
  globalThis.indexedDB = new IDBFactory();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
});
afterEach(() => vi.unstubAllGlobals());

describe("AgentApp", () => {
  it("asks for sign in when there is no token", async () => {
    render(<AgentApp />);
    expect(await screen.findByRole("heading", { name: "Agent sign in" })).toBeInTheDocument();
  });

  it("works offline from the cached profile and switches screens by hash", async () => {
    setToken("tok");
    setCachedMe(makeMe());
    render(<AgentApp />);
    expect(await screen.findByText("Dagwaje Pri. School")).toBeInTheDocument();
    expect(screen.getByText("PDP agent reports — unofficial")).toBeInTheDocument();

    await act(async () => {
      window.location.hash = "#/report/opening";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(await screen.findByRole("heading", { name: "Polling unit opened" })).toBeInTheDocument();
  });

  it("shows the rehearsal label during rehearsal", async () => {
    setToken("tok");
    setCachedMe(
      makeMe({
        election_day: { slug: "drill", name: "Drill", date: "2027-02-20", status: "rehearsal" },
      })
    );
    render(<AgentApp />);
    expect(await screen.findByText("REHEARSAL — simulated data")).toBeInTheDocument();
  });

  it("an expired token sends the agent back to sign in", async () => {
    setToken("old");
    setCachedMe(makeMe());
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "Not authenticated" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        })
      )
    );
    render(<AgentApp />);
    expect(
      await screen.findByText("Your sign-in has expired. Sign in again to send your reports.")
    ).toBeInTheDocument();
  });

  it("opens the incident, result and collation screens", async () => {
    setToken("tok");
    setCachedMe(makeMe());
    render(<AgentApp />);
    await screen.findByText("Dagwaje Pri. School");
    for (const [hash, heading] of [
      ["#/report/incident", "Report an incident"],
      ["#/report/result", "Result sheet (EC8A)"],
    ] as const) {
      await act(async () => {
        window.location.hash = hash;
        window.dispatchEvent(new HashChangeEvent("hashchange"));
      });
      expect(await screen.findByRole("heading", { name: heading })).toBeInTheDocument();
    }
    expect(screen.getByLabelText("Photo of the result sheet (EC8A)")).toBeInTheDocument();
  });

  it("a ward supervisor gets the EC8B collation form", async () => {
    setToken("tok");
    const me = makeMe({ report_types: ["checkin", "incident", "collation"] });
    me.agent.role = "ward";
    me.unit = { ...me.unit, level: "ward", code: "17/06/01", name: "Abaya" };
    setCachedMe(me);
    window.location.hash = "#/report/collation";
    render(<AgentApp />);
    expect(
      await screen.findByRole("heading", { name: "Collation sheet (EC8B / EC8C)" })
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Photo of the collation sheet (EC8B)")).toBeInTheDocument();
  });

  it("shows my reports and a supervisor's team, and enters a report for a team member", async () => {
    setToken("tok");
    const me = makeMe({ report_types: ["checkin", "incident", "collation"] });
    me.agent.role = "ward";
    me.unit = { ...me.unit, level: "ward", code: "17/06/01", name: "Abaya" };
    setCachedMe(me);
    const member = {
      id: 12,
      full_name: "Musa Garba",
      phone: "+2348030000002",
      role: "pu",
      assignment_code: "17/06/01/001",
      unit_name: "Abaya Pri. Sch",
      is_reserve: false,
      last_report_type: null,
      last_report_at: null,
      has_result: false,
    };
    const proxyBallot = {
      unit: { ...makeMe().unit, code: "17/06/01/001", name: "Abaya Pri. Sch" },
      election_day: me.election_day,
      races: me.races,
      report_types: ["checkin", "opening", "accreditation", "incident", "close", "result"],
    };
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/proxy/12/ballot")) return json(proxyBallot);
        if (url.includes("/team")) return json([member]);
        if (url.includes("/reports")) return json([]);
        if (url.includes("/me")) return json(me);
        throw new TypeError("offline");
      })
    );
    render(<AgentApp />);
    await screen.findByText("Abaya");

    await act(async () => {
      window.location.hash = "#/reports";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(await screen.findByRole("heading", { name: "My reports" })).toBeInTheDocument();
    expect(await screen.findByText("No reports yet.")).toBeInTheDocument();

    await act(async () => {
      window.location.hash = "#/team";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(await screen.findByRole("heading", { name: "My team" })).toBeInTheDocument();
    expect(await screen.findByText("Musa Garba")).toBeInTheDocument();

    await act(async () => {
      window.location.hash = "#/report/result?proxy=12";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(await screen.findByText("Entering for Musa Garba — Abaya Pri. Sch")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Result sheet (EC8A)" })).toBeInTheDocument();
  });

  it("a PU agent cannot open the team or proxy screens", async () => {
    setToken("tok");
    setCachedMe(makeMe());
    window.location.hash = "#/report/result?proxy=12";
    render(<AgentApp />);
    expect(await screen.findByText("Dagwaje Pri. School")).toBeInTheDocument();
    expect(screen.queryByText(/Entering for/)).not.toBeInTheDocument();
  });
});

