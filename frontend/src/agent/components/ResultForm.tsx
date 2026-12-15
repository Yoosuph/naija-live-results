"use client";

import { type FormEvent, useState } from "react";
import { t } from "../i18n";
import type { RaceBallot } from "../types";
import { FiguresForm, type FiguresValue, emptyFigures, figuresToNumbers } from "./FiguresForm";
import { MediaCapture, queueMedia } from "./MediaCapture";
import type { SubmitReport } from "./ReportForm";
import { Choice, FormError, PrimaryButton, YesNo } from "./fields";

export type SheetKind = { type: "result" } | { type: "collation"; level: "ward" | "lga" };

interface SheetProps {
  races: RaceBallot[];
  /** race id → uuid of the latest sheet already sent for it (opens as a correction). */
  previous: Record<number, string>;
  onSubmit: SubmitReport;
  busy: boolean;
}

/** EC8A (result) or EC8B/EC8C (collation): figures, yes/no checks and a required sheet photo. */
export function SheetForm({ sheet, races, previous, onSubmit, busy }: SheetProps & { sheet: SheetKind }) {
  const [raceId, setRaceId] = useState<number | null>(races.length === 1 ? (races[0]?.id ?? null) : null);
  const [figures, setFigures] = useState<FiguresValue>(emptyFigures);
  const [announced, setAnnounced] = useState<boolean | null>(null);
  const [posted, setPosted] = useState<boolean | null>(null);
  const [signed, setSigned] = useState<boolean | null>(null);
  const [irev, setIrev] = useState<boolean | null>(null);
  const [photos, setPhotos] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);

  const isResult = sheet.type === "result";
  const race = races.find((r) => r.id === raceId) ?? null;
  const supersedes = raceId === null ? undefined : previous[raceId];
  const photoLabel = isResult
    ? t("sheet.photoResult")
    : sheet.level === "ward"
      ? t("sheet.photoWard")
      : t("sheet.photoLga");

  function pickRace(id: number) {
    setRaceId(id);
    setFigures(emptyFigures());
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!race || photos.length === 0) return;
    const answers = isResult ? [announced, posted, signed, irev] : [announced, signed];
    if (answers.some((a) => a === null)) {
      setError(t("form.answerAll"));
      return;
    }
    setError(null);
    const parties = race.candidates.map((c) => c.party);
    const payload: Record<string, unknown> = {
      ...figuresToNumbers(figures, parties),
      announced,
      ...(isResult ? { posted_ec60e: posted } : {}),
      agent_signed: signed,
      ...(isResult ? { irev_upload_witnessed: irev } : {}),
    };
    void onSubmit(payload, {
      raceId: race.id,
      supersedesUuid: supersedes,
      afterQueued: (reportUuid) =>
        queueMedia(reportUuid, photos.map((file) => ({ kind: "photo" as const, file }))),
    });
  }

  if (races.length === 0) {
    return <p className="rounded bg-[#F4F4F4] p-3 text-[15px]">{t("sheet.noRaces")}</p>;
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      {races.length > 1 ? (
        <Choice<string>
          name="race"
          label={t("sheet.race")}
          value={raceId === null ? null : String(raceId)}
          onChange={(v) => pickRace(Number(v))}
          options={races.map((r) => ({
            value: String(r.id),
            label: `${previous[r.id] ? "✓ " : ""}${r.name}`,
          }))}
        />
      ) : null}

      {race ? (
        <>
          {supersedes ? (
            <div className="rounded border border-[#8A5A00] bg-[#FFF8E6] p-3">
              <p className="text-[16px] font-bold text-[#8A5A00]">{t("sheet.correction")}</p>
              <p className="text-[14px] text-[#333333]">{t("sheet.correctionHint")}</p>
            </div>
          ) : null}
          <FiguresForm
            key={race.id}
            parties={race.candidates.map((c) => c.party)}
            value={figures}
            onChange={setFigures}
          />
          <YesNo
            name="announced"
            label={isResult ? t("sheet.announcedUnit") : t("sheet.announcedCentre")}
            value={announced}
            onChange={setAnnounced}
          />
          {isResult ? (
            <YesNo name="posted" label={t("sheet.posted")} value={posted} onChange={setPosted} />
          ) : null}
          <YesNo name="signed" label={t("sheet.signed")} value={signed} onChange={setSigned} />
          {isResult ? <YesNo name="irev" label={t("sheet.irev")} value={irev} onChange={setIrev} /> : null}
          <MediaCapture kind="photo" label={photoLabel} required onChange={setPhotos} />
          {photos.length === 0 ? (
            <p className="text-[14px] text-[#666666]">{t("sheet.photoNeeded")}</p>
          ) : null}
          <FormError message={error} />
          <PrimaryButton type="submit" disabled={busy || photos.length === 0}>
            {supersedes ? t("sheet.sendCorrection") : t("common.send")}
          </PrimaryButton>
        </>
      ) : null}
    </form>
  );
}

export function ResultForm(props: SheetProps) {
  return <SheetForm sheet={{ type: "result" }} {...props} />;
}
