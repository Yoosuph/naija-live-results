"use client";

import { type ReactNode, useState } from "react";
import { t } from "../i18n";
import { enqueueReport } from "../outbox";
import { routeHref } from "../route";
import { newUuid } from "../session";
import type { ElectionDayInfo, ReportIn, ReportType } from "../types";

export interface SubmitOptions {
  raceId?: number;
  supersedesUuid?: string;
  /** Called with the new report's uuid after it is queued (Task 13: attach evidence). */
  afterQueued?: (reportUuid: string) => Promise<void>;
}

export type SubmitReport = (
  payload: Record<string, unknown>,
  opts?: SubmitOptions
) => Promise<void>;

interface Position {
  lat: number;
  lon: number;
  accuracy: number;
}

/** One GPS fix, or null if the phone refuses, has none, or takes longer than `timeoutMs`. */
export function getPosition(timeoutMs = 10_000): Promise<Position | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (value: Position | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs + 500);
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          clearTimeout(timer);
          finish({
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
          });
        },
        () => {
          clearTimeout(timer);
          finish(null);
        },
        { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60_000 }
      );
    } catch {
      clearTimeout(timer);
      finish(null);
    }
  });
}

/**
 * Wraps a report form: builds the ReportIn (client uuid, device time, GPS), saves it
 * to the outbox, nudges a send, then hands back to the app.
 */
export function ReportForm({ type, day, proxy, subtitle, onDone, flushNow, children }: {
  type: ReportType;
  /** The election day the phone saw when the form opened; stamped on the report. */
  day?: ElectionDayInfo | null;
  proxy?: number;
  subtitle?: string;
  onDone: (message: string) => void;
  flushNow: () => Promise<void>;
  children: (submit: SubmitReport, busy: boolean) => ReactNode;
}) {
  const [stage, setStage] = useState<"idle" | "locating" | "saving">("idle");
  const [error, setError] = useState<string | null>(null);

  const submit: SubmitReport = async (payload, opts = {}) => {
    if (stage !== "idle") return;
    setError(null);
    setStage("locating");
    try {
      const position = await getPosition(10_000);
      setStage("saving");
      const body: ReportIn = {
        uuid: newUuid(),
        type,
        race_id: opts.raceId ?? null,
        device_time: new Date().toISOString(),
        lat: position?.lat ?? null,
        lon: position?.lon ?? null,
        accuracy_m: position?.accuracy ?? null,
        supersedes_uuid: opts.supersedesUuid ?? null,
        payload,
        election_day: day?.slug ?? null,
        rehearsal: day ? day.status === "rehearsal" : null,
      };
      await enqueueReport(body, proxy);
      if (opts.afterQueued) await opts.afterQueued(body.uuid);
      void flushNow();
      onDone(t("report.saved"));
    } catch {
      setError(t("error.generic"));
      setStage("idle");
    }
  };

  const busy = stage !== "idle";
  return (
    <section className="flex flex-col gap-4">
      <div>
        <a
          href={routeHref({ view: "home" })}
          className="inline-flex min-h-[44px] items-center text-[14px] text-[#4774CC] underline"
        >
          ← {t("common.back")}
        </a>
        <h1 className="text-[22px] font-bold leading-tight text-[#000000]">{t(`type.${type}`)}</h1>
        {subtitle ? <p className="text-[14px] text-[#666666]">{subtitle}</p> : null}
      </div>
      {children(submit, busy)}
      {stage === "locating" ? (
        <p className="text-[14px] text-[#666666]">{t("report.gettingLocation")}</p>
      ) : null}
      {stage === "saving" ? <p className="text-[14px] text-[#666666]">{t("report.saving")}</p> : null}
      {error ? (
        <p role="alert" className="text-[14px] font-semibold text-[#B5443B]">
          {error}
        </p>
      ) : null}
    </section>
  );
}
