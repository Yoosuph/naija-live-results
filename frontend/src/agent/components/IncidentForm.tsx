"use client";

import { type FormEvent, useState } from "react";
import { type MessageKey, t } from "../i18n";
import type { EvidenceKind } from "../types";
import { MediaCapture, queueMedia } from "./MediaCapture";
import type { SubmitReport } from "./ReportForm";
import { Choice, Field, FormError, PrimaryButton, YesNo, inputClass } from "./fields";

// Same 16 codes, in the same order, as backend report_schemas.INCIDENT_CATEGORIES.
export const INCIDENT_CATEGORIES = [
  "violence",
  "ballot_snatching",
  "vote_buying",
  "intimidation",
  "bvas_failure",
  "materials_late",
  "officials_absent",
  "agent_denied",
  "underage_voting",
  "multiple_voting",
  "names_missing",
  "pu_relocated",
  "result_not_announced",
  "result_sheet_altered",
  "security_misconduct",
  "other",
] as const;
type Category = (typeof INCIDENT_CATEGORIES)[number];
type Severity = "critical" | "high" | "medium" | "low";
const CRITICAL_BY_DEFAULT: readonly Category[] = ["violence", "ballot_snatching"];

export function IncidentForm({ onSubmit, busy }: { onSubmit: SubmitReport; busy: boolean }) {
  const [category, setCategory] = useState<Category | "">("");
  const [severity, setSeverity] = useState<Severity>("high");
  const [description, setDescription] = useState("");
  const [ongoing, setOngoing] = useState<boolean | null>(null);
  const [media, setMedia] = useState<Record<EvidenceKind, File[]>>({ photo: [], video: [], audio: [] });
  const [error, setError] = useState<string | null>(null);

  function chooseCategory(value: Category | "") {
    setCategory(value);
    if (value) setSeverity(CRITICAL_BY_DEFAULT.includes(value) ? "critical" : "high");
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!category || !description.trim() || ongoing === null) {
      setError(t("form.fillRequired"));
      return;
    }
    setError(null);
    const items = (["photo", "video", "audio"] as const).flatMap((kind) =>
      media[kind].map((file) => ({ kind, file }))
    );
    void onSubmit(
      { category, severity, description: description.trim(), ongoing },
      { afterQueued: (reportUuid) => queueMedia(reportUuid, items) }
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      <Field id="incident-category" label={t("incident.category")}>
        <select
          id="incident-category"
          className={inputClass}
          value={category}
          onChange={(e) => chooseCategory(e.target.value as Category | "")}
        >
          <option value="">{t("incident.choose")}</option>
          {INCIDENT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {t(`category.${c}` as MessageKey)}
            </option>
          ))}
        </select>
      </Field>
      <Choice<Severity>
        name="severity"
        label={t("incident.severity")}
        value={severity}
        onChange={setSeverity}
        options={(["critical", "high", "medium", "low"] as const).map((s) => ({
          value: s,
          label: t(`severity.${s}`),
        }))}
      />
      <Field id="incident-description" label={t("incident.description")}>
        <textarea
          id="incident-description"
          className={`${inputClass} min-h-[110px] py-2`}
          maxLength={1000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </Field>
      <YesNo name="ongoing" label={t("incident.ongoing")} value={ongoing} onChange={setOngoing} />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-[14px] font-semibold text-[#333333]">
          {t("incident.media")} {t("common.optional")}
        </legend>
        {(["photo", "video", "audio"] as const).map((kind) => (
          <MediaCapture
            key={kind}
            kind={kind}
            onChange={(files) => setMedia((m) => ({ ...m, [kind]: files }))}
          />
        ))}
      </fieldset>
      <FormError message={error} />
      <PrimaryButton type="submit" disabled={busy}>
        {t("common.send")}
      </PrimaryButton>
    </form>
  );
}
