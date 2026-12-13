"use client";

import { type FormEvent, useState } from "react";
import { AgentApiError, login } from "../agent-api";
import { t } from "../i18n";
import { requestPersistentStorage, setCachedMe, setToken } from "../session";
import type { AgentMe } from "../types";
import { Field, FormError, PrimaryButton, inputClass } from "./fields";

function loginError(err: unknown): string {
  if (!(err instanceof AgentApiError)) return t("error.generic");
  if (err.isNetwork) return t("login.offline");
  if (err.status === 401) return t("login.wrong");
  if (err.status === 423) {
    const minutes = Math.max(1, Math.ceil(err.retryAfterMs / 60_000));
    return t("login.locked", { minutes });
  }
  if (err.status === 403 || err.status === 409) return err.detail;
  return t("error.generic");
}

export function LoginView({ onLoggedIn, notice }: {
  onLoggedIn: (me: AgentMe) => void;
  notice?: string | null;
}) {
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!phone.trim() || pin.length !== 6) {
      setError(t("form.fillRequired"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await login(phone.trim(), pin);
      setToken(res.access_token);
      setCachedMe(res.me);
      void requestPersistentStorage();
      onLoggedIn(res.me);
    } catch (err) {
      setError(loginError(err));
      setPin("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-[22px] font-bold text-[#000000]">{t("login.title")}</h1>
      {notice ? (
        <p role="status" className="rounded bg-[#F4F4F4] p-3 text-[14px] text-[#8A5A00]">
          {notice}
        </p>
      ) : null}
      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        <Field id="agent-phone" label={t("login.phone")} hint={t("login.phoneHint")}>
          <input
            id="agent-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            className={inputClass}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </Field>
        <Field id="agent-pin" label={t("login.pin")}>
          <input
            id="agent-pin"
            type="password"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="current-password"
            maxLength={6}
            className={`${inputClass} tracking-[0.3em]`}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
          />
        </Field>
        <FormError message={error} />
        <PrimaryButton type="submit" disabled={busy}>
          {busy ? t("login.signingIn") : t("login.submit")}
        </PrimaryButton>
      </form>
    </section>
  );
}
