// Offline outbox: every report and file is saved on the phone first, then sent when
// the network allows. Items carry client UUIDs, so re-sending is always safe.

import { AgentApiError, postReport, putEvidence } from "./agent-api";
import { getCachedMe } from "./session";
import type { EvidenceAck, EvidenceMeta, ReportAck, ReportIn } from "./types";

const DB_NAME = "pdp-agent-outbox";
const DB_VERSION = 1;
type StoreName = "reports" | "evidence";

export type ItemState = "pending" | "sent" | "failed";

interface OutboxItem {
  uuid: string;
  state: ItemState;
  attempts: number;
  nextAttemptAt: number;
  error?: string;
  seq: number;
  /**
   * The agent signed in when the item was queued. Only that agent's session sends it, so a
   * reserve who signs in on the same phone cannot send it as their own (wrong unit).
   */
  ownerAgentId?: number;
}

function signedInAgentId(): number | undefined {
  return getCachedMe()?.agent.id;
}

export interface OutboxReport extends OutboxItem {
  body: ReportIn;
  proxyAgentId?: number;
  flags?: string[];
  /** The server kept it but set it aside for the desk to check (made for the wrong day). */
  heldForReview?: boolean;
}

export interface OutboxEvidence extends OutboxItem {
  meta: EvidenceMeta;
  /** Raw bytes until sent, then null to free space on the phone. */
  data: ArrayBuffer | null;
  size: number;
}

export interface OutboxApi {
  postReport(body: ReportIn, proxyAgentId?: number): Promise<ReportAck>;
  putEvidence(meta: EvidenceMeta, blob: Blob): Promise<EvidenceAck>;
}

export interface FlushResult {
  sent: number;
  failed: number;
  pending: number;
  authRequired: boolean;
}

const defaultApi: OutboxApi = { postReport, putEvidence };
const MAX_BACKOFF_MS = 300_000;
// When the request never reached the server, retrying costs it nothing, and phones with
// "data on, no signal" never fire an `online` event when signal returns: keep retrying
// at the 30 s poll rate so a report goes out within ~30 s of coverage coming back.
const NETWORK_MAX_BACKOFF_MS = 30_000;
const BASE_BACKOFF_MS = 5_000;
const REPORT_NOT_ACCEPTED = "The report for this file was not accepted";

// ---- change notifications -------------------------------------------------

export type OutboxEvent = "enqueued" | "flushed";
const listeners = new Set<(event: OutboxEvent) => void>();

export function subscribeOutbox(listener: (event: OutboxEvent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit(event: OutboxEvent): void {
  for (const listener of listeners) listener(event);
}

// ---- IndexedDB plumbing ---------------------------------------------------

let dbPromise: Promise<IDBDatabase> | null = null;
let lastSeq = 0;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const name of ["reports", "evidence"] as const) {
          if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: "uuid" });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        reject(req.error);
      };
    });
  }
  return dbPromise;
}

/** Close the connection; the next call reopens it. */
export function closeOutboxDb(): void {
  const pending = dbPromise;
  dbPromise = null;
  pending?.then((db) => db.close()).catch(() => undefined);
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function getAll<T>(store: StoreName): Promise<T[]> {
  const db = await openDb();
  return new Promise<T[]>((resolve, reject) => {
    const req = db.transaction(store).objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}

async function put(store: StoreName, value: OutboxReport | OutboxEvidence): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(store, "readwrite");
  tx.objectStore(store).put(value);
  await done(tx);
}

/** Insert unless an item with this uuid already exists (enqueue is idempotent). */
async function addIfAbsent(store: StoreName, value: OutboxReport | OutboxEvidence): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(store, "readwrite");
  const objects = tx.objectStore(store);
  const existing = objects.getKey(value.uuid);
  existing.onsuccess = () => {
    if (existing.result === undefined) objects.add(value);
  };
  await done(tx);
}

function nextSeq(): number {
  lastSeq = Math.max(Date.now(), lastSeq + 1);
  return lastSeq;
}

// ---- public API -----------------------------------------------------------

export async function enqueueReport(
  body: ReportIn,
  proxyAgentId?: number,
  ownerAgentId: number | undefined = signedInAgentId()
): Promise<void> {
  await addIfAbsent("reports", {
    uuid: body.uuid,
    body,
    ...(proxyAgentId === undefined ? {} : { proxyAgentId }),
    ...(ownerAgentId === undefined ? {} : { ownerAgentId }),
    state: "pending",
    attempts: 0,
    nextAttemptAt: 0,
    seq: nextSeq(),
  });
  emit("enqueued");
}

export async function enqueueEvidence(
  meta: EvidenceMeta,
  blob: Blob,
  ownerAgentId: number | undefined = signedInAgentId()
): Promise<void> {
  const data = await blob.arrayBuffer();
  await addIfAbsent("evidence", {
    uuid: meta.uuid,
    meta,
    ...(ownerAgentId === undefined ? {} : { ownerAgentId }),
    data,
    size: data.byteLength,
    state: "pending",
    attempts: 0,
    nextAttemptAt: 0,
    seq: nextSeq(),
  });
  emit("enqueued");
}

export async function listOutbox(): Promise<{
  reports: OutboxReport[];
  evidence: OutboxEvidence[];
}> {
  const bySeq = (a: OutboxItem, b: OutboxItem) => a.seq - b.seq;
  const [reports, evidence] = await Promise.all([
    getAll<OutboxReport>("reports"),
    getAll<OutboxEvidence>("evidence"),
  ]);
  return { reports: reports.sort(bySeq), evidence: evidence.sort(bySeq) };
}

export async function pendingCount(): Promise<number> {
  const { reports, evidence } = await listOutbox();
  return [...reports, ...evidence].filter((i) => i.state === "pending").length;
}

type Outcome = "retry" | "retry-continue" | "auth" | "fail";

function classify(err: unknown, isEvidence: boolean): Outcome {
  if (!(err instanceof AgentApiError)) return "retry";
  if (err.status === 401) return "auth";
  if (err.isNetwork || err.status === 0 || err.status >= 500 || err.status === 429) return "retry";
  if (err.status === 409 && err.detail === "Reporting is not open") return "retry";
  // The report may still be on its way (sent from another screen); try the file later.
  if (isEvidence && err.status === 404) return "retry-continue";
  return "fail";
}

function backoff(item: OutboxItem, err: unknown, now: number): void {
  item.attempts += 1;
  const retryAfterMs = err instanceof AgentApiError ? err.retryAfterMs : 0;
  const cap = err instanceof AgentApiError && err.isNetwork ? NETWORK_MAX_BACKOFF_MS : MAX_BACKOFF_MS;
  item.nextAttemptAt =
    now + Math.max(retryAfterMs, Math.min(cap, BASE_BACKOFF_MS * 2 ** item.attempts));
}

function detailOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function runFlush(api: OutboxApi, now: number, force: boolean): Promise<FlushResult> {
  const { reports, evidence } = await listOutbox();
  const current = signedInAgentId();
  // Items queued by another agent on this phone wait for that agent to sign in again.
  const mine = (item: OutboxItem) => item.ownerAgentId === undefined || item.ownerAgentId === current;
  const due = (item: OutboxItem) =>
    item.state === "pending" && mine(item) && (force || item.nextAttemptAt <= now);
  let sent = 0;
  let failed = 0;
  let authRequired = false;
  let stopped = false;

  /** Returns false when the whole flush must stop. */
  const handleError = async (
    store: StoreName,
    item: OutboxReport | OutboxEvidence,
    err: unknown
  ): Promise<boolean> => {
    const outcome = classify(err, store === "evidence");
    if (outcome === "auth") {
      authRequired = true;
      return false;
    }
    if (outcome === "fail") {
      item.state = "failed";
      item.error = detailOf(err);
      failed += 1;
      await put(store, item);
      return true;
    }
    backoff(item, err, now);
    await put(store, item);
    return outcome === "retry-continue";
  };

  for (const report of reports) {
    if (!due(report)) continue;
    try {
      const ack = await api.postReport(report.body, report.proxyAgentId);
      report.state = "sent";
      report.flags = ack.flags;
      report.heldForReview = ack.quarantined === true;
      delete report.error;
      sent += 1;
      await put("reports", report);
    } catch (err) {
      if (!(await handleError("reports", report, err))) {
        stopped = true;
        break;
      }
    }
  }

  if (!stopped) {
    const reportState = new Map(reports.map((r) => [r.uuid, r.state]));
    const ordered = [
      ...evidence.filter((e) => e.meta.variant === "preview"),
      ...evidence.filter((e) => e.meta.variant !== "preview"),
    ];
    for (const item of ordered) {
      if (!due(item)) continue;
      const parent = reportState.get(item.meta.reportUuid);
      if (parent === "pending") continue;
      if (parent === "failed" || item.data === null) {
        item.state = "failed";
        item.error = REPORT_NOT_ACCEPTED;
        failed += 1;
        await put("evidence", item);
        continue;
      }
      try {
        await api.putEvidence(item.meta, new Blob([item.data], { type: item.meta.contentType }));
        item.state = "sent";
        item.data = null;
        delete item.error;
        sent += 1;
        await put("evidence", item);
      } catch (err) {
        if (!(await handleError("evidence", item, err))) break;
      }
    }
  }

  return { sent, failed, pending: await pendingCount(), authRequired };
}

let inFlight: Promise<FlushResult> | null = null;
let followUp: { api: OutboxApi; force: boolean } | null = null;

/**
 * Send everything that is due: reports first, then photo previews, then originals.
 * Concurrent calls share one run; a call that arrives during a run also schedules one
 * follow-up run (keeping `force`), so a "back online" or "Send now" press, or an item
 * queued mid-run, is never swallowed. `force` ignores backoff.
 */
export function flush(
  api: OutboxApi = defaultApi,
  now: number = Date.now(),
  opts: { force?: boolean } = {}
): Promise<FlushResult> {
  const force = opts.force ?? false;
  if (inFlight) {
    followUp = { api, force: force || (followUp?.force ?? false) };
    return inFlight;
  }
  inFlight = runFlush(api, now, force).finally(() => {
    inFlight = null;
    emit("flushed");
    const next = followUp;
    followUp = null;
    if (next) void flush(next.api, Date.now(), { force: next.force }).catch(() => undefined);
  });
  return inFlight;
}

/** Resolves once no flush is running or scheduled (sign-out, tests). */
export async function outboxIdle(): Promise<void> {
  while (inFlight) {
    await inFlight.catch(() => undefined);
  }
}
