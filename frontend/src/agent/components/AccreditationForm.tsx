"use client";

import { type FormEvent, useState } from "react";
import { t } from "../i18n";
import type { SubmitReport } from "./ReportForm";
import { Choice, FormError, NumberField, PrimaryButton } from "./fields";

type Queue = "none" | "short" | "long";

export function AccreditationForm({ onSubmit, busy }: { onSubmit: SubmitReport; busy: boolean }) {
  const [count, setCount] = useState("");
  const [queue, setQueue] = useState<Queue | null>(null);
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (count === "") {
      setError(t("form.fillRequired"));
      return;
    }
    setError(null);
    void onSubmit({ accredited_so_far: Number(count), queue });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      <NumberField id="accredited" label={t("accreditation.count")} value={count} onChange={setCount} />
      <Choice<Queue>
        name="queue"
        label={`${t("accreditation.queue")} ${t("common.optional")}`}
        value={queue}
        onChange={setQueue}
        options={[
          { value: "none", label: t("queue.none") },
          { value: "short", label: t("queue.short") },
          { value: "long", label: t("queue.long") },
        ]}
      />
      <FormError message={error} />
      <PrimaryButton type="submit" disabled={busy}>
        {t("common.send")}
      </PrimaryButton>
    </form>
  );
}
