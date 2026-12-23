export const locales = ["en-US", "en-GB", "zh-CN", "zh-TW", "ja"] as const;
export type Locale = (typeof locales)[number];

export function localeFor(code = ""): Locale {
  if (/^zh[-_](tw|hk|mo|hant)/i.test(code)) return "zh-TW";
  if (/^zh/i.test(code)) return "zh-CN";
  if (/^ja/i.test(code)) return "ja";
  return /^en[-_](gb|uk)\b/i.test(code) ? "en-GB" : "en-US";
}

export const categories = ["scam", "solicitation", "repeat", "invite"] as const;
const bulkSanctions = ["delete_all_and_eject", "delete_all_and_ban"] as const;
export const sanctions = [
  "delete_and_mute_1h",
  "delete_and_mute_24h",
  ...bulkSanctions,
] as const;
export type BulkAction = "delete_all" | (typeof bulkSanctions)[number];
export function isBulkAction(action: unknown): action is BulkAction {
  return (
    action === "delete_all" || bulkSanctions.some((option) => option === action)
  );
}
export type Sanction = (typeof sanctions)[number];
export const actions = [
  "adaptive",
  "log",
  "review",
  "delete",
  "delete_all",
  ...sanctions,
] as const;
export type Decision = Exclude<(typeof actions)[number], "adaptive">;
export type ReviewAction = "allowed" | "delete" | "delete_all" | Sanction;
export function isSanction(action: unknown): action is Sanction {
  return sanctions.some((option) => option === action);
}
export interface Activity {
  joined: number | null;
  priorMessages: number;
  manualDeletes: number;
  approvals: number;
  automaticDeletes: number;
}
export interface Recommendation {
  choice: Decision;
  context: boolean;
  avatar: boolean;
}
export type Rules = Record<
  (typeof categories)[number],
  (typeof actions)[number]
>;
export function defaultRules(): Rules {
  return {
    scam: "adaptive",
    solicitation: "adaptive",
    repeat: "adaptive",
    invite: "adaptive",
  };
}

export interface Branch {
  chat: number;
  title: string;
  ai: number;
  rules: Rules;
  version: number;
  supergroup: number;
  observe: number;
}

export interface Incident {
  profile: {
    removed: number;
    cleared: number;
    repeat: number;
    penalty: number;
    credit: number;
    score: number;
  };
  chat: number;
  message: number;
  revision: number;
  author: string;
  removal: number;
  sanction: Sanction | null;
  muteUntil: number | null;
  activity: Activity | null;
  recommendation: Recommendation | null;
  created: number;
  signal:
    | "repeat"
    | "link"
    | "invite"
    | "image"
    | "scam"
    | "solicitation"
    | "uncertain";
  status:
    | "pending"
    | "allowed"
    | "deleted"
    | "purged"
    | "logged"
    | "wouldReview"
    | "wouldDelete"
    | "wouldDeleteAll"
    | "wouldBoth"
    | "wouldMute1h"
    | "wouldMute24h"
    | "wouldBan"
    | "observed";
}

export interface Desk {
  canRestrict: boolean;
  branch: Branch;
  incidents: Incident[];
  history: Incident[];
  pending: number;
  spent: number;
  unconfirmed?: boolean;
  emptyPurge?: boolean;
}

export const dailyLimit = 9500;
const english = {
  welcome: "Run /judgment in your group to open moderation settings.",
  check: "Verify Your Request to Join",
  verify: "Verify",
  desk: "Manage Group",
  start: "Open Moderation Settings",
};
export const botCopy = {
  "en-US": english,
  "en-GB": english,
  "zh-CN": {
    welcome: "在群内发送 /judgment 打开管理面板。",
    check: "请验证入群申请",
    verify: "开始验证",
    desk: "管理群组",
    start: "打开管理面板",
  },
  "zh-TW": {
    welcome: "在群組輸入 /judgment 開啟管理面板。",
    check: "請驗證入群申請",
    verify: "開始驗證",
    desk: "管理群組",
    start: "開啟管理面板",
  },
  ja: {
    welcome: "グループで /judgment を送信して管理画面を開きます。",
    check: "参加申請を確認してください",
    verify: "認証する",
    desk: "グループを管理",
    start: "管理画面を開く",
  },
};
