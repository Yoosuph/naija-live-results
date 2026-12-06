import { formatWatShortTime, formatWatTime } from "./format";

export type LiveConnectionState =
  | "live"
  | "polling"
  | "reconnecting"
  | "paused"
  | "offline";

export interface LiveStatusContext {
  state: LiveConnectionState;
  lastUpdatedIso: string | null;
  lastUpdatedWat: string | null;
  lastKnownSavedAt: string | null;
  consecutiveSseFailures: number;
  consecutivePollFailures: number;
  isPausedByUser: boolean;
  isDocumentHidden: boolean;
  isBrowserOffline: boolean;
}

export type LiveStatusEvent =
  | { type: "USER_PAUSE" }
  | { type: "USER_RESUME" }
  | { type: "BROWSER_OFFLINE" }
  | { type: "BROWSER_ONLINE" }
  | { type: "TAB_HIDDEN" }
  | { type: "TAB_VISIBLE" }
  | { type: "SSE_CONNECTING" }
  | { type: "SSE_CONNECTED" }
  | { type: "SSE_HEARTBEAT" }
  | { type: "SSE_UPDATE"; lastUpdatedIso?: string | null; lastUpdatedWat?: string | null }
  | { type: "SSE_ERROR_OR_TIMEOUT"; maxSseFailures?: number }
  | {
      type: "POLL_SUCCESS";
      lastUpdatedIso?: string | null;
      lastUpdatedWat?: string | null;
      savedAt?: string | null;
    }
  | { type: "POLL_FAILURE"; savedAt?: string | null };

export const DEFAULT_MAX_SSE_FAILURES = 3;

export function createInitialLiveStatus(opts?: {
  lastUpdatedIso?: string | null;
  lastUpdatedWat?: string | null;
  lastKnownSavedAt?: string | null;
  isBrowserOffline?: boolean;
}): LiveStatusContext {
  const isBrowserOffline = opts?.isBrowserOffline ?? false;
  return {
    state: isBrowserOffline ? "offline" : "live",
    lastUpdatedIso: opts?.lastUpdatedIso ?? null,
    lastUpdatedWat: opts?.lastUpdatedWat ?? null,
    lastKnownSavedAt: opts?.lastKnownSavedAt ?? opts?.lastUpdatedIso ?? null,
    consecutiveSseFailures: 0,
    consecutivePollFailures: 0,
    isPausedByUser: false,
    isDocumentHidden: false,
    isBrowserOffline,
  };
}

export function reduceLiveStatus(
  ctx: LiveStatusContext,
  event: LiveStatusEvent
): LiveStatusContext {
  switch (event.type) {
    case "USER_PAUSE":
      return {
        ...ctx,
        isPausedByUser: true,
        state: ctx.isBrowserOffline ? "offline" : "paused",
      };

    case "USER_RESUME":
      return {
        ...ctx,
        isPausedByUser: false,
        consecutiveSseFailures: 0,
        state: ctx.isBrowserOffline ? "offline" : "reconnecting",
      };

    case "BROWSER_OFFLINE":
      return {
        ...ctx,
        isBrowserOffline: true,
        state: "offline",
      };

    case "BROWSER_ONLINE":
      return {
        ...ctx,
        isBrowserOffline: false,
        consecutiveSseFailures: 0,
        consecutivePollFailures: 0,
        state: ctx.isPausedByUser ? "paused" : "reconnecting",
      };

    case "TAB_HIDDEN":
      return {
        ...ctx,
        isDocumentHidden: true,
      };

    case "TAB_VISIBLE":
      return {
        ...ctx,
        isDocumentHidden: false,
        state: ctx.isBrowserOffline
          ? "offline"
          : ctx.isPausedByUser
            ? "paused"
            : ctx.state === "offline"
              ? "reconnecting"
              : ctx.state,
      };

    case "SSE_CONNECTING":
      if (ctx.isPausedByUser || ctx.isBrowserOffline || ctx.consecutivePollFailures > 0) {
        return ctx;
      }
      return {
        ...ctx,
        state: ctx.state === "live" ? "live" : "reconnecting",
      };

    case "SSE_CONNECTED":
      if (ctx.isPausedByUser || ctx.isBrowserOffline) return ctx;
      return {
        ...ctx,
        consecutiveSseFailures: 0,
        consecutivePollFailures: 0,
        state: "live",
      };

    case "SSE_HEARTBEAT":
      if (ctx.isPausedByUser || ctx.isBrowserOffline) return ctx;
      return {
        ...ctx,
        consecutiveSseFailures: 0,
        state: "live",
      };

    case "SSE_UPDATE": {
      const nextIso = event.lastUpdatedIso ?? ctx.lastUpdatedIso;
      const nextWat =
        event.lastUpdatedWat ??
        (event.lastUpdatedIso ? formatWatTime(event.lastUpdatedIso) : ctx.lastUpdatedWat);
      return {
        ...ctx,
        consecutiveSseFailures: 0,
        consecutivePollFailures: 0,
        lastUpdatedIso: nextIso,
        lastUpdatedWat: nextWat,
        lastKnownSavedAt: nextIso ?? ctx.lastKnownSavedAt,
        state: ctx.isPausedByUser ? "paused" : ctx.isBrowserOffline ? "offline" : "live",
      };
    }

    case "SSE_ERROR_OR_TIMEOUT": {
      if (ctx.isPausedByUser) return ctx;
      if (ctx.isBrowserOffline || ctx.consecutivePollFailures > 0) {
        return { ...ctx, state: "offline" };
      }
      const maxFails = event.maxSseFailures ?? DEFAULT_MAX_SSE_FAILURES;
      const failures = ctx.consecutiveSseFailures + 1;
      const nextState: LiveConnectionState =
        failures >= maxFails ? "polling" : "reconnecting";
      return {
        ...ctx,
        consecutiveSseFailures: failures,
        state: nextState,
      };
    }

    case "POLL_SUCCESS": {
      const nextIso = event.lastUpdatedIso ?? ctx.lastUpdatedIso;
      const nextWat =
        event.lastUpdatedWat ??
        (event.lastUpdatedIso ? formatWatTime(event.lastUpdatedIso) : ctx.lastUpdatedWat);
      const nextSavedAt = event.savedAt ?? nextIso ?? ctx.lastKnownSavedAt;
      let nextState = ctx.state;
      if (ctx.isPausedByUser) {
        nextState = "paused";
      } else if (ctx.isBrowserOffline) {
        nextState = "live";
      } else if (ctx.state === "offline" || ctx.state === "reconnecting") {
        nextState = ctx.consecutiveSseFailures >= DEFAULT_MAX_SSE_FAILURES ? "polling" : "live";
      }
      return {
        ...ctx,
        isBrowserOffline: false,
        consecutivePollFailures: 0,
        lastUpdatedIso: nextIso,
        lastUpdatedWat: nextWat,
        lastKnownSavedAt: nextSavedAt,
        state: nextState,
      };
    }

    case "POLL_FAILURE":
      return {
        ...ctx,
        consecutivePollFailures: ctx.consecutivePollFailures + 1,
        lastKnownSavedAt: event.savedAt ?? ctx.lastKnownSavedAt,
        state: "offline",
      };
  }
}

export function formatLiveStatusLine(ctx: LiveStatusContext): string {
  if (ctx.state === "offline") {
    const ts = ctx.lastKnownSavedAt ?? ctx.lastUpdatedIso;
    if (ts) {
      return `Offline – showing last known results from ${formatWatShortTime(ts)}`;
    }
    return "Offline – unable to reach results API";
  }

  if (ctx.state === "reconnecting") {
    return "Reconnecting…";
  }

  const wat = ctx.lastUpdatedWat || formatWatTime(ctx.lastUpdatedIso);
  if (ctx.state === "paused") {
    return `Paused · Updated ${wat}`;
  }

  return `Live · Updated ${wat}`;
}
