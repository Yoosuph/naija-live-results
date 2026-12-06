"use client";

import Link from "next/link";
import { brand } from "@/lib/brand";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en-GB">
      <body className="bg-white text-[#333333] font-sans text-[14px] leading-[1.4] p-6">
        <main className="max-w-[660px] mx-auto py-12">
          <div className="border-t-[4px] border-[#333333] pt-6 space-y-4">
            <p className="text-[12px] font-bold uppercase tracking-[0.05em] text-[#666666]">
              {brand.productName}
            </p>
            <h1 className="text-[28px] font-bold text-[#333333]">
              Unable to display election results
            </h1>
            <p className="text-[14px] text-[#666666]">
              {error.message || "A critical application error occurred."}
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={reset}
                className="px-4 py-2 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[13px] font-semibold text-[#333333] cursor-pointer"
              >
                Reload view
              </button>
              <Link
                href="/"
                className="px-4 py-2 border border-[#CCCCCC] bg-white hover:bg-[#F4F4F4] text-[13px] text-[#4774CC]"
              >
                Return to home
              </Link>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
