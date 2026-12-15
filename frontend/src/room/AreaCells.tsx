import { PartyLogo } from "@/components/PartyLogo";
import { leaderText, pct } from "./format";

/** The leading party in an area table: its logo, then its code. No logo for "—" or a tie. */
export function LeaderCell({
  leader,
  colours,
}: {
  leader: string | null | undefined;
  colours: Record<string, string>;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {leader && leader !== "tie" && (
        <PartyLogo code={leader} colour={colours[leader]} size={18} />
      )}
      {leaderText(leader ?? null)}
    </span>
  );
}

/** Our party's share as text with a small bar. No results: "—" and no bar, never an empty one. */
export function ShareCell({
  share,
  colour,
}: {
  share: number | null | undefined;
  colour: string;
}) {
  return (
    <>
      <span className="tabular-nums">{pct(share)}</span>
      {share != null && (
        <span
          aria-hidden="true"
          data-share-bar
          className="mt-1 block h-1.5 w-24 bg-[#EEEEEE]"
        >
          <span
            className="block h-full"
            style={{ width: `${share * 100}%`, backgroundColor: colour }}
          />
        </span>
      )}
    </>
  );
}
