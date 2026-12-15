import { brand } from "@/lib/brand";

/** Jigawa-only footer: what the figures are, map data licences, and credits. */
export function SiteFooter() {
  return (
    <footer className="mt-12 bg-[#222222] text-[#CCCCCC] py-8 px-4 sm:px-6">
      <div className="max-w-[1100px] mx-auto space-y-4 text-[12.6px] leading-[1.6]">
        <p className="max-w-4xl">
          <strong className="text-white font-semibold">PDP agent reports — unofficial.</strong> Figures on
          this platform come from PDP party agents at Jigawa polling units. Only INEC declares official
          results (Form EC8 series /{" "}
          <a
            href="https://www.inecelectionresults.ng"
            target="_blank"
            rel="noopener noreferrer"
            className="text-white underline"
          >
            INEC IReV
          </a>
          ).
        </p>
        <p className="max-w-4xl text-[#999999]">
          Boundaries: geoBoundaries gbOpen NGA (from GRID3),{" "}
          <a
            href="https://creativecommons.org/licenses/by/4.0/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#CCCCCC] underline"
          >
            CC BY 4.0
          </a>
          ; wards: GRID3 NGA Operational Wards v4.0, CIESIN Columbia University,{" "}
          <a
            href="https://creativecommons.org/licenses/by-sa/4.0/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#CCCCCC] underline"
          >
            CC BY-SA 4.0
          </a>
          . Polling units: INEC register; locations approximate.
        </p>
        <hr className="border-white/20" />
        <div className="flex flex-wrap items-center justify-between gap-4 text-[12px]">
          <span className="text-[#999999]">
            {brand.productName} · © {brand.copyrightOwner} · Times in West Africa Time (WAT)
          </span>
          <a
            href={brand.credits.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 text-white hover:underline font-medium"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={brand.resolvedAssets.creditsLogo}
              alt={`${brand.copyrightOwner} logo`}
              width={16}
              height={16}
              className="w-4 h-4 object-contain grayscale"
            />
            <span>{brand.credits.text}</span>
          </a>
        </div>
      </div>
    </footer>
  );
}
