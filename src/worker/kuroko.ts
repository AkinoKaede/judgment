import { and, eq, exists, ne } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { branches, incidents, consents } from "./schema.ts";
import {
  actions,
  categories,
  isSanction,
  validThreshold,
  type Rules,
  type Sanction,
} from "../shared.ts";
import { Failure, listed, member, now, telegram } from "./telegram.ts";

function validRules(rules: unknown): rules is Rules {
  if (
    !rules ||
    typeof rules !== "object" ||
    Object.keys(rules).length !== categories.length
  )
    return false;
  return categories.every((key) =>
    actions.some((a) => (rules as Record<string, unknown>)[key] === a),
  );
}

export async function settings(
  env: Env,
  chat: number,
  actorCanRestrict: boolean,
  data: Record<string, unknown>,
) {
  const { ai, observe, threshold, rules, version } = data;
  if (
    !validRules(rules) ||
    !validThreshold(threshold) ||
    typeof ai !== "boolean" ||
    typeof observe !== "boolean"
  )
    throw new Failure(400);
  const db = drizzle(env.DB);
  const current = await db
    .select()
    .from(branches)
    .where(eq(branches.chat, chat))
    .get();
  if (!current) throw new Failure(403);
  if (current.version !== version) throw new Failure(409);
  const sanctions = categories.some((key) => isSanction(rules[key]));
  if (sanctions && !current.supergroup) throw new Failure(400);
  const adaptive = categories.some((key) => rules[key] === "adaptive");
  const restrict = sanctions || (adaptive && !!current.supergroup);
  if (
    !observe &&
    (restrict || adaptive || categories.some((key) => rules[key] === "remove"))
  ) {
    const bot = await telegram<{ id: number }>(env, "getMe", {});
    const rights = await member(env, chat, bot.id);
    if (
      !rights.can_delete_messages ||
      (restrict && (!actorCanRestrict || !rights.can_restrict_members))
    )
      throw new Failure(412);
  }
  const updated = await db
    .update(branches)
    .set({ ai: +ai, observe: +observe, threshold, rules, version: version + 1 })
    .where(
      and(
        eq(branches.chat, chat),
        eq(branches.membership, "active"),
        eq(branches.version, version),
      ),
    )
    .returning({ chat: branches.chat })
    .get();
  if (!updated) throw new Failure(409);
}

export async function applySanction(
  env: Env,
  chat: number,
  user: number,
  message: number,
  revision: number,
  version: number,
  action: Sanction,
) {
  if (listed(env.ADMIN_IDS, user)) return false;
  const db = drizzle(env.DB);
  const record = and(
    eq(incidents.chat, chat),
    eq(incidents.message, message),
    eq(incidents.revision, revision),
    eq(incidents.member, user),
  );
  const enabled = db
    .select({ id: branches.chat })
    .from(branches)
    .where(
      and(
        eq(branches.chat, chat),
        eq(branches.membership, "active"),
        eq(branches.supergroup, 1),
        eq(branches.observe, 0),
        eq(branches.version, version),
      ),
    );
  const claimed = await db
    .update(incidents)
    .set({ removal: -1, sanction: action })
    .where(
      and(
        record,
        eq(incidents.removal, 0),
        ne(incidents.status, "allowed"),
        exists(enabled),
      ),
    )
    .returning({ id: incidents.member })
    .get();
  if (!claimed) return false;
  const role = await member(env, chat, user);
  const mute = action === "mute1h" || action === "mute24h";
  // A fresh restriction could shorten an existing mute or restore other rights.
  if (
    role.status !== "member" &&
    !(role.status === "restricted" && role.is_member && !mute)
  )
    return false;
  const target = { chat_id: chat, user_id: user };
  if (mute) {
    const muteUntil = now() + (action === "mute1h" ? 3600 : 86400);
    await telegram(env, "restrictChatMember", {
      ...target,
      permissions: { can_send_messages: false },
      use_independent_chat_permissions: true,
      until_date: muteUntil,
    });
    await db.update(incidents).set({ removal: 1, muteUntil }).where(record);
    return true;
  }
  if (action === "ban") {
    await telegram(env, "banChatMember", { ...target, revoke_messages: true });
  } else {
    // A present member can rejoin after this call. Never unban an absent user.
    await telegram(env, "unbanChatMember", {
      ...target,
      only_if_banned: false,
    });
  }
  await db.batch([
    db.update(incidents).set({ removal: 1 }).where(record),
    db
      .delete(consents)
      .where(and(eq(consents.chat, chat), eq(consents.member, user))),
  ]);
  return true;
}
