"use client";

import type { ReactNode } from "react";
import { t } from "../i18n";

// Shared, large-tap-target form controls for the agent app (min 44 px high).

export const inputClass =
  "w-full min-h-[44px] rounded border border-[#CCCCCC] bg-white px-3 text-[16px] text-[#333333] focus:border-[#333333] focus:outline-none";

export function Field({ id, label, hint, children }: {
  id: string;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[14px] font-semibold text-[#333333]">
        {label}
      </label>
      {children}
      {hint ? <p className="text-[13px] text-[#666666]">{hint}</p> : null}
    </div>
  );
}

export function TimeField({ id, label, value, onChange, required = false }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
}) {
  return (
    <Field id={id} label={required ? label : `${label} ${t("common.optional")}`}>
      <input
        id={id}
        type="time"
        aria-label={label}
        className={inputClass}
        value={value}
        required={required}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

/** Whole-number input that keeps the numeric keypad and drops anything but digits. */
export function NumberField({ id, label, value, onChange, hint }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
}) {
  return (
    <Field id={id} label={label} hint={hint}>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        className={inputClass}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 8))}
      />
    </Field>
  );
}

export function YesNo({ name, label, value, onChange }: {
  name: string;
  label: string;
  value: boolean | null;
  onChange: (value: boolean) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col gap-1">
      <span className="text-[14px] font-semibold text-[#333333]">{label}</span>
      <div className="grid grid-cols-2 gap-2">
        {[true, false].map((option) => (
          <label
            key={String(option)}
            className={`press flex min-h-[44px] cursor-pointer items-center justify-center rounded border text-[16px] ${
              value === option
                ? "border-[#007A33] bg-[#007A33] text-white"
                : "border-[#CCCCCC] bg-white text-[#333333]"
            }`}
          >
            <input
              type="radio"
              name={name}
              className="sr-only"
              checked={value === option}
              onChange={() => onChange(option)}
            />
            {option ? t("common.yes") : t("common.no")}
          </label>
        ))}
      </div>
    </div>
  );
}

export function Choice<T extends string>({ name, label, options, value, onChange }: {
  name: string;
  label: string;
  options: { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col gap-1">
      <span className="text-[14px] font-semibold text-[#333333]">{label}</span>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <label
            key={option.value}
            className={`press flex min-h-[44px] min-w-[88px] flex-1 cursor-pointer items-center justify-center rounded border px-3 text-[15px] ${
              value === option.value
                ? "border-[#007A33] bg-[#007A33] text-white"
                : "border-[#CCCCCC] bg-white text-[#333333]"
            }`}
          >
            <input
              type="radio"
              name={name}
              className="sr-only"
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
    </div>
  );
}

export function PrimaryButton({ children, disabled, onClick, type = "button" }: {
  children: ReactNode;
  disabled?: boolean;
  onClick?: () => void;
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className="w-full min-h-[48px] press rounded bg-[#007A33] px-4 text-[16px] font-semibold text-white hover:bg-[#006B2D] disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-[14px] font-semibold text-[#B5443B]">
      {message}
    </p>
  );
}
