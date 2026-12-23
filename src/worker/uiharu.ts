import type { Incident } from "../shared.ts";

export interface Counts {
  member: number;
  removed: number;
  cleared: number;
}

export function profile(
  history: Counts | undefined,
  signal: Incident["signal"],
) {
  const removed = history?.removed ?? 0;
  const cleared = history?.cleared ?? 0;
  const repeat = signal === "repeat" ? 25 : 0;
  const penalty = Math.min(4, removed) * 25;
  const credit = Math.min(2, cleared) * 10;
  return {
    removed,
    cleared,
    repeat,
    penalty,
    credit,
    score: Math.max(0, Math.min(100, penalty + repeat - credit)),
  };
}
