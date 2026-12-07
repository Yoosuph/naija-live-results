"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import {
  buildAnalyticsPayload,
  generatePageviewId,
  sendAnalyticsBeacon,
  shouldTrackAnalytics,
} from "@/lib/analytics";

interface ActiveView {
  pageviewId: string;
  pathname: string;
  search: string;
  referrer: string | null;
  enteredAtMs: number;
  leaveSent: boolean;
}

export function AnalyticsTracker() {
  const pathname = usePathname() ?? "/";
  const searchParams = useSearchParams();
  const searchStr = searchParams ? searchParams.toString() : "";
  const activeViewRef = useRef<ActiveView | null>(null);

  useEffect(() => {
    const navPrivacy =
      typeof navigator !== "undefined"
        ? {
            doNotTrack: navigator.doNotTrack,
            globalPrivacyControl: (
              navigator as Navigator & { globalPrivacyControl?: boolean }
            ).globalPrivacyControl,
          }
        : null;

    // Emit leave for the previous active view on SPA route change
    const prev = activeViewRef.current;
    if (prev && !prev.leaveSent) {
      prev.leaveSent = true;
      const durationS = (Date.now() - prev.enteredAtMs) / 1000;
      sendAnalyticsBeacon(
        buildAnalyticsPayload({
          pathname: prev.pathname,
          search: prev.search,
          referrer: prev.referrer,
          screenWidth: typeof window !== "undefined" ? window.innerWidth : null,
          eventType: "leave",
          pageviewId: prev.pageviewId,
          durationS,
        })
      );
    }

    if (!shouldTrackAnalytics(pathname, navPrivacy)) {
      activeViewRef.current = null;
      return;
    }

    const pageviewId = generatePageviewId();
    const referrer = typeof document !== "undefined" ? document.referrer || null : null;
    const nextView: ActiveView = {
      pageviewId,
      pathname,
      search: searchStr,
      referrer,
      enteredAtMs: Date.now(),
      leaveSent: false,
    };
    activeViewRef.current = nextView;

    sendAnalyticsBeacon(
      buildAnalyticsPayload({
        pathname,
        search: searchStr,
        referrer,
        screenWidth: typeof window !== "undefined" ? window.innerWidth : null,
        eventType: "pageview",
        pageviewId,
      })
    );
  }, [pathname, searchStr]);

  useEffect(() => {
    function sendLeaveIfNeeded() {
      const current = activeViewRef.current;
      if (!current || current.leaveSent) return;
      current.leaveSent = true;
      const durationS = (Date.now() - current.enteredAtMs) / 1000;
      sendAnalyticsBeacon(
        buildAnalyticsPayload({
          pathname: current.pathname,
          search: current.search,
          referrer: current.referrer,
          screenWidth: typeof window !== "undefined" ? window.innerWidth : null,
          eventType: "leave",
          pageviewId: current.pageviewId,
          durationS,
        })
      );
    }

    function handleVisibilityChange() {
      if (document.visibilityState === "hidden") {
        sendLeaveIfNeeded();
      } else if (document.visibilityState === "visible" && activeViewRef.current) {
        activeViewRef.current.enteredAtMs = Date.now();
        activeViewRef.current.leaveSent = false;
      }
    }

    function handlePageHide() {
      sendLeaveIfNeeded();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, []);

  return null;
}
