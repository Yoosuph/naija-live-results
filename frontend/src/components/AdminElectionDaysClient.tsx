"use client";

import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  type AdminElectionDay,
  type DayStatus,
  SituationAdminError,
  addRace,
  createElectionDay,
  listElectionDays,
  setDayStatus,
  wipeRehearsal,
} from "@/lib/situation-admin-api";
import { AdminAuthShell } from "./AdminAuthShell";
import { LoadingBlock, Skeleton } from "./Skeleton";

const button =
  "px-3 py-1.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[#333333] text-[13px] font-semibold disabled:opacity-50 cursor-pointer";
const input =
  "rounded-[2px] border border-[#CCCCCC] px-3 py-2 text-[14px] text-[#333333] focus:outline-none focus:border-[#333333]";

// Mirrors backend admin_api.ALLOWED_TRANSITIONS.
const MOVES: Record<DayStatus, { to: DayStatus; label: string; confirm?: string }[]> = {
  setup: [
    { to: "rehearsal", label: "Start rehearsal" },
    { to: "live", label: "Go live", confirm: "Go live? Agents' reports will count as real from now on." },
  ],
  rehearsal: [
    { to: "setup", label: "Back to setup" },
    { to: "live", label: "Go live", confirm: "Go live? Agents' reports will count as real from now on." },
  ],
  live: [{ to: "closed", label: "Close day", confirm: "Close the day? Agents can no longer send reports." }],
  closed: [],
};
const STATUS_LABEL: Record<DayStatus, string> = {
  setup: "Setup",
  rehearsal: "Rehearsal",
  live: "Live",
  closed: "Closed",
};
const OFFICES = [
  { value: "governorship", label: "Governorship" },
  { value: "presidential", label: "Presidential" },
  { value: "senate", label: "Senate" },
  { value: "house_of_reps", label: "House of Reps" },
  { value: "state_assembly", label: "State Assembly" },
];
const CONSTITUENCY_OFFICES = new Set(["senate", "house_of_reps", "state_assembly"]);

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong";
}

function AddRaceForm({ day, token, onAdded, onError }: {
  day: AdminElectionDay;
  token: string;
  onAdded: () => void;
  onError: (err: unknown) => void;
}) {
  const [office, setOffice] = useState("governorship");
  const [constituency, setConstituency] = useState("");
  const [name, setName] = useState("");
  const [rows, setRows] = useState([{ party: "", name: "" }]);
  const [busy, setBusy] = useState(false);
  const needsConstituency = CONSTITUENCY_OFFICES.has(office);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await addRace(token, day.slug, {
        office,
        ...(needsConstituency ? { constituency_slug: constituency.trim() } : {}),
        name: name.trim(),
        candidates: rows
          .filter((r) => r.party.trim() && r.name.trim())
          .map((r) => ({ party: r.party.trim().toUpperCase(), name: r.name.trim() })),
      });
      setName("");
      setConstituency("");
      setRows([{ party: "", name: "" }]);
      onAdded();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2 border-t border-[#EEEEEE] pt-3">
      <h3 className="text-[14px] font-bold">Add a race</h3>
      <div className="flex flex-wrap gap-2">
        <label className="text-[12px] font-semibold">
          Office
          <select className={`${input} mt-1 block`} value={office} onChange={(e) => setOffice(e.target.value)}>
            {OFFICES.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        {needsConstituency ? (
          <label className="text-[12px] font-semibold">
            Constituency slug
            <input
              className={`${input} mt-1 block`}
              placeholder="e.g. jigawa-north-east"
              value={constituency}
              onChange={(e) => setConstituency(e.target.value)}
            />
          </label>
        ) : null}
        <label className="flex-1 text-[12px] font-semibold">
          Race name
          <input className={`${input} mt-1 block w-full`} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
      {rows.map((row, i) => (
        <div key={i} className="flex flex-wrap gap-2">
          <label className="text-[12px] font-semibold">
            Party {i + 1}
            <input
              className={`${input} mt-1 block w-[100px] uppercase`}
              maxLength={6}
              value={row.party}
              onChange={(e) =>
                setRows(rows.map((r, j) => (j === i ? { ...r, party: e.target.value } : r)))
              }
            />
          </label>
          <label className="flex-1 text-[12px] font-semibold">
            Candidate {i + 1}
            <input
              className={`${input} mt-1 block w-full`}
              value={row.name}
              onChange={(e) =>
                setRows(rows.map((r, j) => (j === i ? { ...r, name: e.target.value } : r)))
              }
            />
          </label>
        </div>
      ))}
      <div className="flex gap-2">
        <button type="button" className={button} onClick={() => setRows([...rows, { party: "", name: "" }])}>
          Add candidate
        </button>
        <button type="submit" className={button} disabled={busy || !name.trim()}>
          Add race
        </button>
      </div>
    </form>
  );
}

function DayCard({ day, token, onChanged, onAuthError }: {
  day: AdminElectionDay;
  token: string;
  onChanged: () => void;
  onAuthError: (err: unknown) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmSlug, setConfirmSlug] = useState("");
  const [busy, setBusy] = useState(false);

  const fail = (err: unknown) => {
    onAuthError(err);
    setError(messageOf(err));
  };

  async function move(to: DayStatus, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setError(null);
    try {
      await setDayStatus(token, day.slug, to);
      onChanged();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function wipe() {
    setBusy(true);
    setError(null);
    try {
      const res = await wipeRehearsal(token, day.slug);
      setNotice(`Wiped ${res.reports} reports and ${res.evidence} files.`);
      setConfirmSlug("");
      onChanged();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  const canEdit = day.status === "setup" || day.status === "rehearsal";

  return (
    <section aria-label={day.name} className="space-y-3 border border-[#CCCCCC] p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[18px] font-bold text-[#333333]">{day.name}</h2>
        <span className="text-[13px] text-[#666666]">
          {day.slug} · {day.date} · <strong className="text-[#333333]">{STATUS_LABEL[day.status]}</strong>
        </span>
      </div>
      {day.races.length > 0 ? (
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b border-[#333333] text-left">
              <th className="py-1 pr-3">Race</th>
              <th className="py-1 pr-3">Office</th>
              <th className="py-1">Parties</th>
            </tr>
          </thead>
          <tbody>
            {day.races.map((r) => (
              <tr key={r.id} className="border-b border-[#EEEEEE]">
                <td className="py-1 pr-3">{r.name}</td>
                <td className="py-1 pr-3">{r.office}</td>
                <td className="py-1">{r.candidates.map((c) => c.party).join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-[13px] text-[#666666]">No races yet.</p>
      )}
      <div className="flex flex-wrap gap-2">
        {MOVES[day.status].map((m) => (
          <button key={m.to} type="button" className={button} disabled={busy} onClick={() => void move(m.to, m.confirm)}>
            {m.label}
          </button>
        ))}
      </div>
      {error ? (
        <p role="alert" className="text-[13px] text-[#B5443B]">
          {error}
        </p>
      ) : null}
      {notice ? <p className="text-[13px] text-[#333333]">{notice}</p> : null}
      {canEdit ? (
        <>
          <AddRaceForm day={day} token={token} onAdded={onChanged} onError={fail} />
          <div className="space-y-2 border-t border-[#EEEEEE] pt-3">
            <h3 className="text-[14px] font-bold text-[#B5443B]">Wipe rehearsal data</h3>
            <p className="text-[13px] text-[#666666]">
              Deletes every rehearsal report and file for this day. Required before going live.
            </p>
            <label className="block text-[12px] font-semibold">
              Type {day.slug} to confirm
              <input
                className={`${input} mt-1 block`}
                value={confirmSlug}
                onChange={(e) => setConfirmSlug(e.target.value)}
              />
            </label>
            <button
              type="button"
              className={button}
              disabled={busy || confirmSlug !== day.slug}
              onClick={() => void wipe()}
            >
              Wipe rehearsal data
            </button>
          </div>
        </>
      ) : null}
    </section>
  );
}

function CreateDayForm({ token, onCreated, onError }: {
  token: string;
  onCreated: () => void;
  onError: (err: unknown) => void;
}) {
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [date, setDate] = useState("");

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    try {
      await createElectionDay(token, { slug: slug.trim(), name: name.trim(), date });
      setSlug("");
      setName("");
      setDate("");
      onCreated();
    } catch (err) {
      onError(err);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-2 border border-[#CCCCCC] p-4">
      <h2 className="w-full text-[18px] font-bold text-[#333333]">New election day</h2>
      <label className="text-[12px] font-semibold">
        Slug
        <input className={`${input} mt-1 block`} placeholder="gov-2027" value={slug} onChange={(e) => setSlug(e.target.value)} />
      </label>
      <label className="flex-1 text-[12px] font-semibold">
        Name
        <input className={`${input} mt-1 block w-full`} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="text-[12px] font-semibold">
        Date
        <input type="date" className={`${input} mt-1 block`} value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <button type="submit" className={button} disabled={!slug.trim() || !name.trim() || !date}>
        Create day
      </button>
    </form>
  );
}

export function AdminElectionDaysPanel({ token, onAuthExpired }: { token: string; onAuthExpired?: () => void }) {
  const [days, setDays] = useState<AdminElectionDay[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const onAuthError = useCallback(
    (err: unknown) => {
      if (err instanceof SituationAdminError && err.status === 401) onAuthExpired?.();
    },
    [onAuthExpired]
  );

  const load = useCallback(async () => {
    try {
      const next = await listElectionDays(token);
      if (!mounted.current) return;
      setDays(next);
      setError(null);
    } catch (err) {
      if (!mounted.current) return;
      onAuthError(err);
      setError(messageOf(err));
    }
  }, [token, onAuthError]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      {error ? (
        <p role="alert" className="text-[13px] text-[#B5443B]">
          {error}
        </p>
      ) : null}
      <CreateDayForm
        token={token}
        onCreated={() => void load()}
        onError={(err) => {
          onAuthError(err);
          setError(messageOf(err));
        }}
      />
      {days === null ? (
        <LoadingBlock label="Loading election days" className="space-y-3">
          {[0, 1].map((i) => (
            <div key={i} className="space-y-2 border border-[#EEEEEE] p-4">
              <Skeleton className="h-5 w-1/3" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-9 w-2/3" />
            </div>
          ))}
        </LoadingBlock>
      ) : days.length === 0 ? (
        <p className="text-[13px] text-[#666666]">No election days yet.</p>
      ) : (
        days.map((day) => (
          <DayCard key={day.slug} day={day} token={token} onChanged={() => void load()} onAuthError={onAuthError} />
        ))
      )}
    </div>
  );
}

export function AdminElectionDaysClient() {
  return (
    <AdminAuthShell
      activeTab="election-days"
      title="Election days"
      subtitle="Set up the day's races, run rehearsals, then go live and close."
    >
      {({ token, onAuthExpired }) => <AdminElectionDaysPanel token={token} onAuthExpired={onAuthExpired} />}
    </AdminAuthShell>
  );
}
