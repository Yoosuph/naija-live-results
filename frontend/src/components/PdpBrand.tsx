// PDP party colours and a simple umbrella mark (the party symbol), drawn in SVG so it
// stays sharp at any size. Swap in the official logo file here if the party supplies one.

export const PDP_GREEN = "#007A33"; // 5.5:1 against white text (WCAG AA)
export const PDP_RED = "#E0221E";
export const PDP_WHITE = "#FFFFFF";

/** Canopy wedges of the umbrella, left to right: green, white, red (viewBox 0 0 64 64). */
export const PDP_CANOPY = [
  { fill: PDP_GREEN, d: "M32 34 L6 34 A26 26 0 0 1 19 11.48 Z" },
  { fill: PDP_WHITE, d: "M32 34 L19 11.48 A26 26 0 0 1 45 11.48 Z" },
  { fill: PDP_RED, d: "M32 34 L45 11.48 A26 26 0 0 1 58 34 Z" },
] as const;
export const PDP_CANOPY_OUTLINE = "M6 34 A26 26 0 0 1 58 34 Z";
export const PDP_HANDLE = "M32 34 V53 a4.5 4.5 0 0 1 -9 0";

export function PdpMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg
      role="img"
      aria-label="PDP"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={className}
    >
      {PDP_CANOPY.map((wedge) => (
        <path key={wedge.fill} d={wedge.d} fill={wedge.fill} />
      ))}
      <path d={PDP_CANOPY_OUTLINE} fill="none" stroke={PDP_GREEN} strokeWidth={2} />
      <path d={PDP_HANDLE} fill="none" stroke="#333333" strokeWidth={3.5} strokeLinecap="round" />
    </svg>
  );
}

/** Thin green-white-red band used under headers. */
export function PdpTricolour({ height = 4 }: { height?: number }) {
  return (
    <div aria-hidden="true" className="flex w-full" style={{ height }}>
      <span className="flex-1" style={{ backgroundColor: PDP_GREEN }} />
      <span
        className="flex-1"
        style={{ backgroundColor: PDP_WHITE, boxShadow: "inset 0 1px 0 #DDDDDD, inset 0 -1px 0 #DDDDDD" }}
      />
      <span className="flex-1" style={{ backgroundColor: PDP_RED }} />
    </div>
  );
}
