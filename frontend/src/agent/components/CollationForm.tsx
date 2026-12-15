"use client";

import type { RaceBallot } from "../types";
import type { SubmitReport } from "./ReportForm";
import { SheetForm } from "./ResultForm";

/** EC8B (ward collation) or EC8C (LGA collation). */
export function CollationForm({ level, ...props }: {
  level: "ward" | "lga";
  races: RaceBallot[];
  previous: Record<number, string>;
  onSubmit: SubmitReport;
  busy: boolean;
}) {
  return <SheetForm sheet={{ type: "collation", level }} {...props} />;
}
