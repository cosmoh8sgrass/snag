import type { Game, Health, Receipt, ScreenRequest, Session } from "../../shared/types";

export type Shopper = { steamId: string; sample: boolean; cc: string };

async function read<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error ?? "The server did not answer. Try again.");
  return body as T;
}

export const getHealth = () => fetch("/api/health").then((r) => read<Health>(r));

export function openSession(profile: string | null, cc: string | null): Promise<Session> {
  const params = new URLSearchParams();
  if (profile) params.set("profile", profile);
  if (cc) params.set("cc", cc);
  return fetch("/api/session?" + params).then((r) => read<Session>(r));
}

export function getGames(ids: number[], cc: string): Promise<Game[]> {
  return fetch("/api/games?ids=" + ids.join(",") + "&cc=" + cc)
    .then((r) => read<{ rows: Game[] }>(r))
    .then((body) => body.rows);
}

export function callTool<T>(name: string, args: Record<string, unknown>, shopper: Shopper) {
  return fetch("/api/tool/" + name, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ args, shopper }),
  }).then((r) => read<T & { receipts?: Receipt[]; notice?: string }>(r));
}

export type ScreenMeta = { source: "model" | "planner"; notice: string };

/** Reads a screen as it is written. `onText` gets the whole program so far on every chunk. */
export async function streamScreen(
  request: ScreenRequest,
  onText: (program: string) => void,
  signal: AbortSignal,
): Promise<ScreenMeta> {
  const response = await fetch("/api/screen", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });
  if (!response.ok || !response.body) await read(response);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let program = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    program += decoder.decode(value, { stream: true });
    onText(program);
  }
  return {
    source: response.headers.get("X-Haul-Source") === "model" ? "model" : "planner",
    notice: decodeURIComponent(response.headers.get("X-Haul-Notice") ?? ""),
  };
}
