import {
  botCopy,
  isSanction,
  isBulkAction,
  type BulkAction,
  type Sanction,
  localeFor,
  type Desk,
  type Incident,
  type Rules,
} from "../shared.ts";
import {
  adaptiveDecision,
  conversationExcerpt,
  evaluatePost,
  needsConversation,
  needsShortCheck,
} from "./policy.ts";
import { drizzle } from "drizzle-orm/d1";
import { and, count, desc, eq, exists, gte, lt, ne, sql } from "drizzle-orm";
import { branches, budget, deliveries, incidents, posts } from "./schema.ts";
import { applySanction, deleteAll } from "./kuroko.ts";
import { activityFor } from "./activity.ts";
import type { Conversation, Excerpt } from "./conversation.ts";
import { profile } from "./uiharu.ts";
import {
  assess,
  discussionFor,
  isStandaloneSticker,
  knownHarmless,
  picture,
  recommend,
  type Discussion,
} from "./tree-diagram.ts";
import {
  digest,
  Failure,
  listed,
  member,
  now,
  requireAdmin,
  telegram,
  type Message,
  type User,
} from "./telegram.ts";

async function reply(
  env: Env,
  chat: number,
  text: string,
  button?: { text: string; url?: string; web_app?: { url: string } },
) {
  await telegram(env, "sendMessage", {
    chat_id: chat,
    text,
    reply_markup: button ? { inline_keyboard: [[button]] } : undefined,
  });
}

async function command(env: Env, msg: Message, user: User) {
  const t = botCopy[localeFor(user.language_code)];
  const [name, arg] = (msg.text ?? "").trim().split(/\s+/);
  if (msg.chat.type === "private") {
    if (name !== "/start") return;
    if (!/^desk_\d+$/.test(arg ?? "")) return reply(env, user.id, t.welcome);
    const chat = -Number(arg.slice(5));
    await requireAdmin(env, chat, user.id);
    return reply(env, user.id, "Judgment", {
      text: t.desk,
      web_app: { url: env.PUBLIC_ORIGIN + "/?desk=" + chat },
    });
  }
  const [action, target] = name.split("@");
  if (action !== "/judgment") return false;
  const bot = await telegram<{ username: string }>(env, "getMe", {});
  if (target && target.toLowerCase() !== bot.username.toLowerCase()) return;
  try {
    await requireAdmin(env, msg.chat.id, user.id);
  } catch (error) {
    if (error instanceof Failure && error.status === 403) return;
    throw error;
  }
  return reply(env, msg.chat.id, "Judgment", {
    text: t.desk,
    url: `https://t.me/${bot.username}?start=desk_${Math.abs(msg.chat.id)}`,
  });
}

export function extract(msg: Message) {
  const text = msg.text ?? msg.caption ?? "";
  const links = [...(msg.entities ?? []), ...(msg.caption_entities ?? [])]
    .filter((e) => e.type === "text_link")
    .map((e) => e.url)
    .filter(Boolean);
  const rich = msg.rich_message ? JSON.stringify(msg.rich_message.blocks) : "";
  return [text, ...links, rich]
    .filter(Boolean)
    .join(" ")
    .normalize("NFKC")
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, "")
    .trim();
}

export function localSignal(text: string): Incident["signal"] | null {
  if (/t\.me\/(?:\+|joinchat\/)|telegram\.me\//i.test(text)) return "invite";
  if (
    /(?:私聊|私訊|加微|投資|稳赚|穩賺|日赚|日賺|加群|助记词|助記詞|無料配布|副業|勧誘|\b(?:dm me|earn money|guaranteed returns|airdrop|seed phrase)\b)/i.test(
      text,
    )
  )
    return "uncertain";
  if (/(?:https?:\/\/|t\.me\/|www\.)/i.test(text)) return "link";
  return null;
}

const forecast = {
  log: "observed",
  review: "wouldReview",
  delete: "wouldDelete",
  delete_all: "wouldDeleteAll",
  delete_all_and_eject: "wouldBoth",
  delete_and_mute_1h: "wouldMute1h",
  delete_and_mute_24h: "wouldMute24h",
  delete_all_and_ban: "wouldBan",
} as const;

async function copies(env: Env, msg: Message, key: string) {
  if (msg.edit_date || msg.date < now() - 120) return 0;
  const bytes = new Uint8Array(
    await digest(key.toLowerCase().replace(/\s+/g, "")),
  );
  const fingerprint = Array.from(bytes, (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const db = drizzle(env.DB);
  const [insert, totals] = await db.batch([
    db
      .insert(deliveries)
      .values({
        chat: msg.chat.id,
        message: msg.message_id,
        fingerprint,
        published: msg.date,
      })
      .onConflictDoNothing()
      .returning({ message: deliveries.message }),
    db
      .select({ hits: count() })
      .from(deliveries)
      .where(
        and(
          eq(deliveries.chat, msg.chat.id),
          eq(deliveries.fingerprint, fingerprint),
          gte(deliveries.published, now() - 120),
        ),
      ),
  ]);
  return insert.length ? totals[0].hits : 0;
}

async function groupDetails(
  env: Env,
  chat: Message["chat"],
  group: Pick<
    typeof branches.$inferSelect,
    "title" | "description" | "refreshAfter" | "revision"
  >,
) {
  const time = now();
  if (group.refreshAfter > time) return group;

  // One worker refreshes the group. Others can use the previous description.
  // The short lease also backs off retries if Telegram is unavailable.
  const db = drizzle(env.DB);
  const active = and(
    eq(branches.chat, chat.id),
    eq(branches.membership, "active"),
    eq(branches.revision, group.revision),
    eq(branches.ai, 1),
  );
  const lease = time + 30;
  const claimed = await db
    .update(branches)
    .set({ refreshAfter: lease })
    .where(and(active, eq(branches.refreshAfter, group.refreshAfter)))
    .returning({ chat: branches.chat })
    .get();
  if (!claimed) return group;

  const info = await telegram<{ title?: string; description?: string }>(
    env,
    "getChat",
    { chat_id: chat.id },
    1500,
  );
  const details = {
    title: info.title?.trim() || chat.title?.trim() || group.title,
    description: info.description?.trim().slice(0, 256) || null,
  };
  await db
    .update(branches)
    .set({ ...details, refreshAfter: time + 600 })
    .where(and(active, eq(branches.refreshAfter, lease)));
  return details;
}

async function recentMessages(
  conversations: DurableObjectNamespace<Conversation>,
  msg: Message,
  version: number,
  revision: number,
  text: string,
  includeContext: boolean,
) {
  if (!msg.from || (!text && !msg.edit_date)) return [];
  const scope = `${msg.chat.id}:${msg.message_thread_id ?? 0}:${version}`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const author = conversations
      .idFromName(`${scope}:${msg.from.id}`)
      .toString();
    const topic = conversations.getByName(scope);
    const history = topic.record(
      { message: msg.message_id, revision, date: msg.date, author, text },
      includeContext && !!text,
      msg.reply_to_message?.message_id,
    );
    const timeout = new Promise<Excerpt[]>((resolve) => {
      timer = setTimeout(() => resolve([]), 1200);
    });
    return await Promise.race([history, timeout]);
  } catch {
    console.warn({ event: "conversation_unavailable" });
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function patrol(
  env: Env,
  msg: Message,
  revision: number,
  conversations?: DurableObjectNamespace<Conversation>,
) {
  const sender = msg.from;
  if (
    !sender ||
    sender.is_bot ||
    msg.sender_chat ||
    msg.chat.type === "channel"
  )
    return;
  if (
    msg.chat.type === "private" ||
    (!msg.edit_date && msg.text?.startsWith("/"))
  ) {
    if ((await command(env, msg, sender)) !== false) return;
  }
  if (listed(env.ADMIN_IDS, sender.id)) return;
  const chat = msg.chat.id;
  const text = extract(msg);
  const photo = msg.photo?.at(-1)?.file_unique_id;
  const visual = !!(photo || msg.sticker);
  const post = evaluatePost(msg, text);
  const hint = post.highRisk ? "scam" : localSignal(text);
  const db = drizzle(env.DB);
  if (
    text ||
    visual ||
    [
      "voice",
      "video",
      "document",
      "animation",
      "audio",
      "video_note",
      "poll",
      "location",
      "contact",
      "dice",
      "venue",
      "game",
      "paid_media",
      "story",
      "checklist",
    ].some((k) => k in msg)
  ) {
    const inserted = await db
      .insert(posts)
      .values({
        chat,
        member: sender.id,
        published: msg.date,
        message: msg.message_id,
      })
      .onConflictDoNothing()
      .returning({ message: posts.message })
      .get();
    if (!inserted) {
      const cleared = await db
        .select({ message: posts.message })
        .from(posts)
        .where(
          and(
            eq(posts.chat, chat),
            eq(posts.member, sender.id),
            eq(posts.published, msg.date),
            eq(posts.message, msg.message_id),
            eq(posts.purged, 1),
          ),
        )
        .get();
      if (cleared) return;
    }
  }
  const skipCheck =
    !msg.edit_date &&
    !visual &&
    !hint &&
    text.length < 8 &&
    !needsShortCheck(text);
  if (skipCheck && (!text || !env.AI || !conversations)) return;
  const config = await db
    .select({
      title: branches.title,
      description: branches.description,
      refreshAfter: branches.refreshAfter,
      revision: branches.revision,
      ai: branches.ai,
      observe: branches.observe,
      rules: branches.rules,
      version: branches.version,
    })
    .from(branches)
    .where(and(eq(branches.membership, "active"), eq(branches.chat, chat)))
    .get();
  if (!config) return;
  // Short turns may answer an earlier question even when they skip AI.
  let recent: Excerpt[] | undefined;
  if (config.ai && env.AI && conversations)
    recent = await recentMessages(
      conversations,
      msg,
      config.version,
      revision,
      conversationExcerpt(text, post),
      !skipCheck && needsConversation(text),
    );
  if (skipCheck) return;
  // Members often resend a sticker, so only photos and text count as repeats.
  const hits =
    photo || hint || text.length >= 35
      ? await copies(
          env,
          msg,
          config.version + ":" + sender.id + ":" + (photo ?? "") + ":" + text,
        )
      : 0;
  const duplicate = hits >= 3;
  const reason = duplicate && !post.highRisk ? "repeat" : hint;
  let signal = reason === "link" ? null : reason;
  let classified = false;
  const candidate = Boolean(
    config.ai &&
    env.AI &&
    (visual || text) &&
    !post.protected &&
    !knownHarmless(msg),
  );
  let image: string | undefined;
  let discussion: Discussion | undefined;
  let activity: Incident["activity"] = null;
  if (candidate || signal) {
    const history = await activityFor(env, chat, sender.id, msg.message_id);
    const analyze = candidate && !history.exempt;
    if (!signal && !analyze && !msg.edit_date) return;
    activity = history.activity;
    const role = await member(env, chat, sender.id);
    if (role.status === "creator" || role.status === "administrator") return;
    if (analyze) {
      const [media, group] = await Promise.all([
        picture(env, msg).catch(() => undefined),
        isStandaloneSticker(msg, text)
          ? undefined
          : groupDetails(env, msg.chat, config).catch(() => config),
      ]);
      image = media;
      if (group) discussion = discussionFor(msg, group, recent);
      const intent = await assess(env, msg, text, image, discussion);
      if (intent === "scam" || intent === "solicitation") {
        signal = intent;
        classified = true;
      } else if (intent && reason !== "repeat" && reason !== "invite") {
        // Explicit invite and repeat rules apply even to otherwise normal posts.
        signal = intent === "normal" ? null : intent;
      }
    }
  }
  if (!signal && !msg.edit_date) return;
  let recommendation: Incident["recommendation"] = null;
  let action: Rules[keyof Rules] = "log";
  if (signal && activity && !post.protected) {
    const repeatedPromo =
      reason === "repeat" &&
      (hint === "invite" || hint === "uncertain" || classified);
    if (repeatedPromo && signal !== "scam") {
      action = config.rules.repeat;
      signal = "repeat";
    } else if (
      signal === "invite" ||
      (reason === "invite" &&
        signal === "solicitation" &&
        config.rules.invite === "adaptive")
    )
      action = config.rules.invite;
    else if (signal === "scam" || signal === "solicitation")
      action = config.rules[signal];
    if (action === "adaptive") {
      if (classified) {
        const active = await db
          .select({ chat: branches.chat })
          .from(branches)
          .where(
            and(
              eq(branches.chat, chat),
              eq(branches.membership, "active"),
              eq(branches.version, config.version),
              eq(branches.ai, 1),
            ),
          )
          .get();
        if (active)
          recommendation = await recommend(
            env,
            msg,
            text,
            activity,
            image,
            discussion,
          );
      }
      action = adaptiveDecision(
        signal,
        recommendation,
        post.highRisk && signal === "scam",
      );
    }
  }
  if (isSanction(action) && msg.chat.type !== "supergroup") action = "delete";
  const status = !signal
    ? "allowed"
    : config.observe
      ? forecast[action]
      : action === "log"
        ? "logged"
        : "pending";
  const values: typeof incidents.$inferInsert = {
    chat,
    message: msg.message_id,
    revision,
    member: sender.id,
    author: [sender.first_name, sender.last_name]
      .filter(Boolean)
      .join(" ")
      .slice(0, 128),
    activity: signal ? activity : null,
    recommendation,
    sanction: null,
    muteUntil: null,
    removal: 0,
    signal: signal ?? "uncertain",
    created: now(),
    status,
    hidden: signal ? 0 : 1,
    lease: 0,
    reviewed: 0,
  };
  const saved = await db
    .insert(incidents)
    .values(values)
    .onConflictDoUpdate({
      target: [incidents.chat, incidents.message],
      set: values,
      setWhere: and(
        lt(incidents.revision, revision),
        ne(incidents.status, "deleted"),
        ne(incidents.status, "purged"),
        eq(incidents.removal, 0),
      ),
    })
    .returning({ message: incidents.message })
    .get();
  if (!saved || status !== "pending" || action === "review") return;
  if (isBulkAction(action)) {
    try {
      await deleteAll(
        env,
        chat,
        msg.message_id,
        revision,
        config.version,
        action,
      );
    } catch {
      console.warn({ event: "moderation_action_failed" });
    }
    return;
  }
  const actions = [
    resolve(env, chat, msg.message_id, revision, "deleted", config.version),
  ];
  if (isSanction(action))
    actions.push(
      applySanction(
        env,
        chat,
        sender.id,
        msg.message_id,
        revision,
        config.version,
        action,
      ),
    );
  // Persist each action separately so a failed delete stays available for review.
  for (const outcome of await Promise.allSettled(actions)) {
    if (outcome.status === "rejected")
      console.warn({ event: "moderation_action_failed" });
  }
}

// Returns false when the post was handled but the member action was not confirmed.
export async function resolve(
  env: Env,
  chat: number,
  message: number,
  revision: number,
  status: "allowed" | "deleted",
  version?: number,
  sanction?: Exclude<Sanction, BulkAction>,
) {
  const lease = now() + 30;
  const db = drizzle(env.DB);
  const record = and(
    eq(incidents.chat, chat),
    eq(incidents.message, message),
    eq(incidents.revision, revision),
  );
  const active = db
    .select({ id: branches.chat })
    .from(branches)
    .where(
      and(
        eq(branches.chat, chat),
        eq(branches.membership, "active"),
        eq(branches.observe, 0),
        sanction ? eq(branches.supergroup, 1) : undefined,
        version === undefined ? undefined : eq(branches.version, version),
      ),
    );
  const acquired = await db
    .update(incidents)
    .set({ lease })
    .where(
      and(
        record,
        exists(active),
        eq(incidents.status, "pending"),
        sanction ? eq(incidents.removal, 0) : undefined,
        lt(incidents.lease, now()),
      ),
    )
    .returning({ member: incidents.member })
    .get();
  const owned = and(
    record,
    eq(incidents.lease, lease),
    eq(incidents.status, "pending"),
  );
  if (!acquired) throw new Failure(409);
  if (status === "deleted") {
    try {
      if (sanction) {
        const bot = await telegram<{ id: number }>(env, "getMe", {});
        const [rights, target] = await Promise.all([
          member(env, chat, bot.id),
          member(env, chat, acquired.member),
        ]);
        if (!rights.can_restrict_members || !rights.can_delete_messages)
          throw new Failure(412);
        if (
          target.status !== "member" ||
          listed(env.ADMIN_IDS, acquired.member)
        )
          throw new Failure(424);
      }
      await telegram(env, "deleteMessage", {
        chat_id: chat,
        message_id: message,
      });
    } catch (error) {
      await db.update(incidents).set({ lease: 0 }).where(owned);
      throw error;
    }
  }
  await db
    .update(incidents)
    .set({
      status,
      reviewed: Number(version === undefined || !!sanction),
      lease: 0,
    })
    .where(owned);
  if (sanction && version !== undefined) {
    return applySanction(
      env,
      chat,
      acquired.member,
      message,
      revision,
      version,
      sanction,
    ).catch(() => {
      console.warn({ event: "moderation_action_failed" });
      return false;
    });
  }
  return true;
}

export async function desk(
  env: Env,
  chat: number,
  canRestrict: boolean,
): Promise<Desk> {
  const db = drizzle(env.DB);
  const week = and(
    eq(incidents.chat, chat),
    gte(incidents.created, now() - 7 * 86400),
  );
  const pending = and(week, eq(incidents.status, "pending"));
  const closed = and(
    week,
    ne(incidents.status, "pending"),
    eq(incidents.hidden, 0),
  );
  const [group, queue, history, totals, usage, stats] = await db.batch([
    db
      .select({
        chat: branches.chat,
        title: branches.title,
        ai: branches.ai,
        observe: branches.observe,
        rules: branches.rules,
        version: branches.version,
        supergroup: branches.supergroup,
      })
      .from(branches)
      .where(and(eq(branches.chat, chat), eq(branches.membership, "active"))),
    db
      .select()
      .from(incidents)
      .where(pending)
      .orderBy(desc(incidents.created), desc(incidents.message))
      .limit(30),
    db
      .select()
      .from(incidents)
      .where(closed)
      .orderBy(desc(incidents.created), desc(incidents.message))
      .limit(30),
    db.select({ total: count() }).from(incidents).where(pending),
    db
      .select()
      .from(budget)
      .where(eq(budget.day, Math.floor(now() / 86400))),
    db
      .select({
        member: incidents.member,
        removed: sql<number>`sum(${incidents.status}='deleted')`,
        cleared: sql<number>`sum(${incidents.status}='allowed')`,
      })
      .from(incidents)
      .where(and(week, eq(incidents.reviewed, 1)))
      .groupBy(incidents.member),
  ]);
  if (!group.length) throw new Failure(404);
  const counts = new Map(stats.map((c) => [c.member, c]));
  const enrich = ({
    member,
    lease,
    hidden,
    reviewed,
    ...incident
  }: typeof incidents.$inferSelect): Incident => ({
    ...incident,
    profile: profile(counts.get(member), incident.signal),
  });
  const ranked = queue
    .map(enrich)
    .sort((a, b) => b.profile.score - a.profile.score);
  return {
    canRestrict,
    branch: group[0],
    incidents: ranked,
    history: history.map(enrich),
    pending: totals[0].total,
    spent: usage[0]?.spent ?? 0,
  };
}
