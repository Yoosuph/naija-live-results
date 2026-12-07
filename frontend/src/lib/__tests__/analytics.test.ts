import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAnalyticsPayload,
  buildSanitizedAnalyticsPath,
  extractUtmParams,
  sendAnalyticsBeacon,
  shouldTrackAnalytics,
} from "../analytics";

describe("privacy-friendly analytics beacon helpers", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("never tracks /admin routes or when DNT / GPC is enabled", () => {
    expect(shouldTrackAnalytics("/admin", { doNotTrack: null, globalPrivacyControl: false })).toBe(
      false
    );
    expect(
      shouldTrackAnalytics("/admin/data-health", { doNotTrack: null, globalPrivacyControl: false })
    ).toBe(false);
    expect(shouldTrackAnalytics("/", { doNotTrack: "1", globalPrivacyControl: false })).toBe(false);
    expect(
      shouldTrackAnalytics("/2027/presidential", {
        doNotTrack: null,
        globalPrivacyControl: true,
      })
    ).toBe(false);
    expect(
      shouldTrackAnalytics("/2027/presidential/state/lagos", {
        doNotTrack: "0",
        globalPrivacyControl: false,
      })
    ).toBe(true);
  });

  it("parses utm_* parameters and strips non-utm query strings from paths", () => {
    expect(extractUtmParams("?race=1&utm_source=x&utm_medium=social&utm_campaign=poll")).toEqual({
      utm_source: "x",
      utm_medium: "social",
      utm_campaign: "poll",
    });

    expect(
      buildSanitizedAnalyticsPath("/2027/presidential/state/kano", "race=2&fbclid=xyz&utm_source=x")
    ).toBe("/2027/presidential/state/kano?utm_source=x");

    expect(buildSanitizedAnalyticsPath("/about", "ref=123")).toBe("/about");
  });

  it("builds payloads and sends via navigator.sendBeacon with text/plain Blob", () => {
    const sendBeaconMock = vi.fn(() => true);
    vi.stubGlobal("navigator", { sendBeacon: sendBeaconMock });

    const payload = buildAnalyticsPayload({
      pathname: "/2027/presidential",
      search: "utm_source=newsletter&race=1",
      referrer: "https://t.co/abc",
      screenWidth: 1280,
      eventType: "pageview",
      pageviewId: "pv-test-1",
    });

    expect(payload).toEqual({
      path: "/2027/presidential?utm_source=newsletter",
      referrer: "https://t.co/abc",
      utm_source: "newsletter",
      utm_medium: null,
      utm_campaign: null,
      screen_width: 1280,
      event_type: "pageview",
      pageview_id: "pv-test-1",
    });

    const sent = sendAnalyticsBeacon(payload, "http://localhost:8000");
    expect(sent).toBe(true);
    expect(sendBeaconMock).toHaveBeenCalledTimes(1);
    const [url, blob] = sendBeaconMock.mock.calls[0] as unknown as [string, Blob];
    expect(url).toBe("http://localhost:8000/api/analytics/collect");
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe("text/plain");
  });
});
