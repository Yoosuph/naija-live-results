"use client";

import type { ReactNode } from "react";
import { PdpMark, PdpTricolour } from "@/components/PdpBrand";
import { UnofficialBanner } from "@/components/UnofficialBanner";
import { t } from "../i18n";
import type { AgentMe } from "../types";
import type { OutboxStatus } from "../useOutbox";
import { OutboxBar } from "./OutboxBar";

export function AgentShell({ me, signedIn, outbox, online, onSignOut, children }: {
  me: AgentMe | null;
  signedIn: boolean;
  outbox: OutboxStatus;
  online: boolean;
  onSignOut: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-white">
      <header className="bg-white">
        <div className="mx-auto flex max-w-[480px] items-center justify-between gap-3 px-4 py-1">
          <span className="flex items-center gap-2 text-[16px] font-bold text-[#000000]">
            <PdpMark size={30} />
            {t("app.title")}
          </span>
          {signedIn ? (
            <button
              type="button"
              onClick={onSignOut}
              className="min-h-[44px] text-[14px] text-[#4774CC] underline"
            >
              {t("login.signOut")}
            </button>
          ) : null}
        </div>
        <PdpTricolour />
      </header>
      <UnofficialBanner rehearsal={me?.election_day?.status === "rehearsal"} />
      {signedIn ? (
        <OutboxBar
          pending={outbox.pending}
          failed={outbox.failed}
          flushing={outbox.flushing}
          offline={!online}
          onRetry={() => void outbox.flushNow()}
        />
      ) : null}
      <main className="mx-auto w-full max-w-[480px] flex-1 px-4 py-4">{children}</main>
    </div>
  );
}
