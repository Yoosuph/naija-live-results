import { useCallback, useEffect, useRef, useState } from "react";
import { flush, listOutbox, subscribeOutbox } from "./outbox";

export interface OutboxStatus {
  pending: number;
  failed: number;
  flushing: boolean;
  authRequired: boolean;
  flushNow: () => Promise<void>;
}

/** Live outbox counts; sends on mount, when back online, every 30 s and after each enqueue. */
export function useOutbox(intervalMs = 30_000): OutboxStatus {
  const [counts, setCounts] = useState({ pending: 0, failed: 0 });
  const [flushing, setFlushing] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    const { reports, evidence } = await listOutbox();
    const items = [...reports, ...evidence];
    if (!mounted.current) return;
    setCounts({
      pending: items.filter((i) => i.state === "pending").length,
      failed: items.filter((i) => i.state === "failed").length,
    });
  }, []);

  const run = useCallback(
    async (force: boolean) => {
      if (mounted.current) setFlushing(true);
      try {
        const result = await flush(undefined, Date.now(), { force });
        if (mounted.current) setAuthRequired(result.authRequired);
      } catch {
        // Storage errors surface through the counts on the next refresh.
      } finally {
        if (mounted.current) setFlushing(false);
        await refresh();
      }
    },
    [refresh]
  );

  const flushNow = useCallback(() => run(true), [run]);

  useEffect(() => {
    mounted.current = true;
    void run(false);
    const onOnline = () => void run(true);
    window.addEventListener("online", onOnline);
    const timer = window.setInterval(() => void run(false), intervalMs);
    const unsubscribe = subscribeOutbox((event) => {
      if (event === "enqueued") void run(false);
      else void refresh();
    });
    return () => {
      mounted.current = false;
      window.removeEventListener("online", onOnline);
      window.clearInterval(timer);
      unsubscribe();
    };
  }, [run, refresh, intervalMs]);

  return { ...counts, flushing, authRequired, flushNow };
}
