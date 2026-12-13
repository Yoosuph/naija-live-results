import Link from "next/link";

export default function WardNotFoundPage() {
  return (
    <div className="max-w-[740px] mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="border-b border-[#EEEEEE] pb-2.5 text-[12px]">
        <Link href="/" className="text-[#4774CC] hover:underline">
          ← Back to National Results
        </Link>
      </div>

      <header className="space-y-2">
        <h1 className="text-[28px] sm:text-[36px] leading-[1.15] font-bold text-[#333333]">
          Ward (Registration Area) not found
        </h1>
        <p className="text-[14px] text-[#666666] leading-[1.5]">
          The requested ward slug does not exist in this Local Government Area. Return to the
          national dashboard or use the search box above to pick a valid state and LGA.
        </p>
      </header>

      <div>
        <Link
          href="/"
          className="inline-block px-3.5 py-1.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[12.5px] font-semibold text-[#333333]"
        >
          Return to National Dashboard ›
        </Link>
      </div>
    </div>
  );
}
