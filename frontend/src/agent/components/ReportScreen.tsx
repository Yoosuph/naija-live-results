"use client";

import type { Ballot, ReportType } from "../types";
import { useLatestSheets } from "../useLatestSheets";
import { AccreditationForm } from "./AccreditationForm";
import { CheckinForm } from "./CheckinForm";
import { CloseForm } from "./CloseForm";
import { CollationForm } from "./CollationForm";
import { IncidentForm } from "./IncidentForm";
import { OpeningForm } from "./OpeningForm";
import { ReportForm } from "./ReportForm";
import { ResultForm } from "./ResultForm";

function partiesOf(ballot: Ballot): string[] {
  const parties: string[] = [];
  for (const race of ballot.races) {
    for (const c of race.candidates) if (!parties.includes(c.party)) parties.push(c.party);
  }
  return parties;
}

/**
 * The form for one report type, for the agent's own unit or (with `proxy`) for a team
 * member's unit. `ballot` is that unit's ballot; its level is the reporting role.
 */
export function ReportScreen({ ballot, type, proxy, subtitle, onDone, flushNow }: {
  ballot: Ballot;
  type: ReportType;
  proxy?: number;
  subtitle?: string;
  onDone: (message: string) => void;
  flushNow: () => Promise<void>;
}) {
  const sheetType = type === "collation" ? "collation" : "result";
  const previous = useLatestSheets(sheetType, ballot.unit.code, proxy);
  const level = ballot.unit.level;

  return (
    <ReportForm
      key={`${type}-${proxy ?? "own"}`}
      type={type}
      day={ballot.election_day}
      proxy={proxy}
      subtitle={subtitle}
      onDone={onDone}
      flushNow={flushNow}
    >
      {(submit, busy) => {
        switch (type) {
          case "checkin":
            return (
              <CheckinForm
                unitName={ballot.unit.name}
                supervisor={level !== "pu"}
                onSubmit={submit}
                busy={busy}
              />
            );
          case "opening":
            return <OpeningForm parties={partiesOf(ballot)} onSubmit={submit} busy={busy} />;
          case "accreditation":
            return <AccreditationForm onSubmit={submit} busy={busy} />;
          case "close":
            return <CloseForm onSubmit={submit} busy={busy} />;
          case "incident":
            return <IncidentForm onSubmit={submit} busy={busy} />;
          case "result":
            return (
              <ResultForm races={ballot.races} previous={previous} onSubmit={submit} busy={busy} />
            );
          case "collation":
            return (
              <CollationForm
                level={level === "lga" ? "lga" : "ward"}
                races={ballot.races}
                previous={previous}
                onSubmit={submit}
                busy={busy}
              />
            );
        }
      }}
    </ReportForm>
  );
}
