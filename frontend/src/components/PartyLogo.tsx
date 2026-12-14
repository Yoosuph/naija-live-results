"use client";

import { useState } from "react";

/** Parties with a logo in /public/parties (from INEC's register of political parties). */
export const PARTY_LOGOS: ReadonlySet<string> = new Set([
  "AA",
  "ADC",
  "ADP",
  "APC",
  "APGA",
  "APM",
  "APP",
  "LP",
  "NDC",
  "NRM",
  "PDP",
  "PRP",
  "SDP",
]);

/**
 * A party's logo as a small picture. The party code is always written beside it, so the
 * picture is decorative; without a logo (or if it fails to load) the party colour shows.
 */
export function PartyLogo({
  code,
  colour,
  size = 20,
  className = "",
}: {
  code: string;
  colour?: string;
  size?: number;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (failed || !PARTY_LOGOS.has(code)) {
    return (
      <span
        data-party-swatch=""
        aria-hidden="true"
        className={`inline-block shrink-0 rounded-sm ${className}`}
        style={{
          width: size,
          height: size,
          backgroundColor: colour ?? "#999999",
        }}
      />
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- tiny static PNG, also used offline
    <img
      src={`/parties/${code.toLowerCase()}.png`}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      className={`inline-block shrink-0 object-contain ${className}`}
      onError={() => setFailed(true)}
    />
  );
}
