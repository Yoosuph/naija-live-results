// The agent app is one static page; screens are chosen by the URL hash so every
// screen works offline from the single cached page.

import type { ReportType } from "./types";

export type AgentRoute =
  | { view: "login" }
  | { view: "home" }
  | { view: "report"; type: ReportType; proxy?: number }
  | { view: "reports" }
  | { view: "team" };

const REPORT_TYPES: readonly ReportType[] = [
  "checkin",
  "opening",
  "accreditation",
  "incident",
  "close",
  "result",
  "collation",
];

export function parseRoute(hash: string): AgentRoute {
  const raw = hash.replace(/^#/, "");
  const [path = "", query = ""] = raw.split("?", 2);
  const parts = path.split("/").filter(Boolean);
  const [first, second] = parts;

  if (first === "login" && parts.length === 1) return { view: "login" };
  if (first === "reports" && parts.length === 1) return { view: "reports" };
  if (first === "team" && parts.length === 1) return { view: "team" };
  if (first === "report" && parts.length === 2 && REPORT_TYPES.includes(second as ReportType)) {
    const proxy = Number(new URLSearchParams(query).get("proxy"));
    const route: AgentRoute = { view: "report", type: second as ReportType };
    return Number.isInteger(proxy) && proxy > 0 ? { ...route, proxy } : route;
  }
  return { view: "home" };
}

export function routeHref(route: AgentRoute): string {
  switch (route.view) {
    case "home":
      return "#/";
    case "report":
      return `#/report/${route.type}${route.proxy === undefined ? "" : `?proxy=${route.proxy}`}`;
    default:
      return `#/${route.view}`;
  }
}

export function navigate(route: AgentRoute): void {
  window.location.hash = routeHref(route);
}
