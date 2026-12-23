import {
  and,
  eq,
  exists,
  gt,
  gte,
  inArray,
  lte,
  ne,
  notInArray,
  sql,
} from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { branches, incidents, posts } from "./schema.ts";
import {
  actions,
  categories,
  isSanction,
  isBulkAction,
  type BulkAction,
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
  const { ai, observe, rules, version } = data;
  if (
    !validRules(rules) ||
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
  if (current.supergroup && !actorCanRestrict) throw new Failure(412);
  if (current.version !== version) throw new Failure(409);
  const sanctions = categories.some((key) => isSanction(rules[key]));
  if (sanctions && !current.supergroup) throw new Failure(400);
  const adaptive = categories.some((key) => rules[key] === "adaptive");
  const restrict = sanctions || (adaptive && !!current.supergroup);
  if (
    !observe &&
    (restrict ||
      adaptive ||
      categories.some(
        (key) => rules[key] === "delete" || rules[key] === "delete_all",
      ))
  ) {
    const bot = await telegram<{ id: number }>(env, "getMe", {});
    const rights = await member(env, chat, bot.id);
    if (
      !rights.can_delete_messages ||
      (restrict && !rights.can_restrict_members)
    )
      throw new Failure(412);
  }
  const updated = await db
    .update(branches)
    .set({ ai: +ai, observe: +observe, rules, version: version + 1 })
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

export async function deleteAll(
  env: Env,
  chat: number,
  message: number,
  revision: number,
  version: number,
  action: BulkAction,
) {
  const sanction = action === "delete_all" ? undefined : action;
  const db = drizzle(env.DB);
  const started = now();
  const lease = started + 30;
  const record = and(
    eq(incidents.chat, chat),
    eq(incidents.message, message),
    eq(incidents.revision, revision),
    eq(incidents.hidden, 0),
    gte(incidents.created, started - 7 * 86400),
  );
  const active = db
    .select({ id: branches.chat })
    .from(branches)
    .where(
      and(
        eq(branches.chat, chat),
        eq(branches.membership, "active"),
        eq(branches.observe, 0),
        eq(branches.version, version),
        sanction ? eq(branches.supergroup, 1) : undefined,
      ),
    );
  // Two reports for the same member must not start overlapping cleanups.
  const busy = db
    .select({ member: incidents.member })
    .from(incidents)
    .where(and(eq(incidents.chat, chat), gte(incidents.lease, started)));
  const claimed = await db
    .update(incidents)
    .set({ lease })
    .where(
      and(
        record,
        notInArray(incidents.member, busy),
        exists(active),
        sanction
          ? and(eq(incidents.status, "pending"), eq(incidents.removal, 0))
          : undefined,
      ),
    )
    .returning({ member: incidents.member })
    .get();
  if (!claimed) throw new Failure(409);
  const owned = and(record, eq(incidents.lease, lease));
  const user = claimed.member;
  try {
    if (listed(env.ADMIN_IDS, user)) throw new Failure(424);
    const bot = await telegram<{ id: number }>(env, "getMe", {});
    const [rights, target] = await Promise.all([
      member(env, chat, bot.id),
      member(env, chat, user),
    ]);
    if (
      !rights.can_delete_messages ||
      (sanction && !rights.can_restrict_members)
    )
      throw new Failure(412);
    const present =
      target.status === "member" ||
      (target.status === "restricted" && target.is_member);
    if (
      target.status === "creator" ||
      target.status === "administrator" ||
      (sanction && !present)
    )
      throw new Failure(424);

    // Leave space for D1's other bound parameters in each batch.
    const batchSize = 90;
    const scope = and(eq(posts.chat, chat), eq(posts.member, user));
    let sent = false;
    for (;;) {
      const [owner, rows] = await db.batch([
        db
          .select({ id: incidents.member })
          .from(incidents)
          .where(and(owned, exists(active), gt(incidents.lease, now()))),
        db
          .select({ id: posts.message })
          .from(posts)
          .where(
            and(
              scope,
              eq(posts.purged, 0),
              gt(posts.published, now() - 48 * 3600),
              lte(posts.published, started),
            ),
          )
          // Delete the triggering post last so a failed batch stays actionable.
          .orderBy(
            sql`${posts.message} = ${message}`,
            posts.published,
            posts.message,
          )
          .limit(batchSize),
      ]);
      if (!owner.length) throw new Failure(409);
      if (!rows.length) break;
      const ids = rows.map((row) => row.id);
      await telegram(env, "deleteMessages", {
        chat_id: chat,
        message_ids: ids,
      });
      await db.batch([
        db
          .update(posts)
          .set({ purged: 1 })
          .where(and(scope, inArray(posts.message, ids))),
        db
          .update(incidents)
          .set({ status: "purged", reviewed: 0 })
          .where(
            and(
              eq(incidents.chat, chat),
              eq(incidents.member, user),
              ne(incidents.status, "deleted"),
              inArray(incidents.message, ids),
            ),
          ),
      ]);
      sent = true;
      if (ids.length < batchSize) break;
    }
    if (!sent) return "empty";
    if (sanction) {
      const removed = await applySanction(
        env,
        chat,
        user,
        message,
        revision,
        version,
        sanction,
      ).catch(() => false);
      if (!removed) return "unconfirmed";
    }
    return "purged";
  } finally {
    await db.update(incidents).set({ lease: 0 }).where(owned);
  }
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
        isBulkAction(action)
          ? eq(incidents.status, "purged")
          : notInArray(incidents.status, ["allowed", "purged"]),
        exists(enabled),
      ),
    )
    .returning({ id: incidents.member })
    .get();
  if (!claimed) return false;
  const role = await member(env, chat, user);
  const mute =
    action === "delete_and_mute_1h" || action === "delete_and_mute_24h";
  // A fresh restriction could shorten an existing mute or restore other rights.
  if (
    role.status !== "member" &&
    !(role.status === "restricted" && role.is_member && !mute)
  )
    return false;
  const target = { chat_id: chat, user_id: user };
  if (mute) {
    const muteUntil = now() + (action === "delete_and_mute_1h" ? 3600 : 86400);
    await telegram(env, "restrictChatMember", {
      ...target,
      permissions: { can_send_messages: false },
      use_independent_chat_permissions: true,
      until_date: muteUntil,
    });
    await db.update(incidents).set({ removal: 1, muteUntil }).where(record);
    return true;
  }
  if (action === "delete_all_and_ban") {
    await telegram(env, "banChatMember", { ...target, revoke_messages: true });
    await db
      .update(incidents)
      .set({ status: "purged" })
      .where(
        and(
          eq(incidents.chat, chat),
          eq(incidents.member, user),
          eq(incidents.status, "pending"),
          ne(incidents.message, message),
        ),
      );
  } else {
    // A present member can rejoin after this call. Never unban an absent user.
    await telegram(env, "unbanChatMember", {
      ...target,
      only_if_banned: false,
    });
  }
  await db.update(incidents).set({ removal: 1 }).where(record);
  return true;
}
