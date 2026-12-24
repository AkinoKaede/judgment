# Judgment

Judgment verifies Telegram join requests with Turnstile and moderates group messages. Admins review flagged posts and set rules in a Telegram Mini App. The bot runs on Cloudflare Workers with D1, SQLite-backed Durable Objects and Workers AI.

## Local Preview

Use Node.js 26 and pnpm 12.

```sh
pnpm install
cp -n .dev.vars.example .dev.vars
pnpm dev
```

Open the local URL for a sample group or `/?ticket=test` for join verification. Both previews work with blank secrets and in-memory data. Reloading resets the sample group.

## Deploy

1. Sign in to Cloudflare and create a D1 database.

   ```sh
   pnpm exec cf auth login
   pnpm exec cf d1 create --name judgment
   ```

2. Replace `your-database-uuid` with the returned ID. Keep it exported in the shell you use to deploy.

   ```sh
   export D1_DATABASE_ID='your-database-uuid'
   pnpm exec cf d1 migrations apply "$D1_DATABASE_ID"
   ```

3. Create a Managed Turnstile widget for the app hostname. Fill in `.dev.vars` using `.dev.vars.example` as the template.

   | Variable                                 | Value                                                    |
   | ---------------------------------------- | -------------------------------------------------------- |
   | `ADMIN_IDS`                              | Comma-separated Telegram user IDs allowed to add the bot |
   | `BOT_TOKEN`                              | Token from BotFather                                     |
   | `WEBHOOK_SECRET`                         | 24–256 random letters, digits, `_` or `-`                |
   | `PUBLIC_ORIGIN`                          | HTTPS origin without a trailing slash                    |
   | `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET` | Keys from the Turnstile widget                           |

4. Deploy, then register join request support, commands and the Telegram webhook.

   ```sh
   pnpm exec cf deploy --secrets-file .dev.vars
   pnpm setup:bot
   ```

## Connect a Group

- **Add the bot** from an account in `ADMIN_IDS` and keep that account listed. The bot leaves if anyone else adds it. Grant it permission to approve join requests, delete messages and restrict members.
- **Enable join requests.** Select Judgment as the guard bot to let applicants verify in Telegram or request manual approval. For ordinary join requests, the bot sends a private verification link. Verification expires five minutes after the request.
- **Send `/judgment`** in the group. Follow **Manage Group** to the bot chat and open the Mini App. Owners and admins with deletion rights can review messages. Member restrictions and supergroup settings also require permission to restrict members. Judgment checks permissions on each request.

## Moderation

New groups start in **Enforce** with **AI Moderation** on. Scams, promotions, repeated promotions and invite links each default to **AI Decision**.

- **Enforce** applies rules to new and edited messages. Fixed actions include logging, sending to review, deleting a message and clearing recent messages.
- **Observe** records proposed actions in **History** and pauses manual moderation. Join checks continue. Switching back to **Enforce** skips past proposals.
- **Review** shows the latest 30 pending messages ranked by risk. **History** shows the latest 30 completed or observed entries. Both cover the past seven days.

**Clear Messages** in Review or History deletes the sender’s messages recorded by the bot in this group within the last 48 hours. Supergroups can also delete a post and mute the sender for 1 or 24 hours, or clear messages before removing or permanently banning the sender. Removed members can rejoin. A ban requests message revocation from Telegram and blocks rejoining until lifted. [Telegram deletion limits](https://core.telegram.org/bots/api#deletemessages)

## AI and Privacy

Clef 2 on Workers AI checks eligible text, photos and stickers. For standalone stickers, both checks use only the sticker image and its type, with a thumbnail for animated and video stickers. Each Worker instance caches up to 1,000 harmless sticker IDs scoped to the group and topic, including stickers sent as replies.

For other messages, both AI checks can use the sender’s display name, group title, description, topic name and a same-group reply excerpt. Judgment prefers the selected quote and uses the excerpt only for the current check. Descriptions and excerpts are limited to 256 characters each.

With AI Moderation enabled, a Durable Object caches up to 64 text excerpts per group and topic, including short messages that skip AI checks. Each entry contains up to 96 characters, a scoped author identifier, message and update IDs, and a timestamp. Entries expire three minutes after posting. A storage alarm removes expired entries even when the conversation stops. Commands, protected posts, suspected local scams and messages matching credential keywords are excluded.

For short posts (up to 120 characters), links and contact requests, both AI checks can use the last eight relevant turns and up to three earlier messages by the current sender. The model receives temporary speaker labels with the excerpts. Settings changes start a fresh window. If the cache is unavailable, moderation continues with the current post and existing discussion details.

Judgment stores the group title and description in D1 and clears them when the bot leaves. The first eligible AI check after 10 minutes refreshes the group information. If Telegram is unavailable, Judgment uses the last known details and can retry after 30 seconds.

**AI Decision** requests a separate action recommendation for posts classified as scams or promotions. It can use the sender’s username, visible avatar, membership duration and seven days of activity and moderation counts. Judgment includes the bio only when the message mentions a profile. In supergroups, a scam classification plus a ban recommendation can trigger a permanent ban on a first offense. Other ban recommendations go to review.

All groups share an estimated daily budget of 9,500 Neurons, reset at 00:00 UTC. With AI off or no recommendation available, **AI Decision** deletes clear local scam matches and logs other flagged posts.

Group admins and accounts in `ADMIN_IDS` are exempt from moderation. Active members skip AI checks after 10 prior messages across at least three UTC dates in the past seven days, with no deletions or pending reviews in that group. If the join date is known, membership must also be at least 72 hours old. Local rules still apply to these members.

D1 retains message IDs, timestamps and moderation records for about seven days. Judgment tracks known join dates while members remain in the group.

## Development

```sh
pnpm db:local # apply migrations to local D1
pnpm check    # types
pnpm lint     # ESLint
pnpm test     # production build and tests
pnpm format   # Prettier
```

After changing `src/worker/schema.ts`, run `pnpm db:generate` and review the migration. User-facing text must be provided in every supported language.

## License

Copyright 2026 Kaede Akino. Licensed under the [Apache License 2.0](LICENSE).
