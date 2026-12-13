"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { fetchAdminMe, loginAdmin } from "@/lib/api";
import { brand } from "@/lib/brand";
import type { AdminUserInfo } from "@/lib/types";
import { LoadingBlock, Skeleton } from "./Skeleton";

export const ADMIN_SESSION_TOKEN_KEY = `${brand.storageKeyPrefix}_admin_jwt`;
export const ADMIN_SESSION_USER_KEY = `${brand.storageKeyPrefix}_admin_user`;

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
  const [token, setToken] = useState<string>("");
  const [user, setUser] = useState<AdminUserInfo | null>(null);
  const [hydrated, setHydrated] = useState<boolean>(false);
  const [usernameInput, setUsernameInput] = useState<string>("");
  const [passwordInput, setPasswordInput] = useState<string>("");
  const [loginBusy, setLoginBusy] = useState<boolean>(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const canMutate = user?.role === "reviewer" || user?.role === "admin";

  const handleLogout = useCallback(() => {
    try {
      window.sessionStorage.removeItem(ADMIN_SESSION_TOKEN_KEY);
      window.sessionStorage.removeItem(ADMIN_SESSION_USER_KEY);
    } catch {
      // ignore storage errors
    }
    setToken("");
    setUser(null);
    setLoginError(null);
  }, []);

  useEffect(() => {
    let active = true;
    try {
      const savedToken = window.sessionStorage.getItem(ADMIN_SESSION_TOKEN_KEY) ?? "";
      const savedUserRaw = window.sessionStorage.getItem(ADMIN_SESSION_USER_KEY);
      if (savedToken) {
        setToken(savedToken);
        if (savedUserRaw) {
          setUser(JSON.parse(savedUserRaw) as AdminUserInfo);
        }
        void fetchAdminMe(savedToken)
          .then((me) => {
            if (!active) return;
            setUser(me);
            try {
              window.sessionStorage.setItem(ADMIN_SESSION_USER_KEY, JSON.stringify(me));
            } catch {
              // ignore
            }
          })
          .catch(() => {
            if (!active) return;
            handleLogout();
          });
      }
    } catch {
      // sessionStorage unavailable
    } finally {
      setHydrated(true);
    }
    return () => {
      active = false;
    };
  }, [handleLogout]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    const cleanedUser = usernameInput.trim();
    if (!cleanedUser || !passwordInput) return;

    setLoginBusy(true);
    setLoginError(null);
    try {
      const res = await loginAdmin(cleanedUser, passwordInput);
      try {
        window.sessionStorage.setItem(ADMIN_SESSION_TOKEN_KEY, res.access_token);
        window.sessionStorage.setItem(ADMIN_SESSION_USER_KEY, JSON.stringify(res.user));
      } catch {
        // ignore storage errors
      }
      setToken(res.access_token);
      setUser(res.user);
      setPasswordInput("");
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setLoginBusy(false);
    }
  }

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
        <section className="max-w-md mx-auto border border-[#CCCCCC] bg-white p-6 space-y-4">
          <h2 className="text-[18px] font-bold text-[#333333] dotted-line pb-1">
            Admin Sign In
          </h2>

          <p className="text-[13px] text-[#666666] leading-relaxed">
            Sign in with your account created via{" "}
            <code className="bg-[#F4F4F4] px-1">python -m app.admin create-user</code>. Your
            short-lived session token is kept only in browser{" "}
            <code className="bg-[#F4F4F4] px-1">sessionStorage</code> for this tab session.
          </p>

          {loginError && (
            <div
              role="alert"
              className="border border-[#B5443B] bg-white px-3 py-2 text-[12.5px] text-[#B5443B]"
            >
              {loginError}
            </div>
          )}

          <form onSubmit={(e) => void handleLogin(e)} className="space-y-3">
            <div>
              <label
                htmlFor="admin-username-input"
                className="block text-[12px] font-semibold text-[#333333] mb-1"
              >
                Username
              </label>
              <input
                id="admin-username-input"
                type="text"
                autoComplete="username"
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value)}
                placeholder="Enter username"
                required
                className="w-full rounded-[2px] border border-[#CCCCCC] px-3 py-2 text-[14px] text-[#333333] focus:outline-none focus:border-[#333333]"
              />
            </div>

            <div>
              <label
                htmlFor="admin-password-input"
                className="block text-[12px] font-semibold text-[#333333] mb-1"
              >
                Password
              </label>
              <input
                id="admin-password-input"
                type="password"
                autoComplete="current-password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Enter password"
                required
                className="w-full rounded-[2px] border border-[#CCCCCC] px-3 py-2 text-[14px] text-[#333333] focus:outline-none focus:border-[#333333]"
              />
            </div>

            <button
              type="submit"
              disabled={loginBusy}
              className="w-full py-2 px-4 rounded-[2px] border border-[#333333] bg-[#333333] hover:bg-[#000000] text-white text-[13px] font-bold disabled:opacity-50 cursor-pointer"
            >
              {loginBusy ? "Signing in…" : "Sign in"}
            </button>
          </form>
        </section>
      ) : (
        children({ token, user, canMutate, onAuthExpired: handleLogout })
      )}
    </div>
  );
}
