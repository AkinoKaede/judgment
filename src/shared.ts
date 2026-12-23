export const locales = ["en-US", "en-GB", "zh-CN", "zh-TW", "ja"] as const;
export type Locale = (typeof locales)[number];

export function localeFor(code = ""): Locale {
  if (/^zh[-_](tw|hk|mo|hant)/i.test(code)) return "zh-TW";
  if (/^zh/i.test(code)) return "zh-CN";
  if (/^ja/i.test(code)) return "ja";
  return /^en[-_](gb|uk)\b/i.test(code) ? "en-GB" : "en-US";
}

export const categories = ["scam", "solicitation", "repeat", "invite"] as const;
export const sanctions = ["mute1h", "mute24h", "eject", "ban"] as const;
export type Sanction = (typeof sanctions)[number];
export const actions = [
  "adaptive",
  "log",
  "review",
  "remove",
  ...sanctions,
] as const;
export type Decision = Exclude<(typeof actions)[number], "adaptive">;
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
  probability: number;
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
  threshold: number;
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
  risk: number | null;
  status:
    | "pending"
    | "allowed"
    | "deleted"
    | "logged"
    | "wouldReview"
    | "wouldDelete"
    | "wouldBoth"
    | "wouldMute1h"
    | "wouldMute24h"
    | "wouldBan"
    | "observed";
}

export interface Desk {
  branch: Branch;
  incidents: Incident[];
  history: Incident[];
  pending: number;
  spent: number;
  unconfirmed?: boolean;
}

export const defaultThreshold = 95;
export function validThreshold(value: unknown): value is number {
  return (
    typeof value === "number" &&
    value >= 0 &&
    value <= 100 &&
    Number.isInteger(value * 10)
  );
}
export const dailyLimit = 9500;
const english = {
  welcome:
    "Run /judgment in your group to open moderation settings. Use /privacy there to withdraw AI consent.",
  check: "Verify your request to join",
  verify: "Verify",
  desk: "Manage Group",
  privacy: "AI analysis is off for your future messages in this group.",
  start: "Open moderation settings",
  leave: "Withdraw AI consent in this group",
};
export const botCopy = {
  "en-US": english,
  "en-GB": english,
  "zh-CN": {
    welcome:
      "在群内发送 /judgment 打开管理面板，发送 /privacy 可撤回本群 AI 分析授权。",
    check: "请验证入群申请",
    verify: "开始验证",
    desk: "管理群组",
    privacy: "已停止对你在本群的后续消息进行 AI 分析。",
    start: "打开管理面板",
    leave: "撤回本群 AI 分析授权",
  },
  "zh-TW": {
    welcome:
      "在群組輸入 /judgment 開啟管理面板，輸入 /privacy 可撤回本群組的 AI 分析授權。",
    check: "請驗證入群申請",
    verify: "開始驗證",
    desk: "管理群組",
    privacy: "已停止對你在本群組的後續訊息進行 AI 分析。",
    start: "開啟管理面板",
    leave: "撤回本群組的 AI 分析授權",
  },
  ja: {
    welcome:
      "グループで /judgment を送信して管理画面を開きます。/privacy でこのグループでの AI 分析への同意を撤回できます。",
    check: "参加申請を確認してください",
    verify: "認証する",
    desk: "グループを管理",
    privacy: "このグループでの今後の投稿に対する AI 分析を停止しました。",
    start: "管理画面を開く",
    leave: "このグループでの AI 分析の同意を撤回",
  },
};
