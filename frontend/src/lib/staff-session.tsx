"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { fetchAdminMe, loginAdmin } from "@/lib/api";
import { brand } from "@/lib/brand";
import type { AdminUserInfo } from "@/lib/types";

/** Staff (principal, desk, admin) session, kept in sessionStorage for this browser tab. */
export const ADMIN_SESSION_TOKEN_KEY = `${brand.storageKeyPrefix}_admin_jwt`;
export const ADMIN_SESSION_USER_KEY = `${brand.storageKeyPrefix}_admin_user`;

const ROLE_LEVEL: Record<string, number> = { viewer: 1, principal: 1, reviewer: 2, desk: 2, admin: 3 };

/** Desk, reviewer and admin can act (review, incidents); principal and viewer only read. */
export function canActAs(role: string | undefined): boolean {
  return (ROLE_LEVEL[role ?? ""] ?? 0) >= 2;
}

export interface StaffSession {
  hydrated: boolean;
  token: string;
  user: AdminUserInfo | null;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
  loginBusy: boolean;
  loginError: string | null;
}

function store(token: string | null, user: AdminUserInfo | null): void {
  try {
    if (token === null) {
      window.sessionStorage.removeItem(ADMIN_SESSION_TOKEN_KEY);
      window.sessionStorage.removeItem(ADMIN_SESSION_USER_KEY);
      return;
    }
    window.sessionStorage.setItem(ADMIN_SESSION_TOKEN_KEY, token);
    if (user) window.sessionStorage.setItem(ADMIN_SESSION_USER_KEY, JSON.stringify(user));
  } catch {
    // sessionStorage unavailable (private mode); the session lives in memory only
  }
}

export function useStaffSession(): StaffSession {
  const [token, setToken] = useState("");
  const [user, setUser] = useState<AdminUserInfo | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const logout = useCallback(() => {
    store(null, null);
    setToken("");
    setUser(null);
    setLoginError(null);
  }, []);

  useEffect(() => {
    let active = true;
    try {
      const savedToken = window.sessionStorage.getItem(ADMIN_SESSION_TOKEN_KEY) ?? "";
      const savedUser = window.sessionStorage.getItem(ADMIN_SESSION_USER_KEY);
      if (savedToken) {
        setToken(savedToken);
        if (savedUser) setUser(JSON.parse(savedUser) as AdminUserInfo);
        void fetchAdminMe(savedToken)
          .then((me) => {
            if (!active) return;
            setUser(me);
            store(savedToken, me);
          })
          .catch(() => {
            if (active) logout();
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
  }, [logout]);

  const login = useCallback(async (username: string, password: string) => {
    setLoginBusy(true);
    setLoginError(null);
    try {
      const res = await loginAdmin(username, password);
      store(res.access_token, res.user);
      setToken(res.access_token);
      setUser(res.user);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setLoginBusy(false);
    }
  }, []);

  return { hydrated, token, user, login, logout, loginBusy, loginError };
}

/** The staff sign-in card (field ids are relied on by the e2e tests). */
export function StaffSignInForm({
  session,
  title = "Staff sign in",
  compact = false,
}: {
  session: StaffSession;
  title?: string;
  compact?: boolean;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = username.trim();
    if (!cleaned || !password) return;
    await session.login(cleaned, password);
    setPassword("");
  }

  return (
    <section
      className={`${compact ? "" : "max-w-md mx-auto"} border border-[#CCCCCC] bg-white p-6 space-y-4`}
    >
      <h2 className="text-[18px] font-bold text-[#333333] dotted-line pb-1">{title}</h2>
      {!compact && (
        <p className="text-[13px] text-[#666666] leading-relaxed">
          For the situation room desk, the candidate&apos;s team and admins. Your session is kept
          only in this browser tab.
        </p>
      )}
      {session.loginError && (
        <div
          role="alert"
          className="border border-[#B5443B] bg-white px-3 py-2 text-[12.5px] text-[#B5443B]"
        >
          {session.loginError}
        </div>
      )}
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <div>
          <label htmlFor="admin-username-input" className="block text-[12px] font-semibold text-[#333333] mb-1">
            Username
          </label>
          <input
            id="admin-username-input"
            type="text"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Enter username"
            required
            className="w-full rounded-[2px] border border-[#CCCCCC] px-3 py-2 text-[14px] text-[#333333] focus:outline-none focus:border-[#333333]"
          />
        </div>
        <div>
          <label htmlFor="admin-password-input" className="block text-[12px] font-semibold text-[#333333] mb-1">
            Password
          </label>
          <input
            id="admin-password-input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter password"
            required
            className="w-full rounded-[2px] border border-[#CCCCCC] px-3 py-2 text-[14px] text-[#333333] focus:outline-none focus:border-[#333333]"
          />
        </div>
        <button
          type="submit"
          disabled={session.loginBusy}
          className="press w-full py-2 px-4 rounded-[2px] border border-[#333333] bg-[#333333] hover:bg-[#000000] text-white text-[13px] font-bold disabled:opacity-50 cursor-pointer"
        >
          {session.loginBusy ? "Signing in…" : "Sign in"}
        </button>
      </form>
      {!compact && (
        <p className="text-[13px] text-[#666666]">
          Agent?{" "}
          <Link href="/agent" className="text-[#4774CC] hover:underline">
            Open the agent app
          </Link>
        </p>
      )}
    </section>
  );
}
