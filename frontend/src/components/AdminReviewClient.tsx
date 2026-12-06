"use client";

import { useCallback, useEffect, useState } from "react";
import {
  fetchAdminMe,
  fetchAdminReviewQueue,
  fetchAdminSources,
  loginAdmin,
  rejectAdminDataPoint,
  releaseQuarantinedDataPoint,
  triggerDemoIngest,
  verifyAdminDataPoint,
} from "@/lib/api";
import { brand } from "@/lib/brand";
import type {
  AdminReviewPayload,
  AdminUserInfo,
  SourceCircuitEntry,
} from "@/lib/types";
import { DataStatusText } from "./StatusBadges";

const SESSION_TOKEN_KEY = `${brand.storageKeyPrefix}_admin_jwt`;
const SESSION_USER_KEY = `${brand.storageKeyPrefix}_admin_user`;

type StatusFilter = "pending" | "conflict" | "unofficial" | "quarantined" | "all";

export function AdminReviewClient() {
  const [token, setToken] = useState<string>("");
  const [user, setUser] = useState<AdminUserInfo | null>(null);
  const [usernameInput, setUsernameInput] = useState<string>("");
  const [passwordInput, setPasswordInput] = useState<string>("");
  const [loginBusy, setLoginBusy] = useState<boolean>(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("pending");
  const [data, setData] = useState<AdminReviewPayload | null>(null);
  const [sources, setSources] = useState<SourceCircuitEntry[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [ingestBusy, setIngestBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [flashMessage, setFlashMessage] = useState<string | null>(null);
  const [notesById, setNotesById] = useState<Record<number, string>>({});

  const canMutate = user?.role === "reviewer" || user?.role === "admin";

  const loadQueue = useCallback(
    async (authToken: string, filter = statusFilter) => {
      if (!authToken) return;
      setLoading(true);
      setError(null);
      try {
        const [queueRes, sourcesRes, meRes] = await Promise.all([
          fetchAdminReviewQueue(authToken, filter),
          fetchAdminSources(authToken),
          fetchAdminMe(authToken),
        ]);
        setData(queueRes);
        setSources(sourcesRes);
        setUser(meRes);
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
      const savedToken = window.sessionStorage.getItem(SESSION_TOKEN_KEY) ?? "";
      const savedUserRaw = window.sessionStorage.getItem(SESSION_USER_KEY);
      if (savedToken) {
        setToken(savedToken);
        if (savedUserRaw) {
          setUser(JSON.parse(savedUserRaw) as AdminUserInfo);
        }
        void loadQueue(savedToken, statusFilter);
      }
    } catch {
      // sessionStorage unavailable
    }
  }, [loadQueue, statusFilter]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    const cleanedUser = usernameInput.trim();
    if (!cleanedUser || !passwordInput) return;

    setLoginBusy(true);
    setLoginError(null);
    setError(null);
    try {
      const res = await loginAdmin(cleanedUser, passwordInput);
      try {
        window.sessionStorage.setItem(SESSION_TOKEN_KEY, res.access_token);
        window.sessionStorage.setItem(SESSION_USER_KEY, JSON.stringify(res.user));
      } catch {
        // ignore storage errors
      }
      setToken(res.access_token);
      setUser(res.user);
      setPasswordInput("");
      await loadQueue(res.access_token, statusFilter);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setLoginBusy(false);
    }
  }

  function handleLogout() {
    try {
      window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
      window.sessionStorage.removeItem(SESSION_USER_KEY);
    } catch {
      // ignore
    }
    setToken("");
    setUser(null);
    setData(null);
    setSources([]);
    setError(null);
    setLoginError(null);
    setFlashMessage(null);
  }

  async function handleVerify(datapointId: number, rejectCompeting = true) {
    if (!token || !canMutate) return;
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
    if (!token || !canMutate) return;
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

  async function handleRelease(datapointId: number, verify = false) {
    if (!token || !canMutate) return;
    setBusyId(datapointId);
    setFlashMessage(null);
    try {
      const res = await releaseQuarantinedDataPoint(token, datapointId, {
        notes:
          notesById[datapointId]?.trim() ||
          (verify ? "Released from quarantine and verified" : "Released from quarantine"),
        verify,
      });
      setFlashMessage(`Released datapoint #${res.id} (${res.status}).`);
      await loadQueue(token, statusFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Release failed");
    } finally {
      setBusyId(null);
    }
  }

  async function handleTriggerIngest() {
    if (!token || !canMutate) return;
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
    <div className="max-w-[1000px] mx-auto px-4 sm:px-6 space-y-8">
      <header className="text-center border-b border-[#EEEEEE] pb-6 space-y-2">
        <h1 className="text-[28px] sm:text-[40px] leading-[1.1] font-bold text-[#333333] tracking-[0.01em]">
          Admin verification &amp; conflict review
        </h1>
        <p className="text-[14px] text-[#666666] max-w-2xl mx-auto">
          {brand.shortName} editorial queue: review unofficial media, partner, and LLM datapoints,
          inspect quarantined anomalies, resolve source conflicts side by side, and verify figures
          against INEC IReV sheets.
        </p>

        {token && (
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5 text-[12px]">
            {user && (
              <span className="text-[#666666]">
                Signed in as <strong className="text-[#333333]">{user.username}</strong> (
                {user.role})
              </span>
            )}
            {canMutate && (
              <button
                type="button"
                onClick={handleTriggerIngest}
                disabled={ingestBusy}
                className="px-3 py-1.5 border border-[#333333] bg-[#333333] text-white text-[12px] font-semibold hover:bg-[#000000] disabled:opacity-50 cursor-pointer"
              >
                {ingestBusy ? "Running Ingest…" : "Run Demo Ingest"}
              </button>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="px-3 py-1.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[#333333] text-[12px] font-semibold cursor-pointer"
            >
              Sign out
            </button>
          </div>
        )}
      </header>

      {!token ? (
        <section className="max-w-md mx-auto border border-[#CCCCCC] bg-white p-6 space-y-4">
          <h2 className="text-[18px] font-bold text-[#333333] dotted-line pb-1">
            Editorial Sign In
          </h2>

          <p className="text-[13px] text-[#666666] leading-relaxed">
            Sign in with your editorial account created via{" "}
            <code className="bg-[#F4F4F4] px-1">python -m app.admin create-user</code>. Your
            short-lived session token is kept only in browser{" "}
            <code className="bg-[#F4F4F4] px-1">sessionStorage</code> for this tab session.
          </p>

          {loginError && (
            <div
              role="alert"
              className="border border-[#B5443B] bg-white px-3 py-2 text-[12.5px] text-[#B5443B]"
            >
              {loginError}
            </div>
          )}

          <form onSubmit={(e) => void handleLogin(e)} className="space-y-3">
            <div>
              <label
                htmlFor="admin-username-input"
                className="block text-[12px] font-semibold text-[#333333] mb-1"
              >
                Username
              </label>
              <input
                id="admin-username-input"
                type="text"
                autoComplete="username"
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value)}
                placeholder="Enter username"
                required
                className="w-full rounded-[2px] border border-[#CCCCCC] px-3 py-2 text-[14px] text-[#333333] focus:outline-none focus:border-[#333333]"
              />
            </div>

            <div>
              <label
                htmlFor="admin-password-input"
                className="block text-[12px] font-semibold text-[#333333] mb-1"
              >
                Password
              </label>
              <input
                id="admin-password-input"
                type="password"
                autoComplete="current-password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Enter password"
                required
                className="w-full rounded-[2px] border border-[#CCCCCC] px-3 py-2 text-[14px] text-[#333333] focus:outline-none focus:border-[#333333]"
              />
            </div>

            <button
              type="submit"
              disabled={loginBusy}
              className="w-full py-2 px-4 rounded-[2px] border border-[#333333] bg-[#333333] hover:bg-[#000000] text-white text-[13px] font-bold disabled:opacity-50 cursor-pointer"
            >
              {loginBusy ? "Signing in…" : "Sign in to Review Queue"}
            </button>
          </form>
        </section>
      ) : (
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
              className="border border-[#B5443B] bg-white px-4 py-2.5 text-[13px] text-[#B5443B] flex items-center justify-between gap-2"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={handleLogout}
                className="text-[12px] font-bold underline cursor-pointer"
              >
                Sign in again
              </button>
            </div>
          )}

          {user && !canMutate && (
            <div className="border border-[#CCCCCC] bg-[#F4F4F4] px-4 py-2 text-[12.5px] text-[#666666]">
              Signed in with read-only <strong>viewer</strong> role. Verification and quarantine
              actions require reviewer or admin permissions.
            </div>
          )}

          {/* Filter & Refresh Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEEEEE] pb-3">
            <div className="flex flex-wrap items-center gap-3 text-[13px]">
              {(["pending", "conflict", "unofficial", "quarantined", "all"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => {
                    setStatusFilter(f);
                    void loadQueue(token, f);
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

            <button
              type="button"
              onClick={() => void loadQueue(token, statusFilter)}
              disabled={loading}
              className="px-3 py-1 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[12px] font-semibold text-[#333333] cursor-pointer"
            >
              {loading ? "Refreshing…" : "Refresh Queue"}
            </button>
          </div>

          {data && (
            <>
              {/* Quarantine Queue */}
              {(data.quarantined?.length ?? 0) > 0 && (
                <section aria-label="Quarantined anomalies">
                  <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-3">
                    Quarantined anomalies ({data.quarantined?.length ?? 0})
                  </h3>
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
                </section>
              )}

              {/* Source Conflicts */}
              <section aria-label="Source conflicts">
                <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-3">
                  Disagreeing tallies ({data.conflicts.length})
                </h3>

                {data.conflicts.length === 0 ? (
                  <p className="text-[13px] text-[#787878]">
                    No active conflicts requiring side-by-side resolution.
                  </p>
                ) : (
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

                                <a
                                  href={opt.source_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="block text-[12px] text-[#4774CC] hover:underline break-all"
                                >
                                  {opt.source_url}
                                </a>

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
                )}
              </section>

              {/* Queue Table */}
              <section aria-label="Ingested datapoints queue">
                <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-3">
                  Ingested datapoints ({data.datapoints.length})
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
                                  <button
                                    type="button"
                                    disabled={busyId === dp.id}
                                    onClick={() => void handleRelease(dp.id, false)}
                                    className="px-2 py-0.5 border border-[#333333] bg-[#333333] text-white text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                                  >
                                    Release
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busyId === dp.id}
                                    onClick={() => void handleVerify(dp.id, true)}
                                    className="px-2 py-0.5 border border-[#333333] bg-[#333333] text-white text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                                  >
                                    Verify
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={busyId === dp.id}
                                  onClick={() => void handleReject(dp.id)}
                                  className="px-2 py-0.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[#333333] text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                                >
                                  Reject
                                </button>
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
                          <th className="py-2 pl-3 text-right font-normal">Quarantined</th>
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
                            <td className="py-2 px-3 text-right tabular-nums">
                              {src.total_failures}
                            </td>
                            <td className="py-2 pl-3 text-right tabular-nums">
                              {src.total_quarantines}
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
                    Editorial audit log ({data.audit_logs.length})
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
      )}
    </div>
  );
}
