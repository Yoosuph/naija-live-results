import type { AgentMe, Ballot, TeamMember } from "./types";

const DEVICE_KEY = "pdp-agent-device-id";
const TOKEN_KEY = "pdp-agent-token";
const ME_KEY = "pdp-agent-me";
const TEAM_KEY = "pdp-agent-team";
const PROXY_BALLOT_PREFIX = "pdp-agent-proxy-ballot-";

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** A random v4 UUID; falls back to getRandomValues where randomUUID is unavailable. */
export function newUuid(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Stable id for this phone's browser; the server binds an agent to it on first login. */
export function getDeviceId(): string {
  const store = storage();
  const existing = store?.getItem(DEVICE_KEY);
  if (existing) return existing;
  const id = newUuid();
  store?.setItem(DEVICE_KEY, id);
  return id;
}

export function getToken(): string | null {
  return storage()?.getItem(TOKEN_KEY) ?? null;
}

export function setToken(token: string): void {
  storage()?.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  storage()?.removeItem(TOKEN_KEY);
}

export function getCachedMe(): AgentMe | null {
  const raw = storage()?.getItem(ME_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AgentMe;
  } catch {
    return null;
  }
}

export function setCachedMe(me: AgentMe): void {
  storage()?.setItem(ME_KEY, JSON.stringify(me));
}

function readJson<T>(key: string): T | null {
  const raw = storage()?.getItem(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** Last team list a supervisor loaded, so it can be used offline. */
export function getCachedTeam(): TeamMember[] | null {
  return readJson<TeamMember[]>(TEAM_KEY);
}

export function setCachedTeam(team: TeamMember[]): void {
  storage()?.setItem(TEAM_KEY, JSON.stringify(team));
}

export function getCachedProxyBallot(agentId: number): Ballot | null {
  return readJson<Ballot>(`${PROXY_BALLOT_PREFIX}${agentId}`);
}

export function setCachedProxyBallot(agentId: number, ballot: Ballot): void {
  storage()?.setItem(`${PROXY_BALLOT_PREFIX}${agentId}`, JSON.stringify(ballot));
}

/** Sign-out: forget the profile, team (other agents' phone numbers) and proxy ballots. */
export function clearCachedMe(): void {
  const store = storage();
  if (!store) return;
  store.removeItem(ME_KEY);
  store.removeItem(TEAM_KEY);
  for (let i = store.length - 1; i >= 0; i -= 1) {
    const key = store.key(i);
    if (key?.startsWith(PROXY_BALLOT_PREFIX)) store.removeItem(key);
  }
}

/** Ask the browser not to evict our storage (queued photos) under pressure. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // Not fatal: the outbox still works, it just may be evicted on a full phone.
  }
  return false;
}
