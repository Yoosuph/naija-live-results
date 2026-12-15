"use client";

import { PartyLogo } from "@/components/PartyLogo";
import { type FigureInput, resultFlags } from "../checks";
import { type MessageKey, t } from "../i18n";
import { NumberField, inputClass } from "./fields";

export interface FiguresValue {
  registered: string;
  accredited: string;
  rejected: string;
  total_valid: string;
  total_used: string;
  votes: Record<string, string>;
}

export function emptyFigures(): FiguresValue {
  return { registered: "", accredited: "", rejected: "", total_valid: "", total_used: "", votes: {} };
}

/** PDP first if on the ballot, then ballot order. */
export function orderParties(parties: string[]): string[] {
  return parties.includes("PDP") ? ["PDP", ...parties.filter((p) => p !== "PDP")] : [...parties];
}

/** Empty boxes count as 0: the sheet is sent as entered and flagged, never blocked. */
export function figuresToNumbers(value: FiguresValue, parties: string[]): FigureInput {
  const n = (s: string | undefined) => (s ? Number(s) : 0);
  return {
    registered: n(value.registered),
    accredited: n(value.accredited),
    rejected: n(value.rejected),
    total_valid: n(value.total_valid),
    total_used: n(value.total_used),
    votes: Object.fromEntries(orderParties(parties).map((p) => [p, n(value.votes[p])])),
  };
}

type Key = Exclude<keyof FiguresValue, "votes">;
const FIELDS: { key: Key; label: MessageKey }[] = [
  { key: "registered", label: "figures.registered" },
  { key: "accredited", label: "figures.accredited" },
  { key: "rejected", label: "figures.rejected" },
  { key: "total_valid", label: "figures.totalValid" },
  { key: "total_used", label: "figures.totalUsed" },
];

export function FiguresForm({ parties, value, onChange }: {
  parties: string[];
  value: FiguresValue;
  onChange: (value: FiguresValue) => void;
}) {
  const ordered = orderParties(parties);
  const flags = resultFlags(figuresToNumbers(value, parties));

  return (
    <div className="flex flex-col gap-4">
      {FIELDS.map(({ key, label }) => (
        <NumberField
          key={key}
          id={`fig-${key}`}
          label={t(label)}
          value={value[key]}
          onChange={(v) => onChange({ ...value, [key]: v })}
        />
      ))}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-[16px] font-bold text-[#000000]">{t("figures.partyHeading")}</legend>
        {ordered.map((party) => (
          <div key={party} className="grid grid-cols-[112px_1fr] items-center gap-3">
            <label
              htmlFor={`votes-${party}`}
              data-testid="party-row"
              className="flex items-center gap-2 text-[16px] font-semibold text-[#333333]"
            >
              <PartyLogo code={party} size={28} />
              {party}
            </label>
            <input
              id={`votes-${party}`}
              aria-label={t("figures.votes", { party })}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="off"
              className={inputClass}
              value={value.votes[party] ?? ""}
              onChange={(e) =>
                onChange({
                  ...value,
                  votes: { ...value.votes, [party]: e.target.value.replace(/\D/g, "").slice(0, 8) },
                })
              }
            />
          </div>
        ))}
      </fieldset>
      {flags.length > 0 ? (
        <ul aria-live="polite" className="flex flex-col gap-1 rounded border border-[#8A5A00] bg-[#FFF8E6] p-3">
          {flags.map((flag) => (
            <li key={flag} className="text-[14px] font-semibold text-[#8A5A00]">
              {t("figures.check", { problem: t(`flag.${flag}` as MessageKey) })}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
