"use client";

import { formatWat } from "../format";
import { t } from "../i18n";
import { routeHref } from "../route";
import { REPORT_TYPES_BY_ROLE, type TeamMember } from "../types";

export function TeamList({ members }: { members: TeamMember[] }) {
  if (members.length === 0) {
    return <p className="text-[15px] text-[#666666]">{t("team.empty")}</p>;
  }
  return (
    <ul className="flex flex-col gap-3">
      {members.map((m) => (
        <li
          key={m.id}
          aria-label={m.full_name}
          className={`flex flex-col gap-2 rounded border p-3 ${
            m.has_result ? "border-[#CCCCCC]" : "border-[#8A5A00]"
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col">
              <span className="text-[16px] font-bold text-[#000000]">{m.full_name}</span>
              <span className="text-[14px] text-[#333333]">
                {m.unit_name ?? m.assignment_code} · {m.assignment_code}
              </span>
              {m.is_reserve ? (
                <span className="text-[13px] font-semibold text-[#8A5A00]">{t("home.reserve")}</span>
              ) : null}
            </div>
            <a
              href={`tel:${m.phone}`}
              aria-label={t("team.call", { name: m.full_name })}
              className="flex min-h-[44px] min-w-[64px] items-center justify-center rounded border border-[#333333] px-3 text-[14px] font-semibold text-[#333333]"
            >
              📞 {m.phone.replace(/^\+234/, "0")}
            </a>
          </div>
          <span className="text-[14px] text-[#333333]">
            {m.last_report_type && m.last_report_at
              ? `${t(`type.${m.last_report_type}`)} · ${formatWat(m.last_report_at)}`
              : t("team.noReports")}
          </span>
          {m.has_result ? null : (
            <span className="text-[14px] font-bold text-[#B5443B]">{t("team.noResult")}</span>
          )}
          <details>
            <summary className="flex min-h-[44px] cursor-pointer items-center text-[15px] font-semibold text-[#4774CC]">
              {t("team.reportFor")}
            </summary>
            <ul className="mt-1 flex flex-col">
              {REPORT_TYPES_BY_ROLE[m.role].map((type) => (
                <li key={type}>
                  <a
                    href={routeHref({ view: "report", type, proxy: m.id })}
                    className="flex min-h-[44px] items-center text-[15px] text-[#4774CC] underline"
                  >
                    {t(`type.${type}`)}
                  </a>
                </li>
              ))}
            </ul>
          </details>
        </li>
      ))}
    </ul>
  );
}
