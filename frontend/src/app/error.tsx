"use client";

import Link from "next/link";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="max-w-[700px] mx-auto px-4 sm:px-6 py-10">
      <div
        role="alert"
        className="border border-[#CCCCCC] bg-[#F4F4F4] p-6 text-[#333333] space-y-4"
      >
        <h1 className="text-[24px] font-bold text-[#333333]">
          Something went wrong loading this page
        </h1>
        <p className="text-[13.5px] text-[#666666] leading-[1.5]">
          {error.message || "An unexpected error occurred while rendering election results."}
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={reset}
            className="px-3.5 py-1.5 border border-[#333333] bg-white hover:bg-[#EEEEEE] text-[12.5px] font-semibold text-[#333333] cursor-pointer"
          >
            Try again
          </button>
          <Link
            href="/"
            className="px-3.5 py-1.5 border border-[#CCCCCC] bg-white hover:bg-[#EEEEEE] text-[12.5px] text-[#4774CC]"
          >
            ← Back to National Results
          </Link>
        </div>
      </div>
    </div>
  );
}
