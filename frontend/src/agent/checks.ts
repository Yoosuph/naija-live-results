// Same arithmetic flags, in the same order, as backend app/situation/checks.py.
// The app shows them before sending so the agent can re-check the sheet; they never block.

export interface FigureInput {
  registered: number;
  accredited: number;
  rejected: number;
  total_valid: number;
  total_used: number;
  votes: Record<string, number>;
}

export function resultFlags(f: FigureInput, turnoutThreshold = 0.9): string[] {
  const flags: string[] = [];
  const partySum = Object.values(f.votes).reduce((a, b) => a + b, 0);
  if (f.total_used > f.accredited) flags.push("over_voting");
  if (f.registered > 0 && f.accredited > f.registered) flags.push("accredited_exceeds_registered");
  if (partySum !== f.total_valid) flags.push("party_sum_mismatch");
  if (f.total_valid + f.rejected !== f.total_used) flags.push("total_mismatch");
  if (f.registered > 0 && f.accredited / f.registered > turnoutThreshold) flags.push("high_turnout");
  return flags;
}
