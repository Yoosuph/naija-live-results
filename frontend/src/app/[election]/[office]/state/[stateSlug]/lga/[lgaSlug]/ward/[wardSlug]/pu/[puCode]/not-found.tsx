import Link from "next/link";

export default function PollingUnitNotFound() {
  return (
    <div className="max-w-[600px] mx-auto px-4 sm:px-6 py-12 text-center space-y-4">
      <h1 className="text-[28px] font-bold text-[#333333]">Polling unit not found</h1>
      <p className="text-[14px] text-[#666666]">
        The requested polling unit code does not match an administrative unit in this ward.
      </p>
      <Link
        href="/"
        className="inline-block px-4 py-1.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[13px] font-semibold text-[#333333]"
      >
        ← Back to National Results
      </Link>
    </div>
  );
}
