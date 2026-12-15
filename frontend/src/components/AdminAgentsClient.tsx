"use client";

import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import adminUnitsJson from "@/data/admin-units.json";
import {
  type AdminAgent,
  type CreatedAgent,
  SituationAdminError,
  importAgents,
  listAgents,
  patchAgent,
  releaseDevice,
  resetPin,
} from "@/lib/situation-admin-api";
import { AdminAuthShell } from "./AdminAuthShell";
import { LoadingBlock, Skeleton } from "./Skeleton";

const JIGAWA_LGAS = (adminUnitsJson as Record<string, { lgas: { name: string; slug: string }[] }>)
  .jigawa?.lgas ?? [];
const BATCH_ROWS = 500;
const PAGE_SIZE = 50;

const button =
  "px-3 py-1.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[#333333] text-[13px] font-semibold disabled:opacity-50 cursor-pointer";
const primaryButton =
  "px-4 py-2 border border-[#333333] bg-[#333333] hover:bg-[#000000] text-white text-[13px] font-bold disabled:opacity-50 cursor-pointer";
const input =
  "rounded-[2px] border border-[#CCCCCC] px-3 py-2 text-[14px] text-[#333333] focus:outline-none focus:border-[#333333]";

/**
 * Split an agent CSV into batches of at most `size` data rows, repeating the header.
 * `lineOffset` is the number of raw lines before the batch, so the server's line
 * numbers match the original file. A leading byte-order mark (Excel) is removed.
 */
export function splitCsvBatches(
  csv: string,
  size = BATCH_ROWS
): { csv: string; lineOffset: number }[] {
  const lines = csv.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n");
  while (lines.length > 0 && (lines[lines.length - 1] ?? "").trim() === "") lines.pop();
  const [header, ...rows] = lines;
  if (!header || rows.length === 0) return [];
  const batches: { csv: string; lineOffset: number }[] = [];
  for (let i = 0; i < rows.length; i += size) {
    batches.push({ csv: [header, ...rows.slice(i, i + size)].join("\n"), lineOffset: i });
  }
  return batches;
}

function csvField(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function pinSheetCsv(created: CreatedAgent[]): string {
  const rows = created.map((a) =>
    [a.full_name, a.phone, a.role, a.assignment_code, a.pin].map(csvField).join(",")
  );
  return `${["full_name,phone,role,assignment_code,pin", ...rows].join("\n")}\n`;
}

function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong";
}

function ImportSection({ token, onImported, onAuthError }: {
  token: string;
  onImported: () => void;
  onAuthError: (err: unknown) => void;
}) {
  const [csvText, setCsvText] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [created, setCreated] = useState<CreatedAgent[]>([]);
  const [errors, setErrors] = useState<{ line: number; error: string }[]>([]);
  const [failure, setFailure] = useState<string | null>(null);

  async function runImport() {
    const batches = splitCsvBatches(csvText);
    if (batches.length === 0) {
      setFailure("The CSV needs a header line and at least one agent.");
      return;
    }
    setBusy(true);
    setFailure(null);
    setCreated([]);
    setErrors([]);
    setProgress({ done: 0, total: batches.length });
    const allCreated: CreatedAgent[] = [];
    const allErrors: { line: number; error: string }[] = [];
    for (const [i, batch] of batches.entries()) {
      try {
        const res = await importAgents(token, batch.csv, batch.lineOffset);
        allCreated.push(...res.created);
        allErrors.push(...res.errors);
        setCreated([...allCreated]);
        setErrors([...allErrors]);
        setProgress({ done: i + 1, total: batches.length });
      } catch (err) {
        onAuthError(err);
        setFailure(
          `Batch ${i + 1} of ${batches.length} failed: ${messageOf(err)}. Agents listed below were created.`
        );
        break;
      }
    }
    setBusy(false);
    onImported();
  }

  return (
    <section className="space-y-3 border border-[#CCCCCC] p-4">
      <h2 className="text-[18px] font-bold text-[#333333]">Import agents</h2>
      <p className="text-[13px] text-[#666666]">
        Header: <code className="bg-[#F4F4F4] px-1">full_name,phone,role,assignment_code,is_reserve</code>.
        Role is pu, ward or lga; the code is the polling unit (17/LL/WW/PPP), ward (17/LL/WW) or LGA
        (17/LL). Large files are sent in batches of {BATCH_ROWS}.
      </p>
      <label className="block text-[12px] font-semibold text-[#333333]">
        Choose a .csv file
        <input
          type="file"
          accept=".csv,text/csv"
          className="mt-1 block text-[13px]"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (file) setCsvText(await file.text());
          }}
        />
      </label>
      <label htmlFor="agent-csv" className="block text-[12px] font-semibold text-[#333333]">
        Agent CSV
      </label>
      <textarea
        id="agent-csv"
        className={`${input} w-full min-h-[140px] font-mono text-[12px]`}
        value={csvText}
        onChange={(e) => setCsvText(e.target.value)}
      />
      <button
        type="button"
        className={primaryButton}
        disabled={busy || !csvText.trim()}
        onClick={() => void runImport()}
      >
        Import agents
      </button>
      {progress ? (
        <p className="text-[13px] text-[#333333]">
          {busy
            ? `Sending batch ${progress.done + 1} of ${progress.total}…`
            : `Batch ${progress.done} of ${progress.total} done`}
        </p>
      ) : null}
      {failure ? (
        <p role="alert" className="border border-[#B5443B] px-3 py-2 text-[13px] text-[#B5443B]">
          {failure}
        </p>
      ) : null}

      {created.length > 0 ? (
        <div className="space-y-2">
          <p className="border border-[#8A5A00] bg-[#FFF8E6] px-3 py-2 text-[13px] font-semibold text-[#8A5A00]">
            {created.length} agents created. These PINs are shown only once and cannot be shown
            again. Download the PIN sheet now and give each agent their PIN privately.
          </p>
          <button
            type="button"
            className={button}
            onClick={() => downloadText("agent-pins.csv", pinSheetCsv(created))}
          >
            Download PIN sheet (CSV)
          </button>
          <div className="max-h-[320px] overflow-auto">
            <table aria-label="New agents and PINs" className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-[#333333] text-left">
                  <th className="py-1 pr-3">Name</th>
                  <th className="py-1 pr-3">Phone</th>
                  <th className="py-1 pr-3">Role</th>
                  <th className="py-1 pr-3">Code</th>
                  <th className="py-1">PIN</th>
                </tr>
              </thead>
              <tbody>
                {created.map((a) => (
                  <tr key={a.id} className="border-b border-[#EEEEEE]">
                    <td className="py-1 pr-3">{a.full_name}</td>
                    <td className="py-1 pr-3">{a.phone}</td>
                    <td className="py-1 pr-3">{a.role}</td>
                    <td className="py-1 pr-3">{a.assignment_code}</td>
                    <td className="py-1 font-mono font-bold">{a.pin}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {errors.length > 0 ? (
        <div>
          <h3 className="text-[14px] font-bold text-[#B5443B]">{errors.length} rows not imported</h3>
          <ul className="max-h-[240px] overflow-auto text-[13px] text-[#B5443B]">
            {errors.map((e) => (
              <li key={`${e.line}-${e.error}`}>
                Line {e.line}: {e.error}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function RosterSection({ token, refreshKey, onAuthError }: {
  token: string;
  refreshKey: number;
  onAuthError: (err: unknown) => void;
}) {
  const [lga, setLga] = useState("");
  const [role, setRole] = useState("");
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: AdminAgent[]; total: number }>({ items: [], total: 0 });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newPin, setNewPin] = useState<{ name: string; pin: string } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const next = await listAgents(token, { lga, role, q: appliedQuery, page, pageSize: PAGE_SIZE });
      if (!mounted.current) return;
      setData(next);
      setLoaded(true);
      setError(null);
    } catch (err) {
      if (!mounted.current) return;
      onAuthError(err);
      setError(messageOf(err));
    }
  }, [token, lga, role, appliedQuery, page, onAuthError]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function act(label: string, fn: () => Promise<unknown>) {
    setNotice(null);
    try {
      await fn();
      setNotice(label);
      await load();
    } catch (err) {
      onAuthError(err);
      setError(messageOf(err));
    }
  }

  const pages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));

  if (!loaded && !error) {
    return (
      <section className="space-y-3 border border-[#CCCCCC] p-4">
        <h2 className="text-[18px] font-bold text-[#333333]">Roster</h2>
        <LoadingBlock label="Loading agents" className="space-y-2">
          <Skeleton className="h-8 w-full" />
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-6 w-full" />
          ))}
        </LoadingBlock>
      </section>
    );
  }

  return (
    <section className="space-y-3 border border-[#CCCCCC] p-4">
      <h2 className="text-[18px] font-bold text-[#333333]">Roster ({data.total})</h2>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setPage(1);
          setAppliedQuery(query);
        }}
      >
        <label className="text-[12px] font-semibold">
          LGA
          <select
            className={`${input} mt-1 block`}
            value={lga}
            onChange={(e) => {
              setLga(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All LGAs</option>
            {JIGAWA_LGAS.map((l) => (
              <option key={l.slug} value={l.slug}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[12px] font-semibold">
          Role
          <select
            className={`${input} mt-1 block`}
            value={role}
            onChange={(e) => {
              setRole(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All roles</option>
            <option value="pu">Polling unit</option>
            <option value="ward">Ward</option>
            <option value="lga">LGA</option>
          </select>
        </label>
        <label className="text-[12px] font-semibold">
          Name, phone or code
          <input className={`${input} mt-1 block`} value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <button type="submit" className={button}>
          Search
        </button>
      </form>

      {error ? (
        <p role="alert" className="text-[13px] text-[#B5443B]">
          {error}
        </p>
      ) : null}
      {notice ? <p className="text-[13px] text-[#333333]">{notice}</p> : null}
      {newPin ? (
        <div role="dialog" aria-label="New PIN" className="border border-[#333333] bg-[#F4F4F4] p-3 text-[14px]">
          New PIN for {newPin.name}: <strong className="font-mono text-[18px]">{newPin.pin}</strong>. It
          is shown only once.{" "}
          <button type="button" className={button} onClick={() => setNewPin(null)}>
            Done
          </button>
        </div>
      ) : null}

      <div className="overflow-auto">
        <table aria-label="Agents" className="w-full text-[13px]">
          <thead>
            <tr className="border-b border-[#333333] text-left">
              <th className="py-1 pr-3">Name</th>
              <th className="py-1 pr-3">Phone</th>
              <th className="py-1 pr-3">Role</th>
              <th className="py-1 pr-3">Unit</th>
              <th className="py-1 pr-3">Phone linked</th>
              <th className="py-1 pr-3">Last seen</th>
              <th className="py-1">Actions</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((a) => (
              <tr key={a.id} className={`border-b border-[#EEEEEE] ${a.is_active ? "" : "text-[#999999]"}`}>
                <td className="py-1 pr-3">
                  {a.full_name}
                  {a.is_reserve ? " (reserve)" : ""}
                  {a.is_active ? "" : " — inactive"}
                </td>
                <td className="py-1 pr-3">{a.phone}</td>
                <td className="py-1 pr-3">{a.role}</td>
                <td className="py-1 pr-3">
                  {a.unit_name ?? "—"} <span className="text-[#666666]">{a.assignment_code}</span>
                </td>
                <td className="py-1 pr-3">{a.device_bound ? "Yes" : "No"}</td>
                <td className="py-1 pr-3">
                  {a.last_seen_at ? new Date(a.last_seen_at).toLocaleString("en-GB", { timeZone: "Africa/Lagos" }) : "Never"}
                </td>
                <td className="flex flex-wrap gap-1 py-1">
                  <button
                    type="button"
                    className={button}
                    onClick={() => {
                      if (!window.confirm(`Give ${a.full_name} a new PIN? The old PIN stops working.`)) return;
                      void act(`PIN reset for ${a.full_name}`, async () => {
                        const res = await resetPin(token, a.id);
                        setNewPin({ name: a.full_name, pin: res.pin });
                      });
                    }}
                  >
                    Reset PIN
                  </button>
                  <button
                    type="button"
                    className={button}
                    disabled={!a.device_bound}
                    onClick={() => {
                      if (!window.confirm(`Release ${a.full_name}'s phone so they can sign in on another one?`)) return;
                      void act(`Phone released for ${a.full_name}`, () => releaseDevice(token, a.id));
                    }}
                  >
                    Release phone
                  </button>
                  <button
                    type="button"
                    className={button}
                    onClick={() => {
                      const verb = a.is_active ? "Deactivate" : "Reactivate";
                      if (!window.confirm(`${verb} ${a.full_name}?`)) return;
                      void act(`${verb}d ${a.full_name}`, () =>
                        patchAgent(token, a.id, { is_active: !a.is_active })
                      );
                    }}
                  >
                    {a.is_active ? "Deactivate" : "Reactivate"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-3 text-[13px]">
        <button type="button" className={button} disabled={page <= 1} onClick={() => setPage(page - 1)}>
          Previous
        </button>
        <span>
          Page {page} of {pages}
        </span>
        <button type="button" className={button} disabled={page >= pages} onClick={() => setPage(page + 1)}>
          Next
        </button>
      </div>
    </section>
  );
}

export function AdminAgentsPanel({ token, onAuthExpired }: { token: string; onAuthExpired?: () => void }) {
  const [refreshKey, setRefreshKey] = useState(0);
  const onAuthError = useCallback(
    (err: unknown) => {
      if (err instanceof SituationAdminError && err.status === 401) onAuthExpired?.();
    },
    [onAuthExpired]
  );
  return (
    <div className="space-y-6">
      <ImportSection token={token} onImported={() => setRefreshKey((k) => k + 1)} onAuthError={onAuthError} />
      <RosterSection token={token} refreshKey={refreshKey} onAuthError={onAuthError} />
    </div>
  );
}

export function AdminAgentsClient() {
  return (
    <AdminAuthShell
      activeTab="agents"
      title="Agents"
      subtitle="Import field agents, hand out PINs, and manage phones and access."
    >
      {({ token, onAuthExpired }) => <AdminAgentsPanel token={token} onAuthExpired={onAuthExpired} />}
    </AdminAuthShell>
  );
}
