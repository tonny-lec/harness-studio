import type { HarnessSnapshot, ItemContentResponse } from "../core/types.js";

let sessionToken: string | null = null;

function bootstrapTokenFromHash(): string | null {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash;
  if (!hash || !hash.includes("token=")) return null;
  const params = new URLSearchParams(hash.slice(1));
  const token = params.get("token");
  if (token) {
    sessionToken = token;
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  }
  return sessionToken;
}

export function getSessionToken(): string | null {
  if (sessionToken !== null) return sessionToken;
  return bootstrapTokenFromHash();
}

function authHeaders(): HeadersInit {
  const token = getSessionToken();
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}

export async function fetchSnapshot(params: {
  cwd: string;
  includeGlobal: boolean;
}): Promise<HarnessSnapshot> {
  const qs = new URLSearchParams({
    cwd: params.cwd,
    includeGlobal: String(params.includeGlobal),
  });
  const res = await fetch(`/api/snapshot?${qs.toString()}`, {
    method: "GET",
    headers: authHeaders(),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`スキャン取得に失敗しました (HTTP ${res.status})`);
  }
  return (await res.json()) as HarnessSnapshot;
}

export async function rescanSnapshot(params: {
  cwd: string;
  includeGlobal: boolean;
}): Promise<HarnessSnapshot> {
  const res = await fetch("/api/rescan", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(),
    },
    body: JSON.stringify(params),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`再スキャンに失敗しました (HTTP ${res.status})`);
  }
  return (await res.json()) as HarnessSnapshot;
}

export async function fetchItemContent(params: {
  id: string;
  cwd: string;
  includeGlobal: boolean;
}): Promise<ItemContentResponse> {
  const qs = new URLSearchParams({
    id: params.id,
    cwd: params.cwd,
    includeGlobal: String(params.includeGlobal),
  });
  const res = await fetch(`/api/content?${qs.toString()}`, {
    method: "GET",
    headers: authHeaders(),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`本文取得に失敗しました (HTTP ${res.status})`);
  }
  return (await res.json()) as ItemContentResponse;
}
