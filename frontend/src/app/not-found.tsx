import Link from "next/link";

export default function NotFoundPage() {
  return (
    <div className="max-w-[740px] mx-auto px-4 sm:px-6 py-10 space-y-6">
      <header className="space-y-2">
        <h1 className="text-[28px] sm:text-[38px] leading-[1.15] font-bold text-[#333333]">Page not found</h1>
        <p className="text-[14px] text-[#666666] leading-[1.5]">
          This page does not exist. The situation room covers Jigawa State only.
        </p>
      </header>
      <div className="flex flex-wrap gap-3">
        <Link
          href="/"
          className="press inline-flex min-h-[44px] items-center rounded bg-[#007A33] px-4 text-[15px] font-semibold text-white hover:bg-[#006B2D]"
        >
          Go home
        </Link>
        <Link
          href="/agent"
          className="press inline-flex min-h-[44px] items-center rounded border border-[#333333] px-4 text-[15px] font-semibold text-[#333333] hover:bg-[#F4F4F4]"
        >
          Agent app
        </Link>
      </div>
    </div>
  );
}
