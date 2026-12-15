"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { LoadingBlock, Skeleton } from "@/components/Skeleton";
import { formatWatShortTime } from "@/lib/format";
import {
  canActAs,
  StaffSignInForm,
  useStaffSession,
  type StaffSession,
} from "@/lib/staff-session";
import type { RoomDayResponse } from "./types";
import { CriticalBanner } from "./CriticalBanner";
import { LiveDemo } from "./LiveDemo";
import { UnitSearch } from "./UnitSearch";
import {
  RoomSessionContext,
  type RoomSessionValue,
  useRoomPoll,
} from "./useRoomPoll";

export interface RoomContextValue {
  token: string;
  role: string;
  canAct: boolean;
  day: RoomDayResponse | null;
}

const RoomContext = createContext<RoomContextValue | null>(null);

/** Like useRoom, but null outside the room (for components also used standalone). */
export function useRoomMaybe(): RoomContextValue | null {
  return useContext(RoomContext);
}

/** The signed-in staff member, their permissions and the current election day. */
export function useRoom(): RoomContextValue {
  const ctx = useContext(RoomContext);
  if (!ctx) throw new Error("useRoom must be used inside RoomShell");
  return ctx;
}

export const ROOM_TABS = [
  { key: "overview", href: "/room", label: "Overview" },
  { key: "coverage", href: "/room/coverage", label: "Coverage" },
  { key: "results", href: "/room/results", label: "Results" },
  { key: "incidents", href: "/room/incidents", label: "Incidents" },
] as const;

function activeTab(pathname: string): string {
  const match = ROOM_TABS.slice(1).find(
    (t) => pathname === t.href || pathname.startsWith(`${t.href}/`),
  );
  if (match) return match.key;
  return pathname === "/room" ? "overview" : "";
}

/** How long ago, in words that fit a status line. */
export function agoText(updatedAt: Date, now: Date): string {
  const seconds = Math.max(
    0,
    Math.round((now.getTime() - updatedAt.getTime()) / 1000),
  );
  if (seconds < 60) return `${seconds} s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  return "over an hour ago";
}

export function UpdatedIndicator({
  updatedAt,
  fetching,
}: {
  updatedAt: Date | null;
  fetching: boolean;
}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span
      className="inline-flex items-center gap-1.5 text-[12px] text-[#666666]"
      aria-live="off"
    >
      <span
        aria-hidden="true"
        className={
          fetching
            ? "status-dot bg-[#007A33]"
            : "inline-block w-2 h-2 rounded-full bg-[#CCCCCC]"
        }
      />
      {updatedAt
        ? `Updated ${agoText(updatedAt, now)} · ${formatWatShortTime(updatedAt)}`
        : "Connecting…"}
    </span>
  );
}

export function RoomLabels({ rehearsal }: { rehearsal: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="inline-block border border-[#333333] px-2 py-0.5 text-[11px] font-bold uppercase tracking-[0.04em] text-[#333333]">
        PDP agent reports — unofficial
      </span>
      {rehearsal && (
        <span className="inline-block bg-[#8A5A00] px-2 py-0.5 text-[11px] font-bold uppercase tracking-[0.04em] text-white">
          REHEARSAL — simulated data
        </span>
      )}
    </div>
  );
}

function SignedOutBar({ session }: { session: StaffSession }) {
  return (
    <div className="notice-enter border border-[#B5443B] bg-[#FFF7F6] p-4 space-y-3">
      <p role="alert" className="text-[14px] font-bold text-[#B5443B]">
        Signed out — sign in again
      </p>
      <p className="text-[13px] text-[#666666]">
        The figures below are the last ones received. They will update again
        once you sign in.
      </p>
      <div className="max-w-md">
        <StaffSignInForm session={session} title="Sign in again" compact />
      </div>
    </div>
  );
}

function RoomFrame({
  session,
  signedOut,
  updatedAt,
  fetching,
  children,
}: {
  session: StaffSession;
  signedOut: boolean;
  updatedAt: Date | null;
  fetching: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const active = activeTab(pathname);
  const dayPoll = useRoomPoll<RoomDayResponse>("/api/room/day");
  const role = session.user?.role ?? "";
  const room = useMemo<RoomContextValue>(
    () => ({
      token: session.token,
      role,
      canAct: canActAs(role),
      day: dayPoll.data,
    }),
    [session.token, role, dayPoll.data],
  );
  const day = dayPoll.data?.day ?? null;
  const roomSession = useContext(RoomSessionContext);

  return (
    <RoomContext.Provider value={room}>
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 space-y-4">
        <header className="space-y-3 border-b border-[#EEEEEE] pb-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="space-y-1">
              <h1 className="text-[24px] sm:text-[30px] leading-[1.1] font-bold text-[#333333]">
                Situation room
                {day && (
                  <span className="font-normal text-[#666666]">
                    {" "}
                    · {day.name}
                  </span>
                )}
              </h1>
              <RoomLabels rehearsal={day?.status === "rehearsal"} />
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
              <UpdatedIndicator updatedAt={updatedAt} fetching={fetching} />
              {session.user && (
                <span className="text-[#666666]">
                  <strong className="text-[#333333]">
                    {session.user.username}
                  </strong>{" "}
                  ({role})
                </span>
              )}
              <button
                type="button"
                onClick={session.logout}
                className="press border border-[#CCCCCC] bg-white px-2.5 py-0.5 font-semibold text-[#333333] hover:border-[#333333] cursor-pointer"
              >
                Sign out
              </button>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
            <nav
              aria-label="Room sections"
              className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[14px]"
            >
              {ROOM_TABS.map((tab) => (
                <Link
                  key={tab.key}
                  href={tab.href}
                  aria-current={active === tab.key ? "page" : undefined}
                  className={`press py-1 ${
                    active === tab.key
                      ? "font-bold text-[#000000] border-b-2 border-[#007A33]"
                      : "text-[#4774CC] hover:underline"
                  }`}
                >
                  {tab.label}
                </Link>
              ))}
              <Link
                href="/principal"
                className="press py-1 text-[#4774CC] hover:underline"
              >
                Principal view
              </Link>
            </nav>
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              {room.canAct && day?.status === "rehearsal" && (
                <LiveDemo
                  daySlug={day.slug}
                  token={session.token}
                  onSent={() => roomSession?.refresh?.()}
                />
              )}
              <UnitSearch />
            </div>
          </div>
        </header>

        <CriticalBanner />
        {signedOut && <SignedOutBar session={session} />}
        {!day && dayPoll.data && (
          <p className="border border-[#EEEEEE] bg-[#F9F9F9] p-4 text-[14px] text-[#666666]">
            No election day has been set up yet. The desk creates one under Desk
            → Election days.
          </p>
        )}
        <div className="view-enter">{children}</div>
      </div>
    </RoomContext.Provider>
  );
}

export interface RoomStatus {
  session: StaffSession;
  signedOut: boolean;
  updatedAt: Date | null;
  fetching: boolean;
}

/** The room's polling session: staff token, "signed out" state, last update, refresh signal. */
export function useRoomStatus(): RoomStatus & { value: RoomSessionValue } {
  const session = useStaffSession();
  const [signedOut, setSignedOut] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [inFlight, setInFlight] = useState(0);
  const [refreshTick, setRefreshTick] = useState(0);

  // A fresh sign-in replaces the expired token: polls restart with it.
  useEffect(() => {
    setSignedOut(false);
  }, [session.token]);

  const onSignedOut = useCallback(() => setSignedOut(true), []);
  const onUpdated = useCallback((at: Date) => setUpdatedAt(at), []);
  const onFetching = useCallback(
    (delta: 1 | -1) => setInFlight((n) => Math.max(0, n + delta)),
    [],
  );
  const refresh = useCallback(() => setRefreshTick((n) => n + 1), []);
  const value = useMemo<RoomSessionValue>(
    () => ({
      token: session.token,
      onSignedOut,
      onUpdated,
      onFetching,
      refreshTick,
      refresh,
    }),
    [session.token, onSignedOut, onUpdated, onFetching, refreshTick, refresh],
  );
  return { session, signedOut, updatedAt, fetching: inFlight > 0, value };
}

export { SignedOutBar };

/**
 * The frame of every room page: staff sign-in, the room tabs, the unofficial and rehearsal
 * labels, and the "Updated … WAT" line. Children read the session with `useRoom()` and poll
 * with `useRoomPoll()`.
 */
export function RoomShell({ children }: { children: ReactNode }) {
  const { session, signedOut, updatedAt, fetching, value } = useRoomStatus();

  if (!session.hydrated) {
    return (
      <LoadingBlock
        label="Loading the situation room"
        className="max-w-[1400px] mx-auto px-4 sm:px-6 space-y-4"
      >
        <Skeleton className="h-8 w-1/3" />
        <Skeleton className="h-5 w-1/2" />
        <Skeleton className="h-64 w-full" />
      </LoadingBlock>
    );
  }
  if (!session.token) {
    return (
      <div className="px-4 sm:px-6">
        <StaffSignInForm session={session} title="Situation room sign in" />
      </div>
    );
  }
  return (
    <RoomSessionContext.Provider value={value}>
      <RoomFrame
        session={session}
        signedOut={signedOut}
        updatedAt={updatedAt}
        fetching={fetching}
      >
        {children}
      </RoomFrame>
    </RoomSessionContext.Provider>
  );
}
