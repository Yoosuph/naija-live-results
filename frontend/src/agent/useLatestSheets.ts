import { useEffect, useState } from "react";
import { listMyReports } from "./agent-api";
import { listOutbox, subscribeOutbox } from "./outbox";

/**
 * race id → uuid of the newest result/collation sheet for this unit (from the server and
 * this phone's outbox), so sending again becomes a correction that supersedes it.
 * `proxyAgentId` selects sheets entered on behalf of a team member.
 */
export function useLatestSheets(
  type: "result" | "collation",
  unitCode: string,
  proxyAgentId?: number
): Record<number, string> {
  const [latest, setLatest] = useState<Record<number, string>>({});

  useEffect(() => {
    let alive = true;
    async function load() {
      const [server, local] = await Promise.all([
        listMyReports().catch(() => []),
        listOutbox().catch(() => ({ reports: [], evidence: [] })),
      ]);
      const best = new Map<number, { uuid: string; at: number }>();
      const consider = (raceId: number | null | undefined, uuid: string, time: string) => {
        if (raceId === null || raceId === undefined) return;
        const at = Date.parse(time);
        const current = best.get(raceId);
        if (!current || at > current.at) best.set(raceId, { uuid, at });
      };
      for (const r of server) {
        if (r.type === type && r.unit_code === unitCode) consider(r.race_id, r.uuid, r.server_time);
      }
      for (const r of local.reports) {
        if (r.body.type !== type || r.proxyAgentId !== proxyAgentId || r.state === "failed") continue;
        consider(r.body.race_id, r.uuid, r.body.device_time);
      }
      if (alive) setLatest(Object.fromEntries([...best].map(([race, v]) => [race, v.uuid])));
    }
    void load();
    const unsubscribe = subscribeOutbox(() => void load());
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [type, unitCode, proxyAgentId]);

  return latest;
}
