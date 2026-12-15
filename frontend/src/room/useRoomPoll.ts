"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { roomFetch } from "./api";

/** Provided by RoomShell (and the Principal screen): the staff token and status callbacks. */
export interface RoomSessionValue {
  token: string;
  onSignedOut: () => void;
  onUpdated: (at: Date) => void;
  onFetching: (delta: 1 | -1) => void;
  /** Bumped after a desk action so every open poll refetches at once. */
  refreshTick?: number;
  /** Ask every poll in the room to refetch now. */
  refresh?: () => void;
}

export const RoomSessionContext = createContext<RoomSessionValue | null>(null);

export const DEFAULT_POLL_MS = (() => {
  const configured = Number(process.env.NEXT_PUBLIC_ROOM_POLL_MS);
  return Number.isFinite(configured) && configured >= 1000 ? configured : 15000;
})();

export interface RoomPoll<T> {
  data: T | null;
  error: string | null;
  signedOut: boolean;
  updatedAt: Date | null;
  loading: boolean;
}

function isHidden(): boolean {
  return typeof document !== "undefined" && document.hidden;
}

/**
 * Poll a room endpoint with ETag revalidation. 304 keeps the data; 401 keeps the data and
 * reports "signed out"; polling pauses while the tab is hidden and resumes at once on return.
 */
export function useRoomPoll<T>(
  path: string | null,
  opts: { intervalMs?: number } = {},
): RoomPoll<T> {
  const session = useContext(RoomSessionContext);
  const token = session?.token ?? "";
  const intervalMs = opts.intervalMs ?? DEFAULT_POLL_MS;
  const [state, setState] = useState<RoomPoll<T>>({
    data: null,
    error: null,
    signedOut: false,
    updatedAt: null,
    loading: path !== null,
  });
  const etagRef = useRef<string | null>(null);
  const inFlightRef = useRef(false);
  const pendingRef = useRef(false);
  const signalRef = useRef<AbortSignal | null>(null);
  // The token the server last refused: polling stops until a new one arrives, so expired
  // screens do not keep spending the office's shared request budget.
  const refusedTokenRef = useRef<string | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  // A new path is a new resource: forget the old data and validator.
  useEffect(() => {
    etagRef.current = null;
    setState({
      data: null,
      error: null,
      signedOut: false,
      updatedAt: null,
      loading: path !== null,
    });
  }, [path]);

  const poll = useCallback(
    async (signal: AbortSignal) => {
      if (!path || !token || isHidden() || refusedTokenRef.current === token)
        return;
      if (inFlightRef.current) {
        // A refresh asked for while a poll is running: run again once it finishes.
        pendingRef.current = true;
        return;
      }
      inFlightRef.current = true;
      sessionRef.current?.onFetching(1);
      try {
        const result = await roomFetch<T>(path, token, etagRef.current, signal);
        if (signal.aborted) return;
        const now = new Date();
        if (result.kind === "data") {
          etagRef.current = result.etag;
          setState({
            data: result.data,
            error: null,
            signedOut: false,
            updatedAt: now,
            loading: false,
          });
          sessionRef.current?.onUpdated(now);
        } else if (result.kind === "unchanged") {
          setState((s) => ({
            ...s,
            error: null,
            signedOut: false,
            updatedAt: now,
            loading: false,
          }));
          sessionRef.current?.onUpdated(now);
        } else if (result.kind === "signed-out") {
          refusedTokenRef.current = token;
          setState((s) => ({ ...s, signedOut: true, loading: false }));
          sessionRef.current?.onSignedOut();
        } else {
          setState((s) => ({ ...s, error: result.message, loading: false }));
        }
      } catch {
        // aborted on unmount or path change
      } finally {
        inFlightRef.current = false;
        sessionRef.current?.onFetching(-1);
        if (pendingRef.current && !signal.aborted) {
          pendingRef.current = false;
          void poll(signal);
        }
      }
    },
    [path, token],
  );

  useEffect(() => {
    if (!path || !token) return;
    const controller = new AbortController();
    signalRef.current = controller.signal;
    void poll(controller.signal);
    const timer = window.setInterval(
      () => void poll(controller.signal),
      intervalMs,
    );
    const onVisibility = () => {
      if (!isHidden()) void poll(controller.signal);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      controller.abort();
      inFlightRef.current = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [path, token, intervalMs, poll]);

  const refreshTick = session?.refreshTick ?? 0;
  useEffect(() => {
    const signal = signalRef.current;
    if (refreshTick > 0 && signal && !signal.aborted) void poll(signal);
  }, [refreshTick, poll]);

  return state;
}
