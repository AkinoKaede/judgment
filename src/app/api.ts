import type { Label } from "./copy";

declare global {
  interface Window {
    Telegram?: {
      WebApp: {
        initData: string;
        initDataUnsafe: {
          user?: { language_code?: string };
          chat_join_request_query_id?: string;
        };
        colorScheme?: "light" | "dark";
        onEvent?(name: string, handler: () => void): void;
        offEvent?(name: string, handler: () => void): void;
        ready(): void;
        expand(): void;
        close(): void;
        openTelegramLink(url: string): void;
      };
    };
    turnstile?: Turnstile.Turnstile;
  }
}

export const telegram = window.Telegram?.WebApp;
const query = new URLSearchParams(location.search);
export const ticket = query.get("ticket");
export const chat = Number(query.get("desk"));
export const preview = import.meta.env.DEV && !telegram?.initData;

const failures: Partial<Record<number, Label>> = {
  401: "expired",
  403: "expired",
  409: "conflict",
  410: "expired",
  412: "permissions",
  424: "ineligible",
};

export function failure(error: unknown): Label {
  const label = error instanceof Error ? error.message : "";
  return Object.values(failures).find((known) => known === label) ?? "error";
}

export async function api<T>(
  path: "desk" | "checkpoint",
  action: string,
  extra: object = {},
): Promise<T> {
  const response = await fetch("/api/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      initData: telegram?.initData,
      chat,
      ticket,
      action,
      ...extra,
    }),
    signal: AbortSignal.timeout(18000),
  });
  if (!response.ok) throw new Error(failures[response.status] ?? "error");
  return (await response.json()) as T;
}
