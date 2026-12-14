"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { canActAs, StaffSignInForm, useStaffSession } from "@/lib/staff-session";
import type { AdminUserInfo } from "@/lib/types";
import { LoadingBlock, Skeleton } from "./Skeleton";

export { ADMIN_SESSION_TOKEN_KEY, ADMIN_SESSION_USER_KEY } from "@/lib/staff-session";

interface AdminAuthShellProps {
  activeTab: "analytics" | "data-health" | "agents" | "election-days";
  title: string;
  subtitle: string;
  headerActions?: (ctx: {
    token: string;
    user: AdminUserInfo | null;
    canMutate: boolean;
  }) => ReactNode;
  children: (ctx: {
    token: string;
    user: AdminUserInfo | null;
    canMutate: boolean;
    onAuthExpired: () => void;
  }) => ReactNode;
}

export function AdminAuthShell({
  activeTab,
  title,
  subtitle,
  headerActions,
  children,
}: AdminAuthShellProps) {
  const session = useStaffSession();
  const { token, user, hydrated, logout: handleLogout } = session;
  const canMutate = canActAs(user?.role);

  return (
    <div className="max-w-[1100px] mx-auto px-4 sm:px-6 space-y-6">
      <header className="border-b border-[#EEEEEE] pb-5 space-y-3">
        <div className="text-center space-y-2">
          <h1 className="text-[28px] sm:text-[40px] leading-[1.1] font-bold text-[#333333] tracking-[0.01em]">
            {title}
          </h1>
          <p className="text-[14px] text-[#666666] max-w-2xl mx-auto">{subtitle}</p>
        </div>

        {token && (
          <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-[#EEEEEE]">
            <nav aria-label="Admin sections" className="flex items-center gap-5 text-[13px]">
              <Link
                href="/admin"
                className={`py-1 ${
                  activeTab === "analytics"
                    ? "font-bold text-[#000000] border-b-2 border-[#333333]"
                    : "text-[#4774CC] hover:underline"
                }`}
              >
                Analytics
              </Link>
              <Link
                href="/admin/data-health"
                className={`py-1 ${
                  activeTab === "data-health"
                    ? "font-bold text-[#000000] border-b-2 border-[#333333]"
                    : "text-[#4774CC] hover:underline"
                }`}
              >
                Data health
              </Link>
              <Link
                href="/admin/agents"
                className={`py-1 ${
                  activeTab === "agents"
                    ? "font-bold text-[#000000] border-b-2 border-[#333333]"
                    : "text-[#4774CC] hover:underline"
                }`}
              >
                Agents
              </Link>
              <Link
                href="/admin/election-days"
                className={`py-1 ${
                  activeTab === "election-days"
                    ? "font-bold text-[#000000] border-b-2 border-[#333333]"
                    : "text-[#4774CC] hover:underline"
                }`}
              >
                Election days
              </Link>
            </nav>

            <div className="flex flex-wrap items-center gap-2.5 text-[12px]">
              {user && (
                <span className="text-[#666666]">
                  Signed in as <strong className="text-[#333333]">{user.username}</strong> (
                  {user.role})
                </span>
              )}
              {headerActions?.({ token, user, canMutate })}
              <button
                type="button"
                onClick={handleLogout}
                className="px-3 py-1 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[#333333] text-[12px] font-semibold cursor-pointer"
              >
                Sign out
              </button>
            </div>
          </div>
        )}
      </header>

      {!hydrated ? (
        <LoadingBlock label="Loading admin session" className="max-w-md mx-auto border border-[#EEEEEE] p-6 space-y-4">
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-1/3" />
        </LoadingBlock>
      ) : !token ? (
        <StaffSignInForm session={session} />
      ) : (
        children({ token, user, canMutate, onAuthExpired: handleLogout })
      )}
    </div>
  );
}
