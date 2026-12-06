"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  LogOut,
  PlayCircle,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import {
  fetchAdminReviewQueue,
  rejectAdminDataPoint,
  triggerDemoIngest,
  verifyAdminDataPoint,
} from "@/lib/api";
import type { AdminReviewPayload } from "@/lib/types";
import { DataStatusBadge, PartyChip } from "./StatusBadges";

const SESSION_KEY = "naija_admin_token";

export function AdminReviewClient() {
  const [token, setToken] = useState<string>("");
  const [tokenInput, setTokenInput] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<"pending" | "conflict" | "unofficial" | "all">(
    "pending"
  );
  const [data, setData] = useState<AdminReviewPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [ingestBusy, setIngestBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [flashMessage, setFlashMessage] = useState<string | null>(null);
  const [notesById, setNotesById] = useState<Record<number, string>>({});

  const loadQueue = useCallback(
    async (authToken: string, filter = statusFilter) => {
      if (!authToken) return;
      setLoading(true);
      setError(null);
      try {
        const res = await fetchAdminReviewQueue(authToken, filter);
        setData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load admin review queue");
        setData(null);
      } finally {
        setLoading(false);
      }
    },
    [statusFilter]
  );

  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(SESSION_KEY) ?? "";
      if (saved) {
        setToken(saved);
        void loadQueue(saved, statusFilter);
      }
    } catch {
      // sessionStorage unavailable
    }
  }, [loadQueue, statusFilter]);

  function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = tokenInput.trim();
    if (!cleaned) return;
    try {
      window.sessionStorage.setItem(SESSION_KEY, cleaned);
    } catch {
      // ignore
    }
    setToken(cleaned);
    setTokenInput("");
    void loadQueue(cleaned, statusFilter);
  }

  function handleLogout() {
    try {
      window.sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
    setToken("");
    setData(null);
    setError(null);
    setFlashMessage(null);
  }

  async function handleVerify(datapointId: number, rejectCompeting = true) {
    if (!token) return;
    setBusyId(datapointId);
    setFlashMessage(null);
    try {
      const res = await verifyAdminDataPoint(token, datapointId, {
        notes: notesById[datapointId]?.trim() || "Verified against Form EC8A / INEC IReV",
        reject_competing: rejectCompeting,
      });
      setFlashMessage(
        `Verified datapoint #${res.id}${
          res.superseded_count > 0 ? ` (superseded ${res.superseded_count} competing record)` : ""
        }.`
      );
      await loadQueue(token, statusFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verify failed");
    } finally {
      setBusyId(null);
    }
  }

  async function handleReject(datapointId: number) {
    if (!token) return;
    setBusyId(datapointId);
    setFlashMessage(null);
    try {
      const res = await rejectAdminDataPoint(token, datapointId, {
        notes: notesById[datapointId]?.trim() || "Rejected during editorial review",
      });
      setFlashMessage(`Rejected datapoint #${res.id}.`);
      await loadQueue(token, statusFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reject failed");
    } finally {
      setBusyId(null);
    }
  }

  async function handleTriggerIngest() {
    if (!token) return;
    setIngestBusy(true);
    setFlashMessage(null);
    try {
      const res = await triggerDemoIngest(token);
      setFlashMessage(
        `Demo ingestion complete: ${res.results_parsed} results parsed, ${res.datapoints_created} datapoints saved.`
      );
      await loadQueue(token, statusFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ingestion trigger failed");
    } finally {
      setIngestBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <section className="bg-[#0E1F35] text-white rounded-2xl p-5 sm:p-6 shadow-md">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <p className="eyebrow text-[#E0221E]">EDITORIAL MODERATION</p>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight mt-0.5">
              Admin Verification &amp; Conflict Review
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 mt-1">
              Review unofficial media/partner/LLM datapoints, resolve source conflicts side by side,
              and verify figures against INEC IReV sheets.
            </p>
          </div>
          {token && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleTriggerIngest}
                disabled={ingestBusy}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#10B981] hover:bg-emerald-600 text-[#0E1F35] text-xs font-bold disabled:opacity-60"
              >
                <PlayCircle className="w-4 h-4" aria-hidden="true" />
                {ingestBusy ? "Running Ingest…" : "Run Demo Ingest"}
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#162A45] hover:bg-white/15 border border-white/15 text-xs font-semibold"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                Sign out
              </button>
            </div>
          )}
        </div>
      </section>

      {!token ? (
        <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6 max-w-lg mx-auto space-y-4">
          <div className="flex items-center gap-2.5">
            <span className="w-10 h-10 rounded-xl bg-[#0E1F35] text-white flex items-center justify-center">
              <KeyRound className="w-5 h-5" aria-hidden="true" />
            </span>
            <div>
              <p className="eyebrow text-[#E0221E]">SHARED-SECRET AUTH</p>
              <h2 className="text-lg font-bold text-[#0E1F35]">Enter Admin Token</h2>
            </div>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            Enter the backend <code className="bg-slate-100 px-1.5 py-0.5 rounded">ADMIN_TOKEN</code>{" "}
            configured in <code className="bg-slate-100 px-1.5 py-0.5 rounded">backend/.env</code>.
            Your token is kept only in browser <code className="bg-slate-100 px-1 rounded">sessionStorage</code>{" "}
            for this tab session.
          </p>

          <form onSubmit={handleLogin} className="space-y-3">
            <div>
              <label htmlFor="admin-token-input" className="block text-xs font-semibold text-slate-700 mb-1">
                Admin token
              </label>
              <input
                id="admin-token-input"
                type="password"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="Paste ADMIN_TOKEN…"
                required
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#E0221E]"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 px-4 rounded-xl bg-[#0E1F35] hover:bg-[#162A45] text-white text-sm font-bold transition-colors"
            >
              Unlock Review Queue
            </button>
          </form>
        </section>
      ) : (
        <div className="space-y-6">
          {flashMessage && (
            <div
              role="status"
              className="rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs sm:text-sm text-emerald-900 font-medium"
            >
              {flashMessage}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-xs sm:text-sm text-red-900 flex items-center justify-between gap-2"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={handleLogout}
                className="text-xs font-bold underline"
              >
                Re-enter token
              </button>
            </div>
          )}

          {/* Filter & Refresh Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 bg-white p-1 rounded-xl border border-slate-200">
              {(["pending", "conflict", "unofficial", "all"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => {
                    setStatusFilter(f);
                    void loadQueue(token, f);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors ${
                    statusFilter === f
                      ? "bg-[#0E1F35] text-white"
                      : "text-slate-600 hover:text-[#0E1F35]"
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void loadQueue(token, statusFilter)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-semibold text-[#0E1F35]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh Queue
            </button>
          </div>

          {/* Side-by-side Conflicts */}
          {data && (
            <>
              <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="eyebrow text-[#E0221E]">01 · SOURCE CONFLICTS</p>
                    <h2 className="text-lg font-bold text-[#0E1F35] mt-0.5">
                      Disagreeing Tallies ({data.conflicts.length})
                    </h2>
                  </div>
                </div>

                {data.conflicts.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No active conflicts requiring side-by-side resolution.
                  </p>
                ) : (
                  <div className="space-y-4">
                    {data.conflicts.map((group) => {
                      const first = group.options[0];
                      return (
                        <div
                          key={group.conflict_key}
                          className="rounded-2xl border border-red-200 bg-red-50/40 p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <ShieldAlert className="w-4 h-4 text-[#E0221E]" aria-hidden="true" />
                              <span className="font-bold text-sm text-[#0E1F35]">
                                {first?.state_slug}/{first?.lga_slug}/{first?.ward_slug}/
                                {first?.pu_code ?? "unit"}
                              </span>
                              {first?.party && (
                                <PartyChip party={first.party} color="#0E1F35" size="xs" />
                              )}
                              <span className="text-xs text-slate-600">{first?.candidate_name}</span>
                            </div>
                            <span className="text-[11px] font-mono text-slate-500">
                              {group.conflict_key}
                            </span>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {group.options.map((opt) => (
                              <div
                                key={opt.id}
                                className="rounded-xl bg-white border border-slate-200 p-3.5 space-y-2.5"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <p className="font-bold text-sm text-[#0E1F35]">
                                      {opt.source_name}{" "}
                                      <span className="text-[11px] font-normal text-slate-500">
                                        ({opt.source_kind})
                                      </span>
                                    </p>
                                    <p className="text-xs text-slate-500">
                                      Confidence {(opt.confidence * 100).toFixed(0)}% ·{" "}
                                      {opt.fetched_at_wat ?? opt.fetched_at}
                                    </p>
                                  </div>
                                  <p className="text-xl font-extrabold text-[#0E1F35] tabular-nums">
                                    {opt.votes.toLocaleString("en-GB")} votes
                                  </p>
                                </div>

                                <a
                                  href={opt.source_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-[#E0221E] break-all"
                                >
                                  {opt.source_url}
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                </a>

                                <div className="flex items-center gap-2 pt-1">
                                  <button
                                    type="button"
                                    disabled={busyId === opt.id}
                                    onClick={() => void handleVerify(opt.id, true)}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    Pick &amp; Verify (Matches IReV)
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyId === opt.id}
                                    onClick={() => void handleReject(opt.id)}
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-red-100 text-slate-700 hover:text-red-800 text-xs font-semibold disabled:opacity-50"
                                  >
                                    <XCircle className="w-3.5 h-3.5" />
                                    Reject
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Queue Table */}
              <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
                <div>
                  <p className="eyebrow text-[#E0221E]">02 · INGESTED DATAPOINTS QUEUE</p>
                  <h2 className="text-lg font-bold text-[#0E1F35] mt-0.5">
                    Datapoints ({data.datapoints.length})
                  </h2>
                </div>

                <div className="table-scroll overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                        <th className="py-2 pr-3">ID / Unit</th>
                        <th className="py-2 px-3">Candidate</th>
                        <th className="py-2 px-3 text-right">Votes</th>
                        <th className="py-2 px-3">Source</th>
                        <th className="py-2 px-3">Status</th>
                        <th className="py-2 px-3">Verification Note</th>
                        <th className="py-2 pl-3">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.datapoints.slice(0, 60).map((dp) => (
                        <tr key={dp.id} className="hover:bg-slate-50">
                          <td className="py-2.5 pr-3">
                            <span className="font-mono text-slate-500 mr-1">#{dp.id}</span>
                            <span className="font-semibold text-[#0E1F35]">
                              {dp.state_slug}/{dp.lga_slug ?? "—"}/{dp.pu_code ?? dp.level}
                            </span>
                            <div className="text-[11px] text-slate-400">
                              {dp.fetched_at_wat ?? dp.fetched_at}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="font-semibold text-[#0E1F35]">
                              {dp.party ?? "?"}
                            </span>{" "}
                            <span className="text-slate-600">{dp.candidate_name}</span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold tabular-nums">
                            {dp.votes.toLocaleString("en-GB")}
                          </td>
                          <td className="py-2.5 px-3">
                            <a
                              href={dp.source_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-slate-700 hover:text-[#E0221E]"
                            >
                              {dp.source_name}
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </td>
                          <td className="py-2.5 px-3">
                            <DataStatusBadge status={dp.status} />
                          </td>
                          <td className="py-2.5 px-3">
                            <input
                              type="text"
                              value={notesById[dp.id] ?? ""}
                              onChange={(e) =>
                                setNotesById((prev) => ({ ...prev, [dp.id]: e.target.value }))
                              }
                              placeholder="Optional note…"
                              className="w-36 rounded-lg border border-slate-200 px-2 py-1 text-xs"
                            />
                          </td>
                          <td className="py-2.5 pl-3">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyId === dp.id}
                                onClick={() => void handleVerify(dp.id, true)}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
                              >
                                Verify
                              </button>
                              <button
                                type="button"
                                disabled={busyId === dp.id}
                                onClick={() => void handleReject(dp.id)}
                                className="px-2.5 py-1 rounded-lg bg-slate-200 hover:bg-red-100 text-slate-700 hover:text-red-800 font-semibold disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Unmapped Units + Audit Log */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-3">
                  <p className="eyebrow text-[#E0221E]">03 · NEEDS MAPPING</p>
                  <h2 className="text-lg font-bold text-[#0E1F35]">
                    Unmapped Administrative Units ({data.unmapped_units.length})
                  </h2>
                  {data.unmapped_units.length === 0 ? (
                    <p className="text-xs text-slate-500">All ingested units matched cleanly.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100 text-xs">
                      {data.unmapped_units.map((u) => (
                        <li key={u.id} className="py-2.5 space-y-0.5">
                          <p className="font-semibold text-[#0E1F35]">
                            {u.raw_state} / {u.raw_lga ?? "—"} / {u.raw_pu ?? "—"}
                          </p>
                          <p className="text-slate-500">
                            Source: {u.source_id} · Reason: {u.reason} ({u.created_at_wat})
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-3">
                  <p className="eyebrow text-[#E0221E]">04 · AUDIT LOG</p>
                  <h2 className="text-lg font-bold text-[#0E1F35]">
                    Editorial Actions ({data.audit_logs.length})
                  </h2>
                  {data.audit_logs.length === 0 ? (
                    <p className="text-xs text-slate-500">No audit entries logged yet.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100 text-xs max-h-80 overflow-y-auto">
                      {data.audit_logs.map((log) => (
                        <li key={log.id} className="py-2.5 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold uppercase tracking-wider text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-[#0E1F35]">
                              {log.action}
                            </span>
                            <span className="text-slate-400 tabular-nums">
                              {log.created_at_wat ?? log.created_at}
                            </span>
                          </div>
                          <p className="text-slate-700">{log.details}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
