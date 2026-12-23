import type { Decision, Incident, Recommendation } from "../shared.ts";
import type { Message } from "./telegram.ts";

const warning =
  /反诈|反詐|不要|千万别|千萬別|诈骗|詐騙|骗局|騙局|警惕|当心|當心|小心|别信|別信|注意喚起|詐欺|送らない|教えない|絶対に|なりすまし|\b(?:scam(?:mer)?s?|beware|avoid|warn(?:ing)?|never|do not|don't|phishing|reported|example)\b/iu;
const reportedRequest =
  /(?:有人|对方|對方|客服|他|她)(?:说|說|叫我|让我|讓我|要我|(?:私[聊信訊])?[找问問向]我要)|被人私[聊信訊]要|要求我|收不到|没收到|沒收到|と言われ|届かない|\b(?:asked me to|told me to|was asked to|can.t receive|didn.t receive)\b/iu;
const quote = /[“「『«]|(?:^|\n)\s*>|["\x60].+["\x60]/u;
const secret =
  /助[记記][词詞]|私[钥鑰]|恢[复復]短[语語]|(?:登录|登入|短信|簡訊|telegram)?[验驗][证證][码碼]|認証コード|秘密鍵|シードフレーズ|\b(?:seed phrase|recovery phrase|private key|login code|verification code|otp)\b/iu;
const ask =
  /私[聊訊信]|发(?:送)?(?:给|我)|發(?:送)?(?:給|我)|给我|給我|提供(?:一下|你的|您的)|提交|交給我|交给我|送って|教えて|\b(?:send me|send (?:your|us)|dm me|share (?:your|the)|forward (?:your|the)|paste your)\b/iu;
const pitch =
  /保本保息|保[证證]日[赚賺]|日[赚賺]\s*\d|[稳穩][赚賺]|高[额額]返利|免费领币|免費領幣|裸聊|博彩|送彩金|必ず稼げる|元本保証|高額副業|\b(?:guaranteed (?:returns?|profit)|risk[- ]free profit|double your (?:money|crypto)|casino bonus)\b/iu;
const contact =
  /私[聊訊信]|加[群微]|联[系絡]|聯絡|点[击擊]|點擊|扫码|掃碼|交押金|入金|ご連絡|登録|https?:\/\/|t\.me\/|@[a-z0-9_]{4,}|\b(?:dm me|message me|deposit now|join now|contact me)\b/iu;

export function mentionsProfile(text: string) {
  return /[简簡]介|主[页頁]|[头頭]像|个人资料|個人資料|プロフィール|プロフ|\b(?:bio|profile|avatar)\b/iu.test(
    text,
  );
}

export function conversationExcerpt(
  text: string,
  post: ReturnType<typeof evaluatePost>,
) {
  if (
    post.protected ||
    post.highRisk ||
    secret.test(text) ||
    text.startsWith("/")
  )
    return "";
  return text.slice(0, 96);
}

export function needsConversation(text: string) {
  return (
    text.length <= 120 || contact.test(text) || /私我|www\.|\bdm\b/iu.test(text)
  );
}

// Short redirects and credential requests still need context. Matching here
// only routes a post to the usual checks, without assigning a violation.
export function needsShortCheck(text: string) {
  return (
    secret.test(text) ||
    mentionsProfile(text) ||
    /看.{0,2}名|名字|[昵暱][称稱]|私我|私信|私訊|名前|\bname\b/iu.test(text)
  );
}

export function evaluatePost(msg: Message, text: string) {
  const entities = msg.entities ?? msg.caption_entities ?? [];
  if (
    warning.test(text) ||
    reportedRequest.test(text) ||
    quote.test(text) ||
    entities.some((e) =>
      ["blockquote", "expandable_blockquote", "pre", "code"].includes(e.type),
    )
  ) {
    return { protected: true, highRisk: false };
  }
  const highRisk = text
    .split(/[。；！？!?;\n]|\.\s/u)
    .some(
      (sentence) =>
        (secret.test(sentence) && ask.test(sentence)) ||
        (pitch.test(sentence) && contact.test(sentence)),
    );
  return { protected: false, highRisk };
}

export function adaptiveDecision(
  signal: Incident["signal"],
  recommendation: Recommendation | null,
  localScam: boolean,
): Decision {
  if (!recommendation) return localScam ? "delete" : "log";
  if (recommendation.choice !== "delete_all_and_ban")
    return recommendation.choice;
  return signal === "scam" ? "delete_all_and_ban" : "review";
}
