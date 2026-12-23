# Judgment

A Telegram bot for join verification and group moderation, with a Mini App for admins. It runs on Cloudflare Workers with D1, Turnstile and optional Workers AI.

- Verifies new members before they join
- Handles scams, promotions, repeated promotions and invite links with a rule for each
- Checks text, photos and stickers when the group has AI moderation enabled

## Local Preview

Requires Node.js 26 and pnpm 12.

```sh
pnpm install
pnpm db:local
pnpm dev
```

Open the local address in a browser to see a sample group, or add `/?ticket=test` for the join page. No bot is needed.

## Deploy

1. Create a D1 database named `judgment`, then apply the migrations:

   ```sh
   export D1_DATABASE_ID=<database-uuid>
   pnpm exec cf d1 migrations apply "$D1_DATABASE_ID"
   ```

2. Create a Managed Turnstile widget for your hostname. Copy `.dev.vars.example` to `.dev.vars` and fill it in:

   | Variable                                 | Value                                     |
   | ---------------------------------------- | ----------------------------------------- |
   | `ADMIN_IDS`                              | Comma-separated Telegram user IDs         |
   | `BOT_TOKEN`                              | Token from BotFather                      |
   | `WEBHOOK_SECRET`                         | 24–256 random letters, digits, `_` or `-` |
   | `PUBLIC_ORIGIN`                          | HTTPS origin without a trailing slash     |
   | `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET` | Keys from the Turnstile widget            |

3. Deploy, then register the webhook and commands:

   ```sh
   pnpm exec cf deploy --secrets-file .dev.vars
   pnpm setup:bot
   ```

4. From an account in `ADMIN_IDS`, add the bot to your group. It leaves if anyone else adds it. Allow it to approve join requests, delete messages and restrict members.
5. Turn on join requests and select the bot as the guard bot in Telegram.
6. Send `/judgment` in the group to open the Mini App.

## Moderation

**Enforce** applies your rules to new messages. **Observe** only records what would have happened. Each rule can log a message, send it to review or delete it. Supergroups can also mute, remove or ban the sender.

Rules default to **AI Decision**, which acts only when AI confidence meets your threshold (95% by default). Without an AI result, it deletes only clear scams. AI can ban a member for a scam only if confidence reaches at least 99% and an admin has deleted one of that member’s messages in the past 7 days.

AI use is capped at an estimated 9,500 Neurons per day across all groups.

## Privacy

Admins control AI moderation for the group. When enabled, Cloudflare Workers AI checks messages, photos and stickers. If a message meets the confidence threshold for AI Decision, the model also considers the sender’s name, username, bio, visible profile photo, time in the group and 7 days of message counts and moderation history. Moderation records are deleted after about 7 days.

## Development

```sh
pnpm check   # types
pnpm lint    # ESLint
pnpm test    # production build and tests
pnpm format  # Prettier
```

After changing `src/worker/schema.ts`, run `pnpm db:generate` and review the migration. User-facing text must be provided in every supported language.

## License

Copyright 2026 Kaede Akino. Licensed under the [Apache License 2.0](LICENSE).
