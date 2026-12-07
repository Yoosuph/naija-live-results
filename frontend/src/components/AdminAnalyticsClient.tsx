"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchAnalyticsHealth, fetchAnalyticsSummary } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import type {
  AnalyticsCountItem,
  AnalyticsHealthPayload,
  AnalyticsSummaryPayload,
  AnalyticsTimeSeriesPoint,
} from "@/lib/types";
import { AdminAuthShell } from "./AdminAuthShell";

type RangeOption = "today" | "7d" | "30d";

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0s";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

function TrafficTimeSeriesChart({
  series,
  range,
}: {
  series: AnalyticsTimeSeriesPoint[];
  range: RangeOption;
}) {
  const totalViews = series.reduce((acc, pt) => acc + pt.pageviews, 0);
  if (series.length === 0 || totalViews === 0) {
    return (
      <div className="border border-[#EEEEEE] bg-[#FAFAFA] py-10 text-center text-[13px] text-[#787878]">
        No visits recorded yet
      </div>
    );
  }

  const width = 760;
  const height = 190;
  const padLeft = 42;
  const padRight = 12;
  const padTop = 14;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxY = Math.max(1, ...series.map((p) => p.pageviews));
  const stepX = plotW / Math.max(1, series.length);
  const barW = Math.max(4, Math.min(28, stepX * 0.65));

  const yTicks = [0, Math.ceil(maxY / 2), maxY];
  const labelStride = range === "30d" ? 5 : range === "today" ? 4 : 1;

  const linePoints = series
    .map((pt, idx) => {
      const cx = padLeft + idx * stepX + stepX / 2;
      const cy = padTop + plotH - (pt.visitors / maxY) * plotH;
      return `${cx.toFixed(1)},${cy.toFixed(1)}`;
    })
    .join(" ");

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#666666]">
        <span>
          {range === "today" ? "Hourly traffic today (WAT)" : `Daily traffic (${range}, WAT)`}
        </span>
        <span className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-2.5 bg-[#CCCCCC]" aria-hidden="true" />
            Pageviews
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-[2px] bg-[#333333]" aria-hidden="true" />
            Unique visitors
          </span>
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto border border-[#EEEEEE] bg-white"
        role="img"
        aria-label="Pageviews and unique visitors over time"
      >
        {yTicks.map((tick, idx) => {
          const y = padTop + plotH - (tick / maxY) * plotH;
          return (
            <g key={`${tick}-${idx}`}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                stroke="#EEEEEE"
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 3.5}
                textAnchor="end"
                fontSize="10"
                fill="#787878"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {series.map((pt, idx) => {
          const barH = (pt.pageviews / maxY) * plotH;
          const x = padLeft + idx * stepX + (stepX - barW) / 2;
          const y = padTop + plotH - barH;
          return (
            <g key={pt.ts_label}>
              <rect x={x} y={y} width={barW} height={barH} fill="#CCCCCC">
                <title>{`${pt.ts_label}: ${pt.pageviews} pageviews, ${pt.visitors} visitors`}</title>
              </rect>
              {idx % labelStride === 0 && (
                <text
                  x={padLeft + idx * stepX + stepX / 2}
                  y={height - 8}
                  textAnchor="middle"
                  fontSize="10"
                  fill="#666666"
                >
                  {pt.label}
                </text>
              )}
            </g>
          );
        })}

        <polyline
          fill="none"
          stroke="#333333"
          strokeWidth="2"
          points={linePoints}
        />
      </svg>
    </div>
  );
}

function BreakdownTable({
  title,
  keyLabel,
  items,
  formatKey,
}: {
  title: string;
  keyLabel: string;
  items: AnalyticsCountItem[];
  formatKey?: (key: string) => string;
}) {
  const maxViews = Math.max(1, ...items.map((item) => item.pageviews));

  return (
    <section className="space-y-2" aria-label={title}>
      <h3 className="text-[16px] font-bold text-[#333333] dotted-line pb-1">{title}</h3>
      {items.length === 0 ? (
        <p className="text-[12.6px] text-[#787878] py-2">No visits recorded yet</p>
      ) : (
        <div className="table-scroll overflow-x-auto">
          <table className="w-full text-left border-collapse text-[12px] tabular-nums">
            <thead>
              <tr className="border-b border-[#DDDDDD] text-[10.5px] uppercase tracking-[0.05em] text-[#666666]">
                <th className="py-1.5 pr-2 font-normal">{keyLabel}</th>
                <th className="py-1.5 px-2 text-right font-normal">Views</th>
                <th className="py-1.5 pl-2 text-right font-normal">Visitors</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEEEEE]">
              {items.map((item) => {
                const barPct = Math.max(2, Math.round((item.pageviews / maxViews) * 100));
                const displayKey = formatKey ? formatKey(item.key) : item.key;
                return (
                  <tr key={item.key}>
                    <td className="py-1.5 pr-2 text-[#333333]">
                      <div className="font-medium break-all">{displayKey}</div>
                      <div className="w-full h-[4px] bg-[#EEEEEE] mt-1">
                        <div
                          className="h-[4px] bg-[#333333]"
                          style={{ width: `${barPct}%` }}
                        />
                      </div>
                    </td>
                    <td className="py-1.5 px-2 text-right font-semibold text-[#333333] whitespace-nowrap align-top">
                      {formatNumber(item.pageviews)}
                    </td>
                    <td className="py-1.5 pl-2 text-right text-[#666666] whitespace-nowrap align-top">
                      {formatNumber(item.visitors)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function AnalyticsDashboardBody({
  token,
  onAuthExpired,
}: {
  token: string;
  onAuthExpired: () => void;
}) {
  const [range, setRange] = useState<RangeOption>("today");
  const [summary, setSummary] = useState<AnalyticsSummaryPayload | null>(null);
  const [health, setHealth] = useState<AnalyticsHealthPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(
    async (selectedRange: RangeOption) => {
      if (!token) return;
      try {
        const [sumRes, healthRes] = await Promise.all([
          fetchAnalyticsSummary(token, selectedRange),
          fetchAnalyticsHealth(token),
        ]);
        setSummary(sumRes);
        setHealth(healthRes);
        setError(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to load analytics";
        setError(msg);
        if (msg.includes("401")) {
          onAuthExpired();
        }
      } finally {
        setLoading(false);
      }
    },
    [token, onAuthExpired]
  );

  useEffect(() => {
    setLoading(true);
    void loadAll(range);
  }, [loadAll, range]);

  // Refresh live visitor count + dashboard every 15 seconds
  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadAll(range);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [loadAll, range]);

  return (
    <div className="space-y-8">
      {error && (
        <div
          role="alert"
          className="border border-[#B5443B] bg-white px-4 py-2.5 text-[13px] text-[#B5443B]"
        >
          {error}
        </div>
      )}

      {/* Range picker & Live now line */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEEEEE] pb-3">
        <div className="flex items-center gap-2 text-[13px]" role="group" aria-label="Time range">
          {(
            [
              { key: "today", label: "Today" },
              { key: "7d", label: "7 days" },
              { key: "30d", label: "30 days" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setRange(opt.key)}
              className={`px-3 py-1 border text-[12px] cursor-pointer ${
                range === opt.key
                  ? "border-[#333333] bg-[#333333] text-white font-bold"
                  : "border-[#CCCCCC] bg-white text-[#333333] hover:bg-[#F4F4F4]"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[13px] tabular-nums">
          <span data-testid="live-visitors-line" className="font-semibold text-[#333333]">
            Live now: {summary ? formatNumber(summary.live_visitors) : "0"}{" "}
            {summary?.live_visitors === 1 ? "visitor" : "visitors"}
          </span>
          {summary?.generated_at_wat && (
            <span className="text-[12px] text-[#787878]">
              Updated {summary.generated_at_wat}
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadAll(range)}
            disabled={loading}
            className="px-2.5 py-1 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[12px] font-semibold text-[#333333] cursor-pointer"
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      {summary && (
        <>
          {/* Totals Strip */}
          <section aria-label="Traffic totals">
            <div className="grid grid-cols-2 sm:grid-cols-4 border border-[#DDDDDD] divide-y sm:divide-y-0 sm:divide-x divide-[#DDDDDD]">
              <div className="p-3.5">
                <div className="text-[11px] uppercase tracking-[0.05em] text-[#666666]">
                  Pageviews
                </div>
                <div
                  data-testid="analytics-total-pageviews"
                  className="text-[24px] font-bold text-[#333333] tabular-nums mt-0.5"
                >
                  {formatNumber(summary.totals.pageviews)}
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] uppercase tracking-[0.05em] text-[#666666]">
                  Unique visitors
                </div>
                <div
                  data-testid="analytics-total-visitors"
                  className="text-[24px] font-bold text-[#333333] tabular-nums mt-0.5"
                >
                  {formatNumber(summary.totals.unique_visitors)}
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] uppercase tracking-[0.05em] text-[#666666]">
                  Avg time on page
                </div>
                <div className="text-[24px] font-bold text-[#333333] tabular-nums mt-0.5">
                  {formatDuration(summary.totals.avg_time_on_page_s)}
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] uppercase tracking-[0.05em] text-[#666666]">
                  Single-page visits
                </div>
                <div className="text-[24px] font-bold text-[#333333] tabular-nums mt-0.5">
                  {summary.totals.single_page_rate_pct.toFixed(1)}%
                </div>
              </div>
            </div>
          </section>

          {/* Time Series SVG Chart */}
          <section aria-label="Traffic over time">
            <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-3">
              Visits over time
            </h3>
            <TrafficTimeSeriesChart series={summary.time_series} range={range} />
          </section>

          {/* Traffic Sources & UTM */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            <BreakdownTable
              title="Traffic source groups"
              keyLabel="Channel"
              items={summary.source_groups}
              formatKey={(k) => k.charAt(0).toUpperCase() + k.slice(1)}
            />
            <BreakdownTable
              title="Top referrer domains"
              keyLabel="Domain"
              items={summary.referrer_domains}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            <BreakdownTable
              title="UTM sources"
              keyLabel="utm_source"
              items={summary.utm_sources}
            />
            <BreakdownTable
              title="UTM mediums"
              keyLabel="utm_medium"
              items={summary.utm_mediums}
            />
            <BreakdownTable
              title="UTM campaigns"
              keyLabel="utm_campaign"
              items={summary.utm_campaigns}
            />
          </div>

          {/* Geography */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            <BreakdownTable
              title="Top countries"
              keyLabel="Country"
              items={summary.countries}
            />
            <BreakdownTable
              title="Top Nigerian states"
              keyLabel="State"
              items={summary.ng_states}
            />
            <BreakdownTable
              title="Top Nigerian cities"
              keyLabel="City"
              items={summary.cities}
            />
          </div>

          {/* Pages & Viewed Elections */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            <BreakdownTable title="Top pages" keyLabel="Path" items={summary.top_pages} />
            <BreakdownTable
              title="Top viewed races"
              keyLabel="Race"
              items={summary.viewed_races}
            />
            <BreakdownTable
              title="Top viewed states"
              keyLabel="State"
              items={summary.viewed_states}
            />
            <BreakdownTable
              title="Top viewed LGAs"
              keyLabel="LGA"
              items={summary.viewed_lgas}
            />
          </div>

          {/* Entry & Exit */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            <BreakdownTable title="Entry pages" keyLabel="Path" items={summary.entry_pages} />
            <BreakdownTable title="Exit pages" keyLabel="Path" items={summary.exit_pages} />
          </div>

          {/* Devices / Browsers / OS / Screen */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
            <BreakdownTable title="Devices" keyLabel="Device" items={summary.devices} />
            <BreakdownTable title="Browsers" keyLabel="Browser" items={summary.browsers} />
            <BreakdownTable title="OS" keyLabel="System" items={summary.operating_systems} />
            <BreakdownTable
              title="Screen widths"
              keyLabel="Width (px)"
              items={summary.screen_buckets}
            />
          </div>
        </>
      )}

      {/* API Health & Ingestion Health */}
      {health && (
        <div className="space-y-8 pt-2 border-t border-[#DDDDDD]">
          <section aria-label="API health">
            <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-3">
              API health
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 border border-[#DDDDDD] divide-y sm:divide-y-0 sm:divide-x divide-[#DDDDDD] tabular-nums">
              <div className="p-3">
                <div className="text-[11px] uppercase tracking-[0.05em] text-[#666666]">
                  Req / min (5m)
                </div>
                <div className="text-[20px] font-bold text-[#333333] mt-0.5">
                  {health.api.rpm_5m.toFixed(1)}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] uppercase tracking-[0.05em] text-[#666666]">
                  Req / min (15m)
                </div>
                <div className="text-[20px] font-bold text-[#333333] mt-0.5">
                  {health.api.rpm_15m.toFixed(1)}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] uppercase tracking-[0.05em] text-[#666666]">
                  5xx error rate (15m)
                </div>
                <div className="text-[20px] font-bold text-[#333333] mt-0.5">
                  {health.api.error_rate_5xx_15m_pct.toFixed(2)}%
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] uppercase tracking-[0.05em] text-[#666666]">
                  p95 latency
                </div>
                <div className="text-[20px] font-bold text-[#333333] mt-0.5">
                  {health.api.p95_latency_ms.toFixed(1)} ms
                </div>
              </div>
            </div>
          </section>

          <section aria-label="Ingestion health">
            <div className="dotted-line pb-1 mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-[19.6px] font-bold text-[#333333]">
                Ingestion health ({health.ingestion.day_wat} WAT)
              </h3>
              <div className="text-[12px] text-[#666666] tabular-nums space-x-3">
                <span>
                  Published today:{" "}
                  <strong className="text-[#333333]">
                    {formatNumber(health.ingestion.totals_today.results_published_today)}
                  </strong>
                </span>
                <span>
                  Quarantined today:{" "}
                  <strong className="text-[#333333]">
                    {formatNumber(health.ingestion.totals_today.quarantined_today)}
                  </strong>
                </span>
                <span>
                  Auto-resolved today:{" "}
                  <strong className="text-[#333333]">
                    {formatNumber(health.ingestion.totals_today.conflicts_auto_resolved_today)}
                  </strong>
                </span>
              </div>
            </div>

            <div className="table-scroll overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12px] tabular-nums">
                <thead>
                  <tr className="border-b-2 border-[#EEEEEE] text-[10.5px] uppercase tracking-[0.05em] text-[#666666]">
                    <th className="py-2 pr-3 font-normal">Agent</th>
                    <th className="py-2 px-2 font-normal">Last run (WAT)</th>
                    <th className="py-2 px-2 font-normal">Last success (WAT)</th>
                    <th className="py-2 px-2 text-right font-normal">Published today</th>
                    <th className="py-2 px-2 text-right font-normal">Quarantined</th>
                    <th className="py-2 px-2 text-right font-normal">Auto-resolved</th>
                    <th className="py-2 pl-2 font-normal">Circuit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEEEEE]">
                  {health.ingestion.agents.map((agent) => (
                    <tr key={agent.source_id} className="hover:bg-[#FAFAFA]">
                      <td className="py-2 pr-3">
                        <div className="font-semibold text-[#333333]">{agent.source_name}</div>
                        <div className="text-[11px] text-[#787878]">
                          {agent.source_id} · {agent.source_kind}
                        </div>
                      </td>
                      <td className="py-2 px-2 text-[#666666] whitespace-nowrap">
                        {agent.last_run_at_wat ?? "—"}
                      </td>
                      <td className="py-2 px-2 text-[#666666] whitespace-nowrap">
                        {agent.last_success_at_wat ?? "—"}
                      </td>
                      <td className="py-2 px-2 text-right font-semibold text-[#333333]">
                        {formatNumber(agent.results_published_today)}
                      </td>
                      <td className="py-2 px-2 text-right text-[#333333]">
                        {formatNumber(agent.quarantined_today)}
                      </td>
                      <td className="py-2 px-2 text-right text-[#333333]">
                        {formatNumber(agent.conflicts_auto_resolved_today)}
                      </td>
                      <td className="py-2 pl-2 uppercase text-[11px] font-bold text-[#333333] whitespace-nowrap">
                        {agent.circuit_state}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      <p className="border-t border-[#EEEEEE] pt-4 text-[12px] text-[#787878]">
        IP geolocation by{" "}
        <a
          href="https://db-ip.com"
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#4774CC] hover:underline"
        >
          DB-IP
        </a>
        , CC BY 4.0 · All dates and times in WAT (Africa/Lagos). No cookies or persistent device
        identifiers are stored.
      </p>
    </div>
  );
}

export function AdminAnalyticsClient() {
  return (
    <AdminAuthShell
      activeTab="analytics"
      title="Admin traffic & health"
      subtitle="Privacy-friendly first-party visit metrics, traffic sources, Nigerian geolocation, API health, and automated agent status."
    >
      {({ token, onAuthExpired }) => (
        <AnalyticsDashboardBody token={token} onAuthExpired={onAuthExpired} />
      )}
    </AdminAuthShell>
  );
}
