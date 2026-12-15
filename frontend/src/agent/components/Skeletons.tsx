"use client";

import { LoadingBlock, Skeleton } from "@/components/Skeleton";
import { t } from "../i18n";

/** Placeholder for the home screen while the app starts. */
export function HomeSkeleton() {
  return (
    <LoadingBlock label={t("common.loading")} className="flex flex-col gap-4">
      <Skeleton className="h-7 w-2/3" />
      <div className="flex flex-col gap-2 rounded border border-[#EEEEEE] p-3">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-5 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
      </div>
      <Skeleton className="h-[64px] w-full" />
      <div className="flex flex-col gap-2">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-[52px] w-full" />
        ))}
      </div>
    </LoadingBlock>
  );
}

/** Placeholder rows for a list (my reports, team). */
export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <LoadingBlock label={t("common.loading")} className="flex flex-col gap-3">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex flex-col gap-2 rounded border border-[#EEEEEE] p-3">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-3 w-3/4" />
        </div>
      ))}
    </LoadingBlock>
  );
}

/** Placeholder for a report form while its ballot loads. */
export function FormSkeleton() {
  return (
    <LoadingBlock label={t("common.loading")} className="flex flex-col gap-4">
      <Skeleton className="h-4 w-16" />
      <Skeleton className="h-7 w-1/2" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex flex-col gap-2">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-[48px] w-full" />
        </div>
      ))}
      <Skeleton className="h-[48px] w-full" />
    </LoadingBlock>
  );
}
