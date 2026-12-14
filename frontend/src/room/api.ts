// Fetching for the room: staff bearer token, ETag revalidation, 401 kept distinct.

import { getApiBaseUrl } from "@/lib/api";

export type RoomFetchResult<T> =
  | { kind: "data"; data: T; etag: string | null }
  | { kind: "unchanged" }
  | { kind: "signed-out" }
  | { kind: "error"; message: string };

export function roomUrl(path: string): string {
  return `${getApiBaseUrl()}${path}`;
}

export async function roomFetch<T>(
  path: string,
  token: string,
  etag: string | null,
  signal?: AbortSignal,
): Promise<RoomFetchResult<T>> {
  const headers = new Headers({
    Accept: "application/json",
    Authorization: `Bearer ${token}`,
  });
  if (etag) headers.set("If-None-Match", etag);
  let res: Response;
  try {
    res = await fetch(roomUrl(path), { headers, cache: "no-store", signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return { kind: "error", message: "Can't reach the server. Retrying." };
  }
  if (res.status === 304) return { kind: "unchanged" };
  if (res.status === 401) return { kind: "signed-out" };
  if (!res.ok) {
    let message = `The server answered ${res.status}.`;
    try {
      const body = (await res.json()) as { detail?: unknown };
      if (typeof body.detail === "string") message = body.detail;
    } catch {
      // not JSON
    }
    return { kind: "error", message };
  }
  return {
    kind: "data",
    data: (await res.json()) as T,
    etag: res.headers.get("ETag"),
  };
}

export type RoomPostResult<T> =
  | { kind: "ok"; data: T }
  | { kind: "signed-out" }
  | { kind: "error"; message: string };

/** Send a desk action. Errors come back as plain-English messages for the screen. */
export async function roomPost<T>(
  path: string,
  token: string,
  body: unknown,
): Promise<RoomPostResult<T>> {
  let res: Response;
  try {
    res = await fetch(roomUrl(path), {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
  } catch {
    return { kind: "error", message: "Can't reach the server. Try again." };
  }
  if (res.status === 401) return { kind: "signed-out" };
  if (res.status === 403)
    return {
      kind: "error",
      message: "Your account can view the room but not act on reports.",
    };
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // empty body
  }
  if (!res.ok) {
    const detail = (data as { detail?: unknown } | null)?.detail;
    return {
      kind: "error",
      message:
        typeof detail === "string"
          ? detail
          : `The server answered ${res.status}.`,
    };
  }
  return { kind: "ok", data: data as T };
}
