import { getApiBaseUrl } from "./api";

export interface AnalyticsCollectPayload {
  path: string;
  referrer: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  screen_width: number | null;
  event_type: "pageview" | "leave";
  duration_s?: number;
  pageview_id: string;
}

export interface NavigatorPrivacyLike {
  doNotTrack?: string | null;
  globalPrivacyControl?: boolean;
}

export interface UtmParams {
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
}

export function extractUtmParams(search: string): UtmParams {
  const qs = search.startsWith("?") ? search.slice(1) : search;
  const params = new URLSearchParams(qs);
  const src = params.get("utm_source")?.trim() || null;
  const med = params.get("utm_medium")?.trim() || null;
  const camp = params.get("utm_campaign")?.trim() || null;
  return {
    utm_source: src ? src.slice(0, 128) : null,
    utm_medium: med ? med.slice(0, 128) : null,
    utm_campaign: camp ? camp.slice(0, 128) : null,
  };
}

export function buildSanitizedAnalyticsPath(pathname: string, search: string): string {
  const cleanPathname = pathname && pathname.startsWith("/") ? pathname : `/${pathname || ""}`;
  const utm = extractUtmParams(search);
  const kept = new URLSearchParams();
  if (utm.utm_source) kept.set("utm_source", utm.utm_source);
  if (utm.utm_medium) kept.set("utm_medium", utm.utm_medium);
  if (utm.utm_campaign) kept.set("utm_campaign", utm.utm_campaign);
  const qs = kept.toString();
  return qs ? `${cleanPathname}?${qs}` : cleanPathname;
}

export function shouldTrackAnalytics(
  pathname: string,
  nav?: NavigatorPrivacyLike | null,
  respectDnt = process.env.NEXT_PUBLIC_ANALYTICS_RESPECT_DNT !== "0"
): boolean {
  if (!pathname) return false;
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    return false;
  }
  if (respectDnt && nav) {
    if (nav.doNotTrack === "1" || nav.doNotTrack === "yes") {
      return false;
    }
    if (nav.globalPrivacyControl === true) {
      return false;
    }
  }
  return true;
}

export function generatePageviewId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function buildAnalyticsPayload(opts: {
  pathname: string;
  search: string;
  referrer?: string | null;
  screenWidth?: number | null;
  eventType: "pageview" | "leave";
  pageviewId: string;
  durationS?: number;
}): AnalyticsCollectPayload {
  const utm = extractUtmParams(opts.search);
  const cleanPath = buildSanitizedAnalyticsPath(opts.pathname, opts.search);
  const payload: AnalyticsCollectPayload = {
    path: cleanPath,
    referrer: opts.referrer?.trim() ? opts.referrer.trim().slice(0, 512) : null,
    utm_source: utm.utm_source,
    utm_medium: utm.utm_medium,
    utm_campaign: utm.utm_campaign,
    screen_width:
      typeof opts.screenWidth === "number" && Number.isFinite(opts.screenWidth)
        ? Math.max(0, Math.round(opts.screenWidth))
        : null,
    event_type: opts.eventType,
    pageview_id: opts.pageviewId,
  };
  if (opts.eventType === "leave" && typeof opts.durationS === "number" && Number.isFinite(opts.durationS)) {
    payload.duration_s = Math.max(0, Math.min(86_400, Math.round(opts.durationS * 10) / 10));
  }
  return payload;
}

export function sendAnalyticsBeacon(
  payload: AnalyticsCollectPayload,
  apiBaseUrl = getApiBaseUrl()
): boolean {
  const endpoint = `${apiBaseUrl.replace(/\/+$/, "")}/api/analytics/collect`;
  const body = JSON.stringify(payload);

  if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
    try {
      const blob = new Blob([body], { type: "text/plain" });
      if (navigator.sendBeacon(endpoint, blob)) {
        return true;
      }
    } catch {
      // Fall through to keepalive fetch
    }
  }

  if (typeof fetch === "function") {
    try {
      void fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body,
        keepalive: true,
      }).catch(() => {});
      return true;
    } catch {
      return false;
    }
  }

  return false;
}
