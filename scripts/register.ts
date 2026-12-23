import { botCopy } from "../src/shared.ts";

const { BOT_TOKEN, WEBHOOK_SECRET, PUBLIC_ORIGIN, ADMIN_IDS } = process.env;
if (
  !BOT_TOKEN ||
  !WEBHOOK_SECRET ||
  !/^[A-Za-z0-9_-]{24,256}$/.test(WEBHOOK_SECRET) ||
  !PUBLIC_ORIGIN?.startsWith("https://") ||
  new URL(PUBLIC_ORIGIN).origin !== PUBLIC_ORIGIN ||
  !ADMIN_IDS?.split(",").every((id) => /^[1-9]\d*$/.test(id.trim()))
)
  throw Error("Check .dev.vars before registering the bot.");

async function call(method: string, body: object) {
  const response = await fetch(
    `https://api.telegram.org/bot${BOT_TOKEN}/${method}`,
    {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    },
  );
  if (!response.ok) throw Error(`${method} failed (HTTP ${response.status})`);
}
await call("setMySettings", { supports_join_request_queries: true });
for (const [locale, t] of Object.entries(botCopy)) {
  // Telegram command lists use two-letter ISO codes. Mini Apps use full locale tags.
  if (locale === "zh-TW" || locale === "en-GB") continue;
  await call("setMyCommands", {
    language_code: locale === "en-US" ? "" : locale.slice(0, 2),
    commands: [
      { command: "judgment", description: t.start },
      { command: "privacy", description: t.leave },
    ],
  });
}
await call("setWebhook", {
  url: PUBLIC_ORIGIN + "/api/telegram",
  secret_token: WEBHOOK_SECRET,
  allowed_updates: [
    "my_chat_member",
    "chat_member",
    "chat_join_request",
    "message",
    "edited_message",
  ],
});
console.log("Judgment webhook registered.");
