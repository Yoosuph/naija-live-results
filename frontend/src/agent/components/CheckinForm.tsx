"use client";

import { t } from "../i18n";
import type { SubmitReport } from "./ReportForm";
import { PrimaryButton } from "./fields";

export function CheckinForm({ unitName, supervisor = false, onSubmit, busy }: {
  unitName: string;
  supervisor?: boolean;
  onSubmit: SubmitReport;
  busy: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[16px] text-[#333333]">{t("checkin.explain", { unit: unitName })}</p>
      <PrimaryButton disabled={busy} onClick={() => void onSubmit({})}>
        {supervisor ? t("checkin.submitSupervisor") : t("checkin.submit")}
      </PrimaryButton>
    </div>
  );
}
