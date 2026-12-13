"use client";

import { t } from "../i18n";
import { routeHref } from "../route";

export function OutboxBar({ pending, failed, onRetry, flushing = false, offline = false }: {
  pending: number;
  failed: number;
  onRetry: () => void;
  flushing?: boolean;
  offline?: boolean;
}) {
  return (
    <div
      role="status"
      className="border-b border-[#DDDDDD] bg-[#FAFAFA] px-4 py-2 text-[14px] text-[#333333]"
    >
      <div className="mx-auto flex max-w-[480px] flex-col gap-1">
        {pending > 0 ? (
          <div className="flex items-center justify-between gap-3">
            <span className="font-semibold text-[#8A5A00]">
              {t("outbox.waiting", { n: pending })}
            </span>
            <button
              type="button"
              onClick={onRetry}
              disabled={flushing}
              className="min-h-[44px] rounded border border-[#333333] px-3 text-[14px] font-semibold disabled:opacity-50"
            >
              {flushing ? t("outbox.sending") : t("outbox.sendNow")}
            </button>
          </div>
        ) : failed === 0 ? (
          <span className="text-[#666666]">{t("outbox.allSent")}</span>
        ) : null}
        {failed > 0 ? (
          <a
            href={routeHref({ view: "reports" })}
            className="flex min-h-[44px] items-center font-semibold text-[#B5443B] underline"
          >
            {t("outbox.failed", { n: failed })}
          </a>
        ) : null}
        {offline && pending > 0 ? (
          <span className="text-[13px] text-[#666666]">{t("outbox.offline")}</span>
        ) : null}
      </div>
    </div>
  );
}
