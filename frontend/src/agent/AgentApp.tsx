"use client";

import { useCallback, useEffect, useState } from "react";
import { AgentApiError, fetchMe } from "./agent-api";
import { AgentShell } from "./components/AgentShell";
import { HomeView } from "./components/HomeView";
import { LoginView } from "./components/LoginView";
import { MyReportsView } from "./components/MyReportsView";
import { ReportScreen } from "./components/ReportScreen";
import { HomeSkeleton } from "./components/Skeletons";
import { ProxyReportScreen, TeamView } from "./components/TeamView";
import { t } from "./i18n";
import { type AgentRoute, navigate, parseRoute } from "./route";
import { clearCachedMe, clearToken, getCachedMe, getToken, setCachedMe } from "./session";
import type { AgentMe } from "./types";
import { useOutbox } from "./useOutbox";

// Every screen is imported statically: the one cached /agent page must work offline,
// including forms the agent has never opened before.

export function AgentApp() {
  const [started, setStarted] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [me, setMe] = useState<AgentMe | null>(null);
  const [route, setRoute] = useState<AgentRoute>({ view: "home" });
  const [online, setOnline] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  const outbox = useOutbox();

  useEffect(() => {
    const cached = getCachedMe();
    setSignedIn(Boolean(getToken() && cached));
    setMe(cached);
    setRoute(parseRoute(window.location.hash));
    setOnline(navigator.onLine);
    setStarted(true);
    const onHash = () => setRoute(parseRoute(window.location.hash));
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("hashchange", onHash);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const expire = useCallback(() => {
    clearToken();
    setSignedIn(false);
    setLoginNotice(t("login.expired"));
  }, []);

  const refreshMe = useCallback(async () => {
    if (!getToken()) return;
    try {
      const fresh = await fetchMe();
      setCachedMe(fresh);
      setMe(fresh);
    } catch (err) {
      if (err instanceof AgentApiError && err.status === 401) expire();
    }
  }, [expire]);

  useEffect(() => {
    if (signedIn && online) void refreshMe();
  }, [signedIn, online, refreshMe]);

  useEffect(() => {
    if (signedIn && outbox.authRequired) expire();
  }, [signedIn, outbox.authRequired, expire]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const onLoggedIn = (fresh: AgentMe) => {
    setMe(fresh);
    setSignedIn(true);
    setLoginNotice(null);
    navigate({ view: "home" });
    void outbox.flushNow();
  };

  const onSignOut = () => {
    if (outbox.pending > 0 && !window.confirm(t("login.signOutConfirm"))) return;
    clearToken();
    clearCachedMe();
    setSignedIn(false);
    setMe(null);
  };

  const onDone = (message: string) => {
    setNotice(message);
    navigate({ view: "home" });
  };

  // Re-keying on each screen change replays the enter animation.
  const screenKey = !started
    ? "starting"
    : !signedIn || !me
      ? "login"
      : `${route.view}-${"type" in route ? route.type : ""}-${"proxy" in route ? (route.proxy ?? "") : ""}`;

  let screen: React.ReactNode;
  if (!started) {
    screen = <HomeSkeleton />;
  } else if (!signedIn || !me) {
    screen = <LoginView onLoggedIn={onLoggedIn} notice={loginNotice} />;
  } else if (route.view === "report" && route.proxy !== undefined && me.agent.role !== "pu") {
    screen = me.election_day ? (
      <ProxyReportScreen
        key={`${route.proxy}-${route.type}`}
        agentId={route.proxy}
        type={route.type}
        onDone={onDone}
        flushNow={outbox.flushNow}
      />
    ) : (
      <p className="text-[15px]">{t("home.noDay")}</p>
    );
  } else if (route.view === "reports") {
    screen = <MyReportsView me={me} />;
  } else if (route.view === "team" && me.agent.role !== "pu") {
    screen = <TeamView />;
  } else if (
    route.view === "report" &&
    route.proxy === undefined &&
    me.election_day &&
    me.report_types.includes(route.type)
  ) {
    screen = (
      <ReportScreen ballot={me} type={route.type} onDone={onDone} flushNow={outbox.flushNow} />
    );
  } else {
    screen = (
      <>
        {notice ? (
          <p
            role="status"
            className="notice-enter mb-4 rounded border-l-4 border-[#007A33] bg-[#F4F4F4] p-3 text-[15px] font-semibold text-[#333333]"
          >
            {notice}
          </p>
        ) : null}
        <HomeView me={me} />
      </>
    );
  }

  return (
    <AgentShell
      me={signedIn ? me : null}
      signedIn={signedIn && Boolean(me)}
      outbox={outbox}
      online={online}
      onSignOut={onSignOut}
    >
      <div key={screenKey} className="view-enter">
        {screen}
      </div>
    </AgentShell>
  );
}
