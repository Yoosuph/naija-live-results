import type { ReactNode } from "react";

/** A grey placeholder block with a soft shimmer (static when the user prefers less motion). */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`skeleton ${className}`.trim()} />;
}

/** Groups placeholders under one "busy" status so screen readers hear a single message. */
export function LoadingBlock({ label, className = "", children }: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={className}>
      {children}
    </div>
  );
}
