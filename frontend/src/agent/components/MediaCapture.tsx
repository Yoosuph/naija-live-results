"use client";

import { useEffect, useState } from "react";
import { t } from "../i18n";
import { compressImage } from "../image";
import { enqueueEvidence } from "../outbox";
import { newUuid } from "../session";
import type { EvidenceKind } from "../types";

// Same lists as the backend (app/situation/evidence.py); anything else would only fail later.
const ACCEPTED: Record<EvidenceKind, string[]> = {
  photo: ["image/jpeg", "image/png", "image/webp"],
  video: ["video/mp4", "video/webm"],
  audio: ["audio/webm", "audio/mp4", "audio/mpeg"],
};
const PICKER: Record<EvidenceKind, { accept: string; capture: "environment" | "user" }> = {
  photo: { accept: "image/*", capture: "environment" },
  video: { accept: "video/*", capture: "environment" },
  audio: { accept: "audio/*", capture: "user" },
};
const DEFAULT_MAX_BYTES = Number(process.env.NEXT_PUBLIC_EVIDENCE_MAX_BYTES ?? 15_728_640);

export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

/** Queue files for a report: photos as a quick preview plus the untouched original. */
export async function queueMedia(
  reportUuid: string,
  items: { kind: EvidenceKind; file: File }[]
): Promise<void> {
  for (const { kind, file } of items) {
    const captureTime = new Date(file.lastModified || Date.now()).toISOString();
    if (kind === "photo") {
      const preview = await compressImage(file);
      if (preview !== file) {
        await enqueueEvidence(
          {
            uuid: newUuid(),
            reportUuid,
            kind,
            variant: "preview",
            contentType: preview.type || "image/jpeg",
            captureTime,
          },
          preview
        );
      }
    }
    await enqueueEvidence(
      { uuid: newUuid(), reportUuid, kind, variant: "original", contentType: file.type, captureTime },
      file
    );
  }
}

function Thumb({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file.type.startsWith("image/") || typeof URL.createObjectURL !== "function") return;
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  if (!url) return <span className="text-[20px]" aria-hidden="true">{file.type.startsWith("video/") ? "🎥" : "🎙️"}</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="" className="h-12 w-12 rounded object-cover" />;
}

export function MediaCapture({ kind, label, required = false, onChange, maxBytes = DEFAULT_MAX_BYTES }: {
  kind: EvidenceKind;
  label?: string;
  required?: boolean;
  onChange: (files: File[]) => void;
  maxBytes?: number;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const text = label ?? t(`media.${kind}`);

  function update(next: File[]) {
    setFiles(next);
    onChange(next);
  }

  function handlePicked(list: FileList | null) {
    const picked = Array.from(list ?? []);
    const accepted: File[] = [];
    let problem: string | null = null;
    for (const file of picked) {
      if (!ACCEPTED[kind].includes(file.type)) {
        problem = t("media.badType", { name: file.name });
      } else if (file.size > maxBytes) {
        problem = t("media.tooLarge", {
          name: file.name,
          size: formatBytes(file.size),
          max: formatBytes(maxBytes),
        });
      } else {
        accepted.push(file);
      }
    }
    setError(problem);
    if (accepted.length > 0) update([...files, ...accepted]);
  }

  return (
    <div className="flex flex-col gap-2">
      <label className="flex min-h-[48px] cursor-pointer items-center justify-center rounded border-2 border-dashed border-[#999999] bg-[#FAFAFA] px-3 text-center text-[15px] font-semibold text-[#333333]">
        <span>
          {text}
          {required ? ` ${t("media.required")}` : ""}
        </span>
        <input
          type="file"
          aria-label={text}
          className="sr-only"
          accept={PICKER[kind].accept}
          capture={PICKER[kind].capture}
          multiple={kind === "photo"}
          onChange={(e) => {
            handlePicked(e.target.files);
            e.target.value = "";
          }}
        />
      </label>
      {error ? (
        <p role="alert" className="text-[14px] font-semibold text-[#B5443B]">
          {error}
        </p>
      ) : null}
      {files.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {files.map((file, i) => (
            <li key={`${file.name}-${i}`} className="flex items-center gap-3 rounded border border-[#EEEEEE] p-2">
              <Thumb file={file} />
              <span className="flex-1 truncate text-[14px] text-[#333333]">
                {file.name} · {formatBytes(file.size)}
              </span>
              <button
                type="button"
                className="min-h-[44px] px-2 text-[14px] text-[#B5443B] underline"
                onClick={() => update(files.filter((_, j) => j !== i))}
              >
                {t("media.remove")}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
