"use client";

import { type FormEvent, useState } from "react";
import { t } from "../i18n";
import type { SubmitReport } from "./ReportForm";
import { Field, FormError, PrimaryButton, TimeField, YesNo, inputClass } from "./fields";

const OWN_PARTY = "PDP";

export function OpeningForm({ parties, onSubmit, busy }: {
  parties: string[];
  onSubmit: SubmitReport;
  busy: boolean;
}) {
  const [officials, setOfficials] = useState("");
  const [materials, setMaterials] = useState("");
  const [accreditation, setAccreditation] = useState("");
  const [bvasPresent, setBvasPresent] = useState<boolean | null>(null);
  const [bvasWorking, setBvasWorking] = useState<boolean | null>(null);
  const [security, setSecurity] = useState<boolean | null>(null);
  const [ec8a, setEc8a] = useState<boolean | null>(null);
  const [others, setOthers] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const otherParties = parties.filter((p) => p !== OWN_PARTY);

  function toggle(party: string) {
    setOthers((current) =>
      current.includes(party) ? current.filter((p) => p !== party) : [...current, party]
    );
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (bvasPresent === null || bvasWorking === null || security === null || ec8a === null) {
      setError(t("form.answerAll"));
      return;
    }
    setError(null);
    void onSubmit({
      officials_arrived_at: officials || null,
      materials_arrived_at: materials || null,
      bvas_present: bvasPresent,
      bvas_working: bvasWorking,
      accreditation_started_at: accreditation || null,
      security_present: security,
      ec8a_forms_present: ec8a,
      other_agents_present: otherParties.filter((p) => others.includes(p)),
      notes: notes.trim() || null,
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      <TimeField id="officials" label={t("opening.officials")} value={officials} onChange={setOfficials} />
      <TimeField id="materials" label={t("opening.materials")} value={materials} onChange={setMaterials} />
      <TimeField
        id="accreditation-started"
        label={t("opening.accreditationStarted")}
        value={accreditation}
        onChange={setAccreditation}
      />
      <YesNo name="bvas-present" label={t("opening.bvasPresent")} value={bvasPresent} onChange={setBvasPresent} />
      <YesNo name="bvas-working" label={t("opening.bvasWorking")} value={bvasWorking} onChange={setBvasWorking} />
      <YesNo name="security" label={t("opening.security")} value={security} onChange={setSecurity} />
      <YesNo name="ec8a" label={t("opening.ec8a")} value={ec8a} onChange={setEc8a} />
      {otherParties.length > 0 ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="text-[14px] font-semibold text-[#333333]">
            {t("opening.otherAgents")}
          </legend>
          <div className="grid grid-cols-3 gap-2">
            {otherParties.map((party) => (
              <label
                key={party}
                className="flex min-h-[44px] items-center gap-2 rounded border border-[#CCCCCC] px-3 text-[15px]"
              >
                <input
                  type="checkbox"
                  checked={others.includes(party)}
                  onChange={() => toggle(party)}
                  className="h-5 w-5"
                />
                {party}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      <Field id="opening-notes" label={`${t("opening.notes")} ${t("common.optional")}`}>
        <textarea
          id="opening-notes"
          className={`${inputClass} min-h-[88px] py-2`}
          maxLength={500}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </Field>
      <FormError message={error} />
      <PrimaryButton type="submit" disabled={busy}>
        {t("common.send")}
      </PrimaryButton>
    </form>
  );
}
