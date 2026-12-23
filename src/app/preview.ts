import {
  defaultRules,
  type Desk,
  type Branch,
  type Incident,
  isBulkAction,
  isSanction,
} from "../shared.ts";
import type { Action } from "./moderation";
import { profile } from "../worker/uiharu.ts";

function item(
  message: number,
  author: string,
  signal: Incident["signal"],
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
    status,
    revision: message,
    created: Math.floor(Date.now() / 1000) - message * 235,
    profile: profile({ member: message, removed, cleared }, signal),
  };
}

function sample(): Desk {
  return {
    canRestrict: true,
    branch: {
      chat: -100177,
      title: "TypeScript Community",
      observe: 0,
      ai: 1,
      version: 0,
      rules: defaultRules(),
      supergroup: 1,
    },
    spent: 2110,
    pending: 3,
    incidents: [
      item(1, "Kai Chen", "repeat", 2, 0),
      item(2, "Maya", "solicitation", 1, 0),
      item(3, "Ren Sato", "invite", 0, 1),
    ],
    history: [
      {
        ...item(4, "Alex", "scam", 1, 0, "deleted"),
        removal: 1,
        sanction: "delete_and_mute_1h",
        muteUntil: Math.floor(Date.now() / 1000) + 2660,
        recommendation: {
          choice: "delete_and_mute_1h",
          context: true,
          avatar: true,
        },
      },
      item(5, "Lee", "uncertain", 0, 1, "allowed"),
    ],
  };
}

let desk = sample();

interface Decision {
  message: number;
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
    const { message } = payload as Decision;
    const sanction = isSanction(action) ? action : null;
    const target = [...desk.incidents, ...desk.history].find(
      (row) => row.message === message,
    );
    if (!target) return desk;
    const minutes = {
      delete_and_mute_1h: 60,
      delete_and_mute_24h: 1440,
      delete_all_and_eject: 0,
      delete_all_and_ban: 0,
    };
    const mute = sanction && minutes[sanction];
    desk = {
      ...desk,
      pending: desk.pending - Number(target.status === "pending"),
      incidents: desk.incidents.filter((row) => row !== target),
      history: [
        {
          ...target,
          status: isBulkAction(action)
            ? "purged"
            : action === "allowed"
              ? "allowed"
              : "deleted",
          sanction: sanction ?? target.sanction,
          removal: sanction ? 1 : target.removal,
          muteUntil: mute
            ? Math.floor(Date.now() / 1000) + mute * 60
            : target.muteUntil,
        },
        ...desk.history.filter((row) => row !== target),
      ],
    };
  }
  return desk;
}
