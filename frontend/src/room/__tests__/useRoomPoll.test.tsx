import { act, render, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/room" }));

import {
  ADMIN_SESSION_TOKEN_KEY,
  ADMIN_SESSION_USER_KEY,
} from "@/lib/staff-session";
import { RoomShell } from "../RoomShell";
import {
  RoomSessionContext,
  type RoomSessionValue,
  useRoomPoll,
} from "../useRoomPoll";

function json(
  body: unknown,
  init: { status?: number; etag?: string } = {},
): Response {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (init.etag) headers.set("ETag", init.etag);
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers,
  });
}

function session(over: Partial<RoomSessionValue> = {}): RoomSessionValue {
  return {
    token: "tok",
    onSignedOut: vi.fn(),
    onUpdated: vi.fn(),
    onFetching: vi.fn(),
    ...over,
  };
}

function wrapperFor(value: RoomSessionValue) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <RoomSessionContext.Provider value={value}>
        {children}
      </RoomSessionContext.Provider>
    );
  };
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  setHidden(false);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("useRoomPoll", () => {
  it("polls on interval and sends If-None-Match", async () => {
    const fetchMock = vi.fn(async () => json({ n: 1 }, { etag: 'W/"a"' }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(
      () => useRoomPoll<{ n: number }>("/api/room/overview"),
      {
        wrapper: wrapperFor(session()),
      },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.data).toEqual({ n: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const first = new Headers(
      (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers,
    );
    expect(first.get("Authorization")).toBe("Bearer tok");
    expect(first.get("If-None-Match")).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const second = new Headers(
      (fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].headers,
    );
    expect(second.get("If-None-Match")).toBe('W/"a"');
  });

  it("keeps data on 304", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ n: 1 }, { etag: 'W/"a"' }))
      .mockResolvedValue(
        new Response(null, { status: 304, headers: { ETag: 'W/"a"' } }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(
      () => useRoomPoll<{ n: number }>("/api/room/overview"),
      {
        wrapper: wrapperFor(session()),
      },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const firstUpdate = result.current.updatedAt;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.data).toEqual({ n: 1 });
    expect(result.current.error).toBeNull();
    expect(result.current.updatedAt).not.toBe(firstUpdate);
  });

  it("pauses while hidden and refetches on visible", async () => {
    const fetchMock = vi.fn(async () => json({ n: 1 }, { etag: 'W/"a"' }));
    vi.stubGlobal("fetch", fetchMock);
    renderHook(() => useRoomPoll("/api/room/feed"), {
      wrapper: wrapperFor(session()),
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    act(() => setHidden(true));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      setHidden(false);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not poll without a path", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderHook(() => useRoomPoll(null), { wrapper: wrapperFor(session()) });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stops polling with a token the server refused, and resumes with a new one", async () => {
    const fetchMock = vi.fn(async () =>
      json({ detail: "expired" }, { status: 401 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    let current = session();
    const { result, rerender } = renderHook(
      () => useRoomPoll<{ n: number }>("/api/room/feed"),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <RoomSessionContext.Provider value={current}>
            {children}
          </RoomSessionContext.Provider>
        ),
      },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.signedOut).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Expired wall screens must not keep spending the office's shared request budget.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockImplementation(async () => json({ n: 7 }, { etag: 'W/"a"' }));
    current = session({ token: "fresh" });
    rerender();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.data).toEqual({ n: 7 });
  });

  it("keeps last data and shows sign-in bar on 401", async () => {
    window.sessionStorage.setItem(ADMIN_SESSION_TOKEN_KEY, "tok");
    window.sessionStorage.setItem(
      ADMIN_SESSION_USER_KEY,
      JSON.stringify({ id: 1, username: "screen", role: "principal" }),
    );
    let roomCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/api/auth/me"))
          return json({ id: 1, username: "screen", role: "principal" });
        if (url.includes("/api/room/day")) {
          return json({
            day: {
              slug: "gov",
              name: "Governorship",
              date: "2027-03-06",
              status: "live",
            },
            races: [],
          });
        }
        if (!url.includes("/api/room/feed")) return json({});
        roomCalls += 1;
        return roomCalls === 1
          ? json({ n: 42 }, { etag: 'W/"x"' })
          : json({ detail: "expired" }, { status: 401 });
      }),
    );
    function Tally() {
      const { data, signedOut } = useRoomPoll<{ n: number }>("/api/room/feed");
      return (
        <p>
          Tally {data?.n ?? "none"} {signedOut ? "(stale)" : ""}
        </p>
      );
    }
    render(
      <RoomShell>
        <Tally />
      </RoomShell>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText(/Tally 42/)).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(screen.getByText(/Tally 42/)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Signed out — sign in again",
    );
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
  });
});
