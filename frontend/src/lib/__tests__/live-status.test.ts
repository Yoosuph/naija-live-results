import { describe, expect, it } from "vitest";
import {
  createInitialLiveStatus,
  formatLiveStatusLine,
  reduceLiveStatus,
} from "../live-status";

describe("live status line state machine", () => {
  it('formats "Live · Updated HH:MM:SS WAT" when connected', () => {
    const ctx = createInitialLiveStatus({
      lastUpdatedIso: "2027-02-20T14:05:09Z",
      lastUpdatedWat: "15:05:09 WAT",
    });
    expect(formatLiveStatusLine(ctx)).toBe("Live · Updated 15:05:09 WAT");
  });

  it('transitions to "Reconnecting…" on transient SSE failures and falls back to polling after 3 failures', () => {
    let ctx = createInitialLiveStatus({
      lastUpdatedIso: "2027-02-20T14:05:09Z",
      lastUpdatedWat: "15:05:09 WAT",
    });

    ctx = reduceLiveStatus(ctx, { type: "SSE_ERROR_OR_TIMEOUT", maxSseFailures: 3 });
    expect(ctx.state).toBe("reconnecting");
    expect(formatLiveStatusLine(ctx)).toBe("Reconnecting…");

    ctx = reduceLiveStatus(ctx, { type: "SSE_ERROR_OR_TIMEOUT", maxSseFailures: 3 });
    expect(ctx.state).toBe("reconnecting");

    ctx = reduceLiveStatus(ctx, { type: "SSE_ERROR_OR_TIMEOUT", maxSseFailures: 3 });
    expect(ctx.state).toBe("polling");
    expect(formatLiveStatusLine(ctx)).toBe("Live · Updated 15:05:09 WAT");

    // Reconnecting SSE restores live state and resets failure count
    ctx = reduceLiveStatus(ctx, { type: "SSE_CONNECTED" });
    expect(ctx.state).toBe("live");
    expect(ctx.consecutiveSseFailures).toBe(0);
  });

  it('formats "Offline – showing last known results from HH:MM WAT" when API/browser is offline', () => {
    let ctx = createInitialLiveStatus({
      lastUpdatedIso: "2027-02-20T14:05:09Z",
      lastUpdatedWat: "15:05:09 WAT",
      lastKnownSavedAt: "2027-02-20T14:05:09Z",
    });

    ctx = reduceLiveStatus(ctx, {
      type: "POLL_FAILURE",
      savedAt: "2027-02-20T14:05:09Z",
    });
    expect(ctx.state).toBe("offline");
    expect(formatLiveStatusLine(ctx)).toBe(
      "Offline – showing last known results from 15:05 WAT"
    );

    // Background SSE reconnect attempts while API polling is still failing keep offline status
    ctx = reduceLiveStatus(ctx, { type: "SSE_CONNECTING" });
    expect(ctx.state).toBe("offline");
    ctx = reduceLiveStatus(ctx, { type: "SSE_ERROR_OR_TIMEOUT", maxSseFailures: 3 });
    expect(ctx.state).toBe("offline");

    ctx = reduceLiveStatus(ctx, {
      type: "POLL_SUCCESS",
      lastUpdatedIso: "2027-02-20T14:06:12Z",
      savedAt: "2027-02-20T14:06:12Z",
    });
    expect(ctx.state).toBe("live");
    expect(formatLiveStatusLine(ctx)).toBe("Live · Updated 15:06:12 WAT");
  });

  it("handles user pause/resume and browser offline/online transitions", () => {
    let ctx = createInitialLiveStatus({
      lastUpdatedIso: "2027-02-20T10:00:00Z",
      lastUpdatedWat: "11:00:00 WAT",
    });

    ctx = reduceLiveStatus(ctx, { type: "USER_PAUSE" });
    expect(ctx.state).toBe("paused");
    expect(formatLiveStatusLine(ctx)).toBe("Paused · Updated 11:00:00 WAT");

    ctx = reduceLiveStatus(ctx, { type: "BROWSER_OFFLINE" });
    expect(ctx.state).toBe("offline");

    ctx = reduceLiveStatus(ctx, { type: "BROWSER_ONLINE" });
    expect(ctx.state).toBe("paused");

    ctx = reduceLiveStatus(ctx, { type: "USER_RESUME" });
    expect(ctx.state).toBe("reconnecting");
    expect(formatLiveStatusLine(ctx)).toBe("Reconnecting…");
  });
});
