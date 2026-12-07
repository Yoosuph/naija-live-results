"use client";

import { useCallback, useEffect, useState } from "react";
import {
  fetchAdminReviewQueue,
  fetchAdminSources,
  overrideAdminResult,
  rejectAdminDataPoint,
  releaseQuarantinedDataPoint,
  resetAdminSourceCircuit,
  retractAdminDataPoint,
  triggerDemoIngest,
  verifyAdminDataPoint,
} from "@/lib/api";
import type {
  AdminReviewPayload,
  SourceCircuitEntry,
} from "@/lib/types";
import { AdminAuthShell } from "./AdminAuthShell";
import { DataStatusText } from "./StatusBadges";

type StatusFilter = "all" | "unofficial" | "quarantined" | "conflict" | "pending";

function DataHealthBody({
  token,
  canMutate,
  onAuthExpired,
}: {
  token: string;
  canMutate: boolean;
  onAuthExpired: () => void;
}) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [data, setData] = useState<AdminReviewPayload | null>(null);
  const [sources, setSources] = useState<SourceCircuitEntry[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [ingestBusy, setIngestBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [flashMessage, setFlashMessage] = useState<string | null>(null);
  const [notesById, setNotesById] = useState<Record<number, string>>({});

  // Override form state
  const [ovLevel, setOvLevel] = useState<"pu" | "ward" | "lga" | "state">("pu");
  const [ovState, setOvState] = useState<string>("lagos");
  const [ovLga, setOvLga] = useState<string>("ikeja");
  const [ovWard, setOvWard] = useState<string>("");
  const [ovPuCode, setOvPuCode] = useState<string>("");
  const [ovRace, setOvRace] = useState<string>("presidential");
  const [ovApc, setOvApc] = useState<string>("");
  const [ovPdp, setOvPdp] = useState<string>("");
  const [ovLp, setOvLp] = useState<string>("");
  const [ovNnpp, setOvNnpp] = useState<string>("");
  const [ovReason, setOvReason] = useState<string>("");
  const [ovBusy, setOvBusy] = useState<boolean>(false);

  const loadQueue = useCallback(
    async (filter = statusFilter) => {
      if (!token) return;
      setLoading(true);
      setError(null);
      try {
        const [queueRes, sourcesRes] = await Promise.all([
          fetchAdminReviewQueue(token, filter),
          fetchAdminSources(token),
        ]);
        setData(queueRes);
        setSources(sourcesRes);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to load data health queue";
        setError(msg);
        if (msg.includes("401")) {
          onAuthExpired();
        }
      } finally {
        setLoading(false);
      }
    },
    [token, statusFilter, onAuthExpired]
  );

  useEffect(() => {
    void loadQueue(statusFilter);
  }, [loadQueue, statusFilter]);

  async function handleVerify(datapointId: number, rejectCompeting = true) {
    if (!canMutate) return;
    setBusyId(datapointId);
    setFlashMessage(null);
    setError(null);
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
      await loadQueue(statusFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verify failed");
    } finally {
      setBusyId(null);
    }
  }

  async function handleRetract(datapointId: number) {
    if (!canMutate) return;
    setBusyId(datapointId);
    setFlashMessage(null);
    setError(null);
    try {
      const res = await retractAdminDataPoint(token, datapointId, {
        notes: notesById[datapointId]?.trim() || "Retracted via Data health",
      });
      setFlashMessage(`Retracted datapoint #${res.id}; public totals recomputed.`);
      await loadQueue(statusFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Retract failed");
    } finally {
      setBusyId(null);
    }
  }

  async function handleReject(datapointId: number) {
    if (!canMutate) return;
    setBusyId(datapointId);
    setFlashMessage(null);
    setError(null);
    try {
      const res = await rejectAdminDataPoint(token, datapointId, {
        notes: notesById[datapointId]?.trim() || "Rejected during data health check",
      });
      setFlashMessage(`Rejected datapoint #${res.id}.`);
      await loadQueue(statusFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reject failed");
    } finally {
      setBusyId(null);
    }
  }

  async function handleRelease(datapointId: number, verify = false) {
    if (!canMutate) return;
    setBusyId(datapointId);
    setFlashMessage(null);
    setError(null);
    try {
      const res = await releaseQuarantinedDataPoint(token, datapointId, {
        notes:
          notesById[datapointId]?.trim() ||
          (verify ? "Released from quarantine and verified" : "Released from quarantine"),
        verify,
      });
      setFlashMessage(`Released datapoint #${res.id} (${res.status}).`);
      await loadQueue(statusFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Release failed");
    } finally {
      setBusyId(null);
    }
  }

  async function handleResetCircuit(sourceId: string) {
    if (!canMutate) return;
    setFlashMessage(null);
    setError(null);
    try {
      await resetAdminSourceCircuit(token, sourceId);
      setFlashMessage(`Reset circuit breaker for ${sourceId}.`);
      await loadQueue(statusFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Circuit reset failed");
    }
  }

  async function handleTriggerIngest() {
    if (!canMutate) return;
    setIngestBusy(true);
    setFlashMessage(null);
    setError(null);
    try {
      const res = await triggerDemoIngest(token);
      setFlashMessage(
        `Ingestion cycle complete: ${res.results_parsed} results parsed, ${res.datapoints_created} datapoints auto-published.`
      );
      await loadQueue(statusFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ingestion trigger failed");
    } finally {
      setIngestBusy(false);
    }
  }

  async function handleOverrideSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canMutate) return;
    const votes: Record<string, number> = {};
    if (ovApc.trim() !== "") votes.APC = Number(ovApc);
    if (ovPdp.trim() !== "") votes.PDP = Number(ovPdp);
    if (ovLp.trim() !== "") votes.LP = Number(ovLp);
    if (ovNnpp.trim() !== "") votes.NNPP = Number(ovNnpp);

    if (Object.keys(votes).length === 0) {
      setError("Enter at least one party vote count to override.");
      return;
    }
    if (!ovReason.trim()) {
      setError("Override reason is required.");
      return;
    }

    setOvBusy(true);
    setError(null);
    setFlashMessage(null);
    try {
      const res = await overrideAdminResult(token, {
        race: ovRace.trim() || "presidential",
        level: ovLevel,
        state_slug: ovState.trim().toLowerCase(),
        lga_slug: ovLga.trim() ? ovLga.trim().toLowerCase() : null,
        ward_slug: ovWard.trim() ? ovWard.trim().toLowerCase() : null,
        pu_code: ovPuCode.trim() ? ovPuCode.trim() : null,
        votes,
        reason: ovReason.trim(),
      });
      setFlashMessage(
        `Override applied (${res.datapoint_ids.length} admin datapoint(s) saved); public totals updated.`
      );
      setOvReason("");
      await loadQueue(statusFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Override failed");
    } finally {
      setOvBusy(false);
    }
  }

  const autoResolved = data?.auto_resolved_conflicts ?? [];

  return (
    <div className="space-y-8">
      {flashMessage && (
        <div
          role="status"
          className="border border-[#CCCCCC] bg-[#F4F4F4] px-4 py-2.5 text-[13px] text-[#333333]"
        >
          ✓ {flashMessage}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="border border-[#B5443B] bg-white px-4 py-2.5 text-[13px] text-[#B5443B]"
        >
          {error}
        </div>
      )}

      {!canMutate && (
        <div className="border border-[#CCCCCC] bg-[#F4F4F4] px-4 py-2 text-[12.5px] text-[#666666]">
          Signed in with read-only <strong>viewer</strong> role. Override, retract, verify, and
          quarantine actions require reviewer or admin permissions.
        </div>
      )}

      {/* Action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEEEEE] pb-3">
        <div className="flex flex-wrap items-center gap-3 text-[13px]">
          {(["all", "unofficial", "quarantined", "conflict", "pending"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => {
                setStatusFilter(f);
                void loadQueue(f);
              }}
              className={`capitalize cursor-pointer ${
                statusFilter === f
                  ? "font-bold text-[#333333] underline underline-offset-4"
                  : "text-[#4774CC] hover:underline"
              }`}
            >
              {f}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canMutate && (
            <button
              type="button"
              onClick={() => void handleTriggerIngest()}
              disabled={ingestBusy}
              className="px-3 py-1 border border-[#333333] bg-[#333333] text-white text-[12px] font-semibold hover:bg-[#000000] disabled:opacity-50 cursor-pointer"
            >
              {ingestBusy ? "Running Ingest…" : "Run Demo Ingest"}
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadQueue(statusFilter)}
            disabled={loading}
            className="px-3 py-1 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[12px] font-semibold text-[#333333] cursor-pointer"
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      {data && (
        <>
          {/* Quarantined Anomalies */}
          <section aria-label="Quarantined anomalies">
            <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-3">
              Quarantined anomalies ({data.quarantined?.length ?? 0})
            </h3>
            {(data.quarantined?.length ?? 0) === 0 ? (
              <p className="text-[13px] text-[#787878]">
                No quarantined anomalies waiting for inspection.
              </p>
            ) : (
              <div className="space-y-3">
                {(data.quarantined ?? []).map((dp) => (
                  <div
                    key={dp.id}
                    className="border border-[#CCCCCC] bg-[#F4F4F4] p-3.5 space-y-2 text-[12.5px]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <strong className="text-[#333333]">
                          #{dp.id} {dp.state_slug}/{dp.lga_slug ?? "—"}/{dp.pu_code ?? dp.level}
                        </strong>{" "}
                        <span className="text-[#666666]">
                          · {dp.party ?? "?"} {dp.candidate_name} ·{" "}
                          <strong className="tabular-nums text-[#333333]">
                            {dp.votes.toLocaleString("en-GB")} votes
                          </strong>
                        </span>
                      </div>
                      <DataStatusText status={dp.status} />
                    </div>

                    {dp.quarantine_reasons && dp.quarantine_reasons.length > 0 && (
                      <ul className="list-disc pl-5 text-[12px] text-[#8A5A00] space-y-0.5">
                        {dp.quarantine_reasons.map((reason, idx) => (
                          <li key={idx}>{reason}</li>
                        ))}
                      </ul>
                    )}

                    {canMutate && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busyId === dp.id}
                          onClick={() => void handleRelease(dp.id, false)}
                          className="px-2.5 py-1 border border-[#333333] bg-white hover:bg-[#EEEEEE] text-[#333333] text-[11.5px] font-semibold disabled:opacity-50 cursor-pointer"
                        >
                          Release to Unofficial
                        </button>
                        <button
                          type="button"
                          disabled={busyId === dp.id}
                          onClick={() => void handleRelease(dp.id, true)}
                          className="px-2.5 py-1 border border-[#333333] bg-[#333333] hover:bg-[#000000] text-white text-[11.5px] font-semibold disabled:opacity-50 cursor-pointer"
                        >
                          ✓ Release &amp; Verify
                        </button>
                        <button
                          type="button"
                          disabled={busyId === dp.id}
                          onClick={() => void handleReject(dp.id)}
                          className="px-2.5 py-1 border border-[#CCCCCC] bg-white hover:bg-[#EEEEEE] text-[#666666] text-[11.5px] font-semibold disabled:opacity-50 cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Auto-resolved conflicts */}
          <section aria-label="Auto-resolved conflicts">
            <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-3">
              Auto-resolved conflicts ({autoResolved.length})
            </h3>
            {autoResolved.length === 0 ? (
              <p className="text-[13px] text-[#787878]">
                No source conflicts auto-resolved yet.
              </p>
            ) : (
              <div className="table-scroll overflow-x-auto">
                <table className="w-full text-left border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b-2 border-[#EEEEEE] text-[10.5px] uppercase tracking-[0.05em] text-[#666666]">
                      <th className="py-2 pr-3 font-normal">Time (WAT)</th>
                      <th className="py-2 px-3 font-normal">Rule</th>
                      <th className="py-2 px-3 font-normal">Winner</th>
                      <th className="py-2 px-3 font-normal">Superseded</th>
                      <th className="py-2 pl-3 font-normal">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEEEEE]">
                    {autoResolved.map((entry) => {
                      const winner = entry.after_json?.winner;
                      const supList = entry.after_json?.superseded ?? [];
                      return (
                        <tr key={entry.id}>
                          <td className="py-2 pr-3 text-[#787878] tabular-nums whitespace-nowrap">
                            {entry.created_at_wat ?? entry.created_at}
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px] text-[#333333]">
                            {entry.after_json?.rule ?? "official,confidence,recent"}
                          </td>
                          <td className="py-2 px-3 text-[#333333] tabular-nums">
                            {winner
                              ? `#${winner.id} ${winner.source_id} (${winner.votes.toLocaleString("en-GB")})`
                              : "—"}
                          </td>
                          <td className="py-2 px-3 text-[#666666] tabular-nums">
                            {supList.length > 0
                              ? supList
                                  .map(
                                    (s) =>
                                      `#${s.id} ${s.source_id} (${s.votes.toLocaleString("en-GB")})`
                                  )
                                  .join(", ")
                              : "—"}
                          </td>
                          <td className="py-2 pl-3 text-[#666666]">{entry.details}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Waiting conflicts (only populated when AUTO_PUBLISH=0) */}
          {data.conflicts.length > 0 && (
            <section aria-label="Pending source conflicts">
              <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-3">
                Pending source conflicts ({data.conflicts.length})
              </h3>
              <div className="space-y-4">
                {data.conflicts.map((group) => {
                  const first = group.options[0];
                  return (
                    <div
                      key={group.conflict_key}
                      className="border border-[#CCCCCC] bg-[#F4F4F4] p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                        <div>
                          <strong className="text-[#333333]">
                            {first?.state_slug}/{first?.lga_slug}/{first?.ward_slug}/
                            {first?.pu_code ?? "unit"}
                          </strong>{" "}
                          <span className="text-[#666666]">
                            · {first?.party} {first?.candidate_name}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono text-[#787878]">
                          {group.conflict_key}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {group.options.map((opt) => (
                          <div
                            key={opt.id}
                            className="bg-white border border-[#DDDDDD] p-3.5 space-y-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="font-bold text-[13.5px] text-[#333333]">
                                  {opt.source_name}{" "}
                                  <span className="font-normal text-[11px] text-[#787878]">
                                    ({opt.source_kind})
                                  </span>
                                </p>
                                <p className="text-[11.5px] text-[#666666] tabular-nums">
                                  Confidence {(opt.confidence * 100).toFixed(0)}% ·{" "}
                                  {opt.fetched_at_wat ?? opt.fetched_at}
                                </p>
                              </div>
                              <p className="text-[18px] font-bold text-[#333333] tabular-nums">
                                {opt.votes.toLocaleString("en-GB")}
                              </p>
                            </div>
                            {canMutate && (
                              <div className="flex items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  disabled={busyId === opt.id}
                                  onClick={() => void handleVerify(opt.id, true)}
                                  className="px-2.5 py-1 border border-[#333333] bg-[#333333] hover:bg-[#000000] text-white text-[11.5px] font-semibold disabled:opacity-50 cursor-pointer"
                                >
                                  ✓ Verify (Matches IReV)
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === opt.id}
                                  onClick={() => void handleReject(opt.id)}
                                  className="px-2.5 py-1 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[#333333] text-[11.5px] font-semibold disabled:opacity-50 cursor-pointer"
                                >
                                  Reject
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Override Published Unit Result */}
          {canMutate && (
            <section aria-label="Override published unit result">
              <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-3">
                Override published unit result
              </h3>
              <form
                onSubmit={(e) => void handleOverrideSubmit(e)}
                className="border border-[#CCCCCC] bg-[#F4F4F4] p-4 space-y-3 text-[12.5px]"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  <div>
                    <label
                      htmlFor="override-race-input"
                      className="block text-[11px] uppercase tracking-[0.04em] text-[#666666] mb-1"
                    >
                      Race ID / Slug
                    </label>
                    <input
                      id="override-race-input"
                      type="text"
                      value={ovRace}
                      onChange={(e) => setOvRace(e.target.value)}
                      placeholder="presidential"
                      className="w-full rounded-[2px] border border-[#CCCCCC] bg-white px-2.5 py-1.5 text-[13px]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="override-level-select"
                      className="block text-[11px] uppercase tracking-[0.04em] text-[#666666] mb-1"
                    >
                      Level
                    </label>
                    <select
                      id="override-level-select"
                      value={ovLevel}
                      onChange={(e) =>
                        setOvLevel(e.target.value as "pu" | "ward" | "lga" | "state")
                      }
                      className="w-full rounded-[2px] border border-[#CCCCCC] bg-white px-2.5 py-1.5 text-[13px]"
                    >
                      <option value="pu">pu</option>
                      <option value="ward">ward</option>
                      <option value="lga">lga</option>
                      <option value="state">state</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="override-state-input"
                      className="block text-[11px] uppercase tracking-[0.04em] text-[#666666] mb-1"
                    >
                      State slug
                    </label>
                    <input
                      id="override-state-input"
                      type="text"
                      value={ovState}
                      onChange={(e) => setOvState(e.target.value)}
                      required
                      className="w-full rounded-[2px] border border-[#CCCCCC] bg-white px-2.5 py-1.5 text-[13px]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="override-lga-input"
                      className="block text-[11px] uppercase tracking-[0.04em] text-[#666666] mb-1"
                    >
                      LGA slug
                    </label>
                    <input
                      id="override-lga-input"
                      type="text"
                      value={ovLga}
                      onChange={(e) => setOvLga(e.target.value)}
                      className="w-full rounded-[2px] border border-[#CCCCCC] bg-white px-2.5 py-1.5 text-[13px]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="override-ward-input"
                      className="block text-[11px] uppercase tracking-[0.04em] text-[#666666] mb-1"
                    >
                      Ward slug
                    </label>
                    <input
                      id="override-ward-input"
                      type="text"
                      value={ovWard}
                      onChange={(e) => setOvWard(e.target.value)}
                      className="w-full rounded-[2px] border border-[#CCCCCC] bg-white px-2.5 py-1.5 text-[13px]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="override-pu-input"
                      className="block text-[11px] uppercase tracking-[0.04em] text-[#666666] mb-1"
                    >
                      PU code
                    </label>
                    <input
                      id="override-pu-input"
                      type="text"
                      value={ovPuCode}
                      onChange={(e) => setOvPuCode(e.target.value)}
                      placeholder="e.g. PU 001"
                      className="w-full rounded-[2px] border border-[#CCCCCC] bg-white px-2.5 py-1.5 text-[13px]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label
                      htmlFor="override-apc-input"
                      className="block text-[11px] uppercase tracking-[0.04em] text-[#666666] mb-1"
                    >
                      APC votes
                    </label>
                    <input
                      id="override-apc-input"
                      type="number"
                      min={0}
                      value={ovApc}
                      onChange={(e) => setOvApc(e.target.value)}
                      className="w-full rounded-[2px] border border-[#CCCCCC] bg-white px-2.5 py-1.5 text-[13px] tabular-nums"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="override-pdp-input"
                      className="block text-[11px] uppercase tracking-[0.04em] text-[#666666] mb-1"
                    >
                      PDP votes
                    </label>
                    <input
                      id="override-pdp-input"
                      type="number"
                      min={0}
                      value={ovPdp}
                      onChange={(e) => setOvPdp(e.target.value)}
                      className="w-full rounded-[2px] border border-[#CCCCCC] bg-white px-2.5 py-1.5 text-[13px] tabular-nums"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="override-lp-input"
                      className="block text-[11px] uppercase tracking-[0.04em] text-[#666666] mb-1"
                    >
                      LP votes
                    </label>
                    <input
                      id="override-lp-input"
                      type="number"
                      min={0}
                      value={ovLp}
                      onChange={(e) => setOvLp(e.target.value)}
                      className="w-full rounded-[2px] border border-[#CCCCCC] bg-white px-2.5 py-1.5 text-[13px] tabular-nums"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="override-nnpp-input"
                      className="block text-[11px] uppercase tracking-[0.04em] text-[#666666] mb-1"
                    >
                      NNPP votes
                    </label>
                    <input
                      id="override-nnpp-input"
                      type="number"
                      min={0}
                      value={ovNnpp}
                      onChange={(e) => setOvNnpp(e.target.value)}
                      className="w-full rounded-[2px] border border-[#CCCCCC] bg-white px-2.5 py-1.5 text-[13px] tabular-nums"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
                  <div className="flex-1">
                    <label
                      htmlFor="override-reason-input"
                      className="block text-[11px] uppercase tracking-[0.04em] text-[#666666] mb-1"
                    >
                      Reason (logged in AuditLog)
                    </label>
                    <input
                      id="override-reason-input"
                      type="text"
                      value={ovReason}
                      onChange={(e) => setOvReason(e.target.value)}
                      placeholder="Correction from certified Form EC8A"
                      required
                      className="w-full rounded-[2px] border border-[#CCCCCC] bg-white px-2.5 py-1.5 text-[13px]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={ovBusy}
                    className="px-4 py-1.5 border border-[#333333] bg-[#333333] hover:bg-[#000000] text-white text-[12.5px] font-bold disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    {ovBusy ? "Applying…" : "Apply Override"}
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* Datapoints table with Verify / Retract */}
          <section aria-label="Ingested datapoints queue">
            <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-3">
              Recent datapoints ({data.datapoints.length})
            </h3>

            <div className="table-scroll overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr className="border-b-2 border-[#EEEEEE] text-[10.5px] uppercase tracking-[0.05em] text-[#666666]">
                    <th className="py-2 pr-3 font-normal">ID / Unit</th>
                    <th className="py-2 px-3 font-normal">Candidate</th>
                    <th className="py-2 px-3 text-right font-normal">Votes</th>
                    <th className="py-2 px-3 font-normal">Source</th>
                    <th className="py-2 px-3 font-normal">Status</th>
                    <th className="py-2 px-3 font-normal">Note</th>
                    <th className="py-2 pl-3 font-normal">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEEEEE]">
                  {data.datapoints.slice(0, 60).map((dp) => (
                    <tr key={dp.id} className="hover:bg-[#FAFAFA]">
                      <td className="py-2 pr-3">
                        <span className="text-[#787878] mr-1 tabular-nums">#{dp.id}</span>
                        <span className="font-semibold text-[#333333]">
                          {dp.state_slug}/{dp.lga_slug ?? "—"}/{dp.pu_code ?? dp.level}
                        </span>
                        <div className="text-[11px] text-[#999999] tabular-nums">
                          {dp.fetched_at_wat ?? dp.fetched_at}
                        </div>
                      </td>
                      <td className="py-2 px-3">
                        <span className="font-semibold text-[#333333]">{dp.party ?? "?"}</span>{" "}
                        <span className="text-[#666666]">{dp.candidate_name}</span>
                      </td>
                      <td className="py-2 px-3 text-right font-bold tabular-nums text-[#333333]">
                        {dp.votes.toLocaleString("en-GB")}
                      </td>
                      <td className="py-2 px-3">
                        <a
                          href={dp.source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#4774CC] hover:underline"
                        >
                          {dp.source_name}
                        </a>
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        <DataStatusText status={dp.status} />
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="text"
                          value={notesById[dp.id] ?? ""}
                          onChange={(e) =>
                            setNotesById((prev) => ({ ...prev, [dp.id]: e.target.value }))
                          }
                          placeholder="Optional note…"
                          className="w-36 rounded-[2px] border border-[#CCCCCC] px-2 py-1 text-[11.5px]"
                        />
                      </td>
                      <td className="py-2 pl-3 whitespace-nowrap">
                        {canMutate ? (
                          <div className="flex items-center gap-1.5">
                            {dp.status === "quarantined" ? (
                              <>
                                <button
                                  type="button"
                                  disabled={busyId === dp.id}
                                  onClick={() => void handleRelease(dp.id, false)}
                                  className="px-2 py-0.5 border border-[#333333] bg-[#333333] text-white text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                                >
                                  Release
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === dp.id}
                                  onClick={() => void handleReject(dp.id)}
                                  className="px-2 py-0.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[#333333] text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                                >
                                  Reject
                                </button>
                              </>
                            ) : (
                              <>
                                {dp.status !== "verified" && dp.status !== "retracted" && (
                                  <button
                                    type="button"
                                    disabled={busyId === dp.id}
                                    onClick={() => void handleVerify(dp.id, true)}
                                    className="px-2 py-0.5 border border-[#333333] bg-[#333333] text-white text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                                  >
                                    Verify
                                  </button>
                                )}
                                {dp.status !== "retracted" && dp.status !== "rejected" && (
                                  <button
                                    type="button"
                                    disabled={busyId === dp.id}
                                    onClick={() => void handleRetract(dp.id)}
                                    className="px-2 py-0.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[#333333] text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                                  >
                                    Retract
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-[#999999]">Read-only</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Source Circuit Breakers */}
          {sources.length > 0 && (
            <section aria-label="Ingestion sources status">
              <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-3">
                Ingestion sources &amp; circuit breakers
              </h3>
              <div className="table-scroll overflow-x-auto">
                <table className="w-full text-left border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b-2 border-[#EEEEEE] text-[10.5px] uppercase tracking-[0.05em] text-[#666666]">
                      <th className="py-2 pr-3 font-normal">Source</th>
                      <th className="py-2 px-3 font-normal">Kind</th>
                      <th className="py-2 px-3 font-normal">Circuit</th>
                      <th className="py-2 px-3 text-right font-normal">Successes</th>
                      <th className="py-2 px-3 text-right font-normal">Failures</th>
                      <th className="py-2 px-3 text-right font-normal">Quarantined</th>
                      <th className="py-2 pl-3 font-normal">Control</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEEEEE]">
                    {sources.map((src) => (
                      <tr key={src.source_id}>
                        <td className="py-2 pr-3 font-semibold text-[#333333]">
                          {src.source_name}{" "}
                          <span className="font-normal text-[#787878]">({src.source_id})</span>
                        </td>
                        <td className="py-2 px-3 text-[#666666]">{src.source_kind}</td>
                        <td className="py-2 px-3 uppercase text-[11px] font-bold text-[#333333]">
                          {src.circuit_state}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums">
                          {src.total_successes}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums">{src.total_failures}</td>
                        <td className="py-2 px-3 text-right tabular-nums">
                          {src.total_quarantines}
                        </td>
                        <td className="py-2 pl-3">
                          {canMutate && src.circuit_state !== "closed" ? (
                            <button
                              type="button"
                              onClick={() => void handleResetCircuit(src.source_id)}
                              className="px-2 py-0.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[11px] font-semibold cursor-pointer"
                            >
                              Reset
                            </button>
                          ) : (
                            <span className="text-[#999999]">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Unmapped Units & Audit Log */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <section aria-label="Unmapped units">
              <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-3">
                Unmapped units ({data.unmapped_units.length})
              </h3>
              {data.unmapped_units.length === 0 ? (
                <p className="text-[12.6px] text-[#787878]">
                  All ingested units matched cleanly.
                </p>
              ) : (
                <ul className="divide-y divide-[#EEEEEE] text-[12px]">
                  {data.unmapped_units.map((u) => (
                    <li key={u.id} className="py-2 space-y-0.5">
                      <p className="font-semibold text-[#333333]">
                        {u.raw_state} / {u.raw_lga ?? "—"} / {u.raw_pu ?? "—"}
                      </p>
                      <p className="text-[#666666]">
                        Source: {u.source_id} · Reason: {u.reason} ({u.created_at_wat})
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-label="Editorial audit log">
              <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-3">
                Recent audit log ({data.audit_logs.length})
              </h3>
              {data.audit_logs.length === 0 ? (
                <p className="text-[12.6px] text-[#787878]">No audit entries logged yet.</p>
              ) : (
                <ul className="divide-y divide-[#EEEEEE] text-[12px] max-h-80 overflow-y-auto">
                  {data.audit_logs.map((log) => (
                    <li key={log.id} className="py-2 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold uppercase text-[10.5px] tracking-[0.04em] text-[#333333]">
                          {log.action} · {log.actor}
                        </span>
                        <span className="text-[#999999] tabular-nums text-[11px]">
                          {log.created_at_wat ?? log.created_at}
                        </span>
                      </div>
                      <p className="text-[#666666]">{log.details}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

export function AdminDataHealthClient() {
  return (
    <AdminAuthShell
      activeTab="data-health"
      title="Data health & controls"
      subtitle="Inspect quarantined anomalies, auto-resolved conflicts, source circuit breakers, audit logs, and apply optional admin overrides or retractions."
    >
      {({ token, canMutate, onAuthExpired }) => (
        <DataHealthBody token={token} canMutate={canMutate} onAuthExpired={onAuthExpired} />
      )}
    </AdminAuthShell>
  );
}
