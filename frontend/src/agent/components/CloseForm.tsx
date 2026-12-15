"use client";

import { type FormEvent, useState } from "react";
import { t } from "../i18n";
import type { SubmitReport } from "./ReportForm";
import { FormError, NumberField, PrimaryButton, TimeField } from "./fields";

export function CloseForm({ onSubmit, busy }: { onSubmit: SubmitReport; busy: boolean }) {
  const [ended, setEnded] = useState("");
  const [queue, setQueue] = useState("");
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (ended === "" || queue === "") {
      setError(t("form.fillRequired"));
      return;
    }
    setError(null);
    void onSubmit({ voting_ended_at: ended, queue_at_close: Number(queue) });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      <TimeField id="voting-ended" label={t("close.ended")} value={ended} onChange={setEnded} required />
      <NumberField id="queue-at-close" label={t("close.queue")} value={queue} onChange={setQueue} />
      <FormError message={error} />
      <PrimaryButton type="submit" disabled={busy}>
        {t("common.send")}
      </PrimaryButton>
    </form>
  );
}
