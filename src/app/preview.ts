import {
  defaultThreshold,
  defaultRules,
  type Desk,
  type Branch,
  type Incident,
  type Sanction,
} from "../shared.ts";
import type { Action } from "./moderation";
import { profile } from "../worker/uiharu.ts";

function item(
  message: number,
  author: string,
  signal: Incident["signal"],
  risk: number | null,
  removed: number,
  cleared: number,
  status: Incident["status"] = "pending",
): Incident {
  return {
    removal: 0,
    sanction: null,
    muteUntil: null,
    activity: {
      joined:
        message === 3 ? null : Math.floor(Date.now() / 1000) - message * 186400,
      priorMessages: message * 19,
      manualDeletes: removed,
      approvals: cleared,
      automaticDeletes: 0,
    },
    recommendation: null,
    chat: -100177,
    message,
    author,
    signal,
    risk,
    status,
    revision: message,
    created: Math.floor(Date.now() / 1000) - message * 235,
    profile: profile({ member: message, removed, cleared }, signal),
  };
}

function sample(): Desk {
  return {
    branch: {
      chat: -100177,
      title: "TypeScript Community",
      threshold: defaultThreshold,
      observe: 0,
      ai: 1,
      version: 0,
      rules: defaultRules(),
      supergroup: 1,
    },
    spent: 2110,
    pending: 3,
    incidents: [
      item(1, "Kai Chen", "repeat", null, 2, 0),
      item(2, "Maya", "solicitation", 0.86, 1, 0),
      item(3, "Ren Sato", "invite", null, 0, 1),
    ],
    history: [
      {
        ...item(4, "Alex", "scam", 0.96, 1, 0, "deleted"),
        removal: 1,
        sanction: "mute1h",
        muteUntil: Math.floor(Date.now() / 1000) + 2660,
        recommendation: {
          choice: "mute1h",
          probability: 0.982,
          context: true,
          avatar: true,
        },
      },
      item(5, "Lee", "uncertain", null, 0, 1, "allowed"),
    ],
  };
}

let desk = sample();

interface Decision {
  message: number;
  sanction?: Sanction;
}

// Mirrors the desk API for local previews.
export function respond(action: Action, payload: object): Desk {
  if (action === "settings") {
    const { ai, observe, ...rest } = payload as Branch;
    desk = {
      ...desk,
      branch: {
        ...desk.branch,
        ...rest,
        ai: Number(ai),
        observe: Number(observe),
        version: desk.branch.version + 1,
      },
    };
  } else if (action !== "open") {
    const { message, sanction = null } = payload as Decision;
    const target = desk.incidents.find((row) => row.message === message);
    if (!target) return desk;
    const minutes = { mute1h: 60, mute24h: 1440, eject: 0, ban: 0 };
    const mute = sanction && minutes[sanction];
    desk = {
      ...desk,
      pending: desk.pending - 1,
      incidents: desk.incidents.filter((row) => row !== target),
      history: [
        {
          ...target,
          status: action,
          sanction,
          removal: Number(!!sanction),
          muteUntil: mute ? Math.floor(Date.now() / 1000) + mute * 60 : null,
        },
        ...desk.history,
      ],
    };
  }
  return desk;
}
