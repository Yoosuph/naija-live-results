import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnalyticsDashboardBody } from "../AdminAnalyticsClient";
import * as api from "@/lib/api";
import type { AnalyticsHealthPayload, AnalyticsSummaryPayload } from "@/lib/types";

const FIXTURE_SUMMARY: AnalyticsSummaryPayload = {
  range: "today",
  days: ["2026-12-07"],
  live_visitors: 3,
  totals: {
    pageviews: 120,
    unique_visitors: 45,
    avg_time_on_page_s: 42.0,
    single_page_rate_pct: 31.1,
  },
  time_series: [
    { label: "08:00", ts_label: "2026-12-07 08:00 WAT", pageviews: 50, visitors: 20 },
    { label: "09:00", ts_label: "2026-12-07 09:00 WAT", pageviews: 70, visitors: 25 },
  ],
  source_groups: [
    { key: "social", pageviews: 70, visitors: 25 },
    { key: "direct", pageviews: 50, visitors: 20 },
  ],
  referrer_domains: [{ key: "t.co", pageviews: 70, visitors: 25 }],
  utm_sources: [{ key: "x", pageviews: 40, visitors: 15 }],
  utm_mediums: [{ key: "social", pageviews: 40, visitors: 15 }],
  utm_campaigns: [{ key: "election_day", pageviews: 40, visitors: 15 }],
  countries: [{ key: "NG", pageviews: 110, visitors: 40 }],
  ng_states: [
    { key: "Lagos", pageviews: 65, visitors: 22 },
    { key: "Oyo", pageviews: 45, visitors: 18 },
  ],
  cities: [{ key: "Lagos", pageviews: 65, visitors: 22 }],
  top_pages: [{ key: "/2027/presidential/state/lagos", pageviews: 60, visitors: 25 }],
  viewed_states: [{ key: "lagos", pageviews: 60, visitors: 25 }],
  viewed_lgas: [{ key: "lagos/ikeja", pageviews: 25, visitors: 12 }],
  viewed_races: [{ key: "2027 · presidential", pageviews: 120, visitors: 45 }],
  entry_pages: [{ key: "/", pageviews: 80, visitors: 35 }],
  exit_pages: [{ key: "/2027/presidential/state/lagos", pageviews: 50, visitors: 22 }],
  devices: [{ key: "mobile", pageviews: 90, visitors: 34 }],
  browsers: [{ key: "Chrome", pageviews: 85, visitors: 32 }],
  operating_systems: [{ key: "Android", pageviews: 70, visitors: 28 }],
  screen_buckets: [{ key: "<480", pageviews: 75, visitors: 30 }],
  generated_at: "2026-12-07T08:30:00+00:00",
  generated_at_wat: "2026-12-07 09:30:00 WAT",
};

const FIXTURE_HEALTH: AnalyticsHealthPayload = {
  api: {
    requests_5m: 250,
    requests_15m: 600,
    rpm_5m: 50.0,
    rpm_15m: 40.0,
    error_rate_5xx_5m_pct: 0.0,
    error_rate_5xx_15m_pct: 0.17,
    p95_latency_ms: 18.4,
  },
  ingestion: {
    day_wat: "2026-12-07",
    totals_today: {
      results_published_today: 42,
      quarantined_today: 2,
      conflicts_auto_resolved_today: 3,
    },
    agents: [
      {
        source_id: "inec-irev",
        source_name: "INEC IReV",
        source_kind: "official",
        last_run_at: "2026-12-07T08:29:00+00:00",
        last_run_at_wat: "2026-12-07 09:29:00 WAT",
        last_success_at: "2026-12-07T08:29:00+00:00",
        last_success_at_wat: "2026-12-07 09:29:00 WAT",
        results_published_today: 30,
        quarantined_today: 0,
        conflicts_auto_resolved_today: 2,
        circuit_state: "closed",
        last_error: null,
      },
    ],
  },
  generated_at: "2026-12-07T08:30:00+00:00",
  generated_at_wat: "2026-12-07 09:30:00 WAT",
};

describe("AdminAnalyticsClient dashboard", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders traffic metrics, time series SVG, geo tables, API and ingestion health", async () => {
    vi.spyOn(api, "fetchAnalyticsSummary").mockResolvedValue(FIXTURE_SUMMARY);
    vi.spyOn(api, "fetchAnalyticsHealth").mockResolvedValue(FIXTURE_HEALTH);

    render(<AnalyticsDashboardBody token="test-jwt" onAuthExpired={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByTestId("live-visitors-line")).toHaveTextContent("Live now: 3 visitors");
    });

    expect(screen.getByTestId("analytics-total-pageviews")).toHaveTextContent("120");
    expect(screen.getByTestId("analytics-total-visitors")).toHaveTextContent("45");
    expect(screen.getByRole("img", { name: /Pageviews and unique visitors/i })).toBeInTheDocument();
    expect(screen.getByText("t.co")).toBeInTheDocument();
    expect(screen.getByText("Oyo")).toBeInTheDocument();
    expect(screen.getByText("18.4 ms")).toBeInTheDocument();
    expect(screen.getByText("INEC IReV")).toBeInTheDocument();
    expect(screen.getByText("closed")).toBeInTheDocument();
    expect(screen.getByText(/IP geolocation by/i)).toBeInTheDocument();
  });

  it("renders 'No visits recorded yet' empty states when there are zero visits", async () => {
    vi.spyOn(api, "fetchAnalyticsSummary").mockResolvedValue({
      ...FIXTURE_SUMMARY,
      live_visitors: 0,
      totals: {
        pageviews: 0,
        unique_visitors: 0,
        avg_time_on_page_s: 0,
        single_page_rate_pct: 0,
      },
      time_series: [],
      source_groups: [],
      referrer_domains: [],
      utm_sources: [],
      utm_mediums: [],
      utm_campaigns: [],
      countries: [],
      ng_states: [],
      cities: [],
      top_pages: [],
      viewed_states: [],
      viewed_lgas: [],
      viewed_races: [],
      entry_pages: [],
      exit_pages: [],
      devices: [],
      browsers: [],
      operating_systems: [],
      screen_buckets: [],
    });
    vi.spyOn(api, "fetchAnalyticsHealth").mockResolvedValue(FIXTURE_HEALTH);

    render(<AnalyticsDashboardBody token="test-jwt" onAuthExpired={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByTestId("live-visitors-line")).toHaveTextContent("Live now: 0 visitors");
    });

    const emptyNotes = screen.getAllByText("No visits recorded yet");
    expect(emptyNotes.length).toBeGreaterThan(5);
  });
});
