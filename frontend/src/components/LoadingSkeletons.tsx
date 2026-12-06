export function DashboardSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading election results"
      className="max-w-[1100px] mx-auto px-4 sm:px-6 space-y-8 py-2"
    >
      {/* Top selector & live status bar */}
      <div className="border-b border-[#EEEEEE] pb-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="h-6 w-36 bg-[#EEEEEE]" />
          <div className="h-5 w-20 bg-[#EEEEEE]" />
          <div className="h-5 w-20 bg-[#EEEEEE]" />
        </div>
        <div className="h-5 w-48 bg-[#EEEEEE]" />
      </div>

      {/* H1 */}
      <div className="h-10 sm:h-12 w-3/4 max-w-[540px] mx-auto bg-[#EEEEEE]" />

      {/* 2-column summary + right list */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.6fr_1fr] gap-8">
        <div className="space-y-3">
          <div className="h-5 w-28 mx-auto bg-[#EEEEEE]" />
          <div className="flex justify-center gap-8">
            <div className="h-12 w-20 bg-[#EEEEEE]" />
            <div className="h-12 w-20 bg-[#EEEEEE]" />
            <div className="h-12 w-20 bg-[#EEEEEE]" />
          </div>
          <div className="h-3.5 w-full bg-[#EEEEEE]" />
          <div className="h-4 w-3/4 mx-auto bg-[#EEEEEE]" />
        </div>
        <div className="space-y-3 border-t border-b border-[#EEEEEE] py-3">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="space-y-1.5">
              <div className="h-4 w-3/4 bg-[#EEEEEE]" />
              <div className="h-3 w-1/2 bg-[#EEEEEE]" />
            </div>
          ))}
        </div>
      </div>

      {/* Map placeholder */}
      <div className="space-y-3">
        <div className="h-6 w-44 bg-[#EEEEEE]" />
        <div className="flex flex-col md:flex-row gap-5">
          <div className="flex-1 h-[50vh] sm:h-[480px] bg-[#EEEEEE]" />
          <div className="md:w-44 h-28 md:h-52 bg-[#EEEEEE]" />
        </div>
      </div>

      {/* Candidate table placeholder */}
      <div className="space-y-2">
        <div className="h-6 w-36 bg-[#EEEEEE]" />
        {Array.from({ length: 4 }).map((_, idx) => (
          <div key={idx} className="h-10 w-full bg-[#EEEEEE]" />
        ))}
      </div>
    </div>
  );
}

export function StateSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading state results"
      className="max-w-[900px] mx-auto px-4 sm:px-6 space-y-8 py-2"
    >
      <div className="border-b border-[#EEEEEE] pb-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="h-4 w-44 bg-[#EEEEEE]" />
        <div className="h-5 w-48 bg-[#EEEEEE]" />
      </div>

      <div className="space-y-3 text-center">
        <div className="h-14 w-14 mx-auto bg-[#EEEEEE]" />
        <div className="h-10 w-72 sm:w-96 mx-auto bg-[#EEEEEE]" />
        <div className="h-4 w-64 mx-auto bg-[#EEEEEE]" />
        <div className="h-12 max-w-[660px] mx-auto bg-[#EEEEEE]" />
      </div>

      <div className="space-y-2">
        <div className="h-6 w-32 bg-[#EEEEEE]" />
        {Array.from({ length: 4 }).map((_, idx) => (
          <div key={idx} className="h-10 w-full bg-[#EEEEEE]" />
        ))}
      </div>

      <div className="space-y-3">
        <div className="h-6 w-52 bg-[#EEEEEE]" />
        <div className="flex flex-col md:flex-row gap-5">
          <div className="flex-1 h-[60vh] sm:h-[460px] bg-[#EEEEEE]" />
          <div className="md:w-44 h-24 md:h-48 bg-[#EEEEEE]" />
        </div>
      </div>
    </div>
  );
}

export function LgaSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading LGA and ward results"
      className="max-w-[900px] mx-auto px-4 sm:px-6 space-y-8 py-2"
    >
      <div className="border-b border-[#EEEEEE] pb-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="h-4 w-56 bg-[#EEEEEE]" />
        <div className="h-5 w-48 bg-[#EEEEEE]" />
      </div>

      <div className="space-y-3 text-center">
        <div className="h-10 w-72 sm:w-96 mx-auto bg-[#EEEEEE]" />
        <div className="h-4 w-80 max-w-full mx-auto bg-[#EEEEEE]" />
      </div>

      <div className="space-y-2">
        <div className="h-6 w-28 bg-[#EEEEEE]" />
        {Array.from({ length: 4 }).map((_, idx) => (
          <div key={idx} className="h-10 w-full bg-[#EEEEEE]" />
        ))}
      </div>

      <div className="space-y-2">
        <div className="h-6 w-52 bg-[#EEEEEE]" />
        {Array.from({ length: 6 }).map((_, idx) => (
          <div key={idx} className="h-9 w-full bg-[#EEEEEE]" />
        ))}
      </div>
    </div>
  );
}

export function SimplePageSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading page"
      className="max-w-[740px] mx-auto px-4 sm:px-6 space-y-6 py-4"
    >
      <div className="h-4 w-36 bg-[#EEEEEE]" />
      <div className="h-10 w-72 mx-auto bg-[#EEEEEE]" />
      <div className="h-4 w-full bg-[#EEEEEE]" />
      <div className="h-4 w-5/6 bg-[#EEEEEE]" />
      <div className="h-32 w-full bg-[#EEEEEE]" />
      <div className="h-32 w-full bg-[#EEEEEE]" />
    </div>
  );
}
