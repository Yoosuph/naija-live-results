import { describe, expect, it } from "vitest";
import { type AgentRoute, parseRoute, routeHref } from "../route";

describe("agent hash routes", () => {
  it("empty and root hashes are home", () => {
    expect(parseRoute("")).toEqual({ view: "home" });
    expect(parseRoute("#/")).toEqual({ view: "home" });
  });

  it("parses a proxy report route", () => {
    expect(parseRoute("#/report/incident?proxy=12")).toEqual({
      view: "report",
      type: "incident",
      proxy: 12,
    });
  });

  it("unknown routes fall back to home", () => {
    expect(parseRoute("#/report/bogus")).toEqual({ view: "home" });
    expect(parseRoute("#/nowhere")).toEqual({ view: "home" });
    expect(parseRoute("#/report/result?proxy=abc")).toEqual({ view: "report", type: "result" });
  });

  it("round-trips every view", () => {
    const routes: AgentRoute[] = [
      { view: "login" },
      { view: "home" },
      { view: "report", type: "opening" },
      { view: "report", type: "result", proxy: 4 },
      { view: "reports" },
      { view: "team" },
    ];
    for (const r of routes) expect(parseRoute(routeHref(r))).toEqual(r);
  });
});
