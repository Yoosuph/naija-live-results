"use client";

import { useCallback, useEffect, useState } from "react";
import { AgentApiError, fetchMe } from "./agent-api";
import { AccreditationForm } from "./components/AccreditationForm";
import { AgentShell } from "./components/AgentShell";
import { CheckinForm } from "./components/CheckinForm";
import { CloseForm } from "./components/CloseForm";
import { HomeView } from "./components/HomeView";
import { LoginView } from "./components/LoginView";
import { OpeningForm } from "./components/OpeningForm";
import { ReportForm } from "./components/ReportForm";
import { t } from "./i18n";
import { type AgentRoute, navigate, parseRoute } from "./route";
import { clearCachedMe, clearToken, getCachedMe, getToken, setCachedMe } from "./session";
import type { AgentMe } from "./types";
import { useOutbox } from "./useOutbox";

// Every screen is imported statically: the one cached /agent page must work offline,
// including forms the agent has never opened before.

function partiesOf(me: AgentMe): string[] {
  const parties: string[] = [];
  for (const race of me.races) {
    for (const c of race.candidates) if (!parties.includes(c.party)) parties.push(c.party);
  }
  return parties;
}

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

  let screen: React.ReactNode;
  if (!started) {
    screen = <p className="text-[14px] text-[#666666]">{t("common.loading")}</p>;
  } else if (!signedIn || !me) {
    screen = <LoginView onLoggedIn={onLoggedIn} notice={loginNotice} />;
  } else if (
    route.view === "report" &&
    me.election_day &&
    me.report_types.includes(route.type) &&
    ["checkin", "opening", "accreditation", "close"].includes(route.type)
  ) {
    const type = route.type;
    screen = (
      <ReportForm key={type} type={type} onDone={onDone} flushNow={outbox.flushNow}>
        {(submit, busy) => {
          switch (type) {
            case "checkin":
              return (
                <CheckinForm
                  unitName={me.unit.name}
                  supervisor={me.agent.role !== "pu"}
                  onSubmit={submit}
                  busy={busy}
                />
              );
            case "opening":
              return <OpeningForm parties={partiesOf(me)} onSubmit={submit} busy={busy} />;
            case "accreditation":
              return <AccreditationForm onSubmit={submit} busy={busy} />;
            default:
              return <CloseForm onSubmit={submit} busy={busy} />;
          }
        }}
      </ReportForm>
    );
  } else {
    screen = (
      <>
        {notice ? (
          <p role="status" className="mb-4 rounded bg-[#F4F4F4] p-3 text-[15px] font-semibold text-[#333333]">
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
      {screen}
    </AgentShell>
  );
}
