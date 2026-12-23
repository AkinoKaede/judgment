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
6. Send `/judgment` in the group to open the Mini App. Group owners and admins with permission to delete messages can review and delete posts. Restricting members and changing supergroup settings also require permission to restrict members. Judgment checks Telegram permissions on each request.

## Moderation

**Enforce** applies your rules to new messages. **Observe** only records what would have happened. Each rule can log a message, send it to review, delete it (`delete`) or clear the sender’s messages (`delete_all`). Supergroups can also delete the post and mute the sender (`delete_and_mute_1h` or `delete_and_mute_24h`), clear their messages and remove them (`delete_all_and_eject`), or clear their messages and permanently ban them (`delete_all_and_ban`).

**Delete All Messages** is available from Review and History. Judgment clears the member’s messages recorded in this group less than 48 hours ago, in batches. Both removal and permanent bans wait for cleanup to succeed. Removed members can rejoin. A permanent ban also requests message revocation through Telegram and prevents rejoining until an admin lifts the ban. [Telegram Bot API limits](https://core.telegram.org/bots/api#deletemessages)

Rules default to **AI Decision**. After classifying a post as fraud or promotion, the model independently chooses an action. A scam classification and a ban recommendation can trigger a permanent ban on a first offense. Other ban recommendations go to review. Without an AI result, AI Decision deletes only clear local fraud matches.

AI use is capped at an estimated 9,500 Neurons per day across all groups.

## Privacy

Admins control AI moderation for the group. Judgment skips AI checks for admins and active members with at least 10 prior messages across 3 UTC dates in this group over the past 7 days and no recorded deletions or pending reviews in that period. If the join date is known, membership must also be at least 72 hours old. Local moderation rules still apply to active members.

When enabled, Cloudflare Workers AI checks eligible text, photos and stickers, using thumbnails for animated and video stickers. Both AI checks can use the sender’s display name, group title, description, topic name and a same-group reply excerpt. Judgment prefers the selected quote and uses the excerpt only for the current check. Descriptions and excerpts are limited to 256 characters each.

Judgment stores the group title and description in D1 and clears them when the bot leaves. The first eligible AI check after 10 minutes refreshes the group information. If Telegram is unavailable, Judgment uses the last known details and can retry after 30 seconds.

For an AI Decision, the model also considers the sender’s username, visible profile photo, time in the group and 7 days of message counts and moderation history. Judgment includes the bio only when the message mentions a profile. Judgment retains message identifiers, timestamps and moderation records for about 7 days.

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
