import { defaultThreshold, defaultRules } from "../shared.ts";
import { drizzle } from "drizzle-orm/d1";
import { and, eq, exists, lt, lte, ne, or } from "drizzle-orm";
import {
  branches,
  consents,
  deliveries,
  incidents,
  passes,
  memberships,
  posts,
} from "./schema.ts";
import { listed, now, telegram, type MembershipUpdate } from "./telegram.ts";

function present(member: MembershipUpdate["new_chat_member"]) {
  if (member.status === "restricted") return member.is_member === true;
  return ["creator", "administrator", "member"].includes(member.status);
}

export async function trackMember(
  env: Env,
  change: MembershipUpdate,
  revision: number,
) {
  const { chat, date, new_chat_member: next } = change;
  if (
    !next.user ||
    next.user.is_bot ||
    present(next) === present(change.old_chat_member)
  )
    return;
  const member = next.user.id;
  const joined = present(next) ? date : null;
  const db = drizzle(env.DB);
  const record = db
    .insert(memberships)
    .values({ chat: chat.id, member, joined, changed: date, revision })
    .onConflictDoUpdate({
      target: [memberships.chat, memberships.member],
      set: { joined, changed: date, revision },
      setWhere: or(
        lt(memberships.changed, date),
        and(eq(memberships.changed, date), lt(memberships.revision, revision)),
      ),
    });
  if (joined !== null) {
    await record;
    return;
  }
  await db.batch([
    record,
    db.delete(consents).where(
      and(
        eq(consents.chat, chat.id),
        eq(consents.member, member),
        lte(consents.granted, date),
        exists(
          db
            .select({ member: memberships.member })
            .from(memberships)
            .where(
              and(
                eq(memberships.chat, chat.id),
                eq(memberships.member, member),
                eq(memberships.revision, revision),
              ),
            ),
        ),
      ),
    ),
  ]);
}

export async function leave(env: Env, chat: number, revision: number) {
  const db = drizzle(env.DB);
  const record = and(
    eq(branches.chat, chat),
    eq(branches.revision, revision),
    eq(branches.membership, "leaving"),
  );
  const claimed = await db
    .update(branches)
    .set({ leave_after: now() + 20 })
    .where(and(record, lte(branches.leave_after, now())))
    .returning({ chat: branches.chat })
    .get();
  if (!claimed) return;
  await telegram(env, "leaveChat", { chat_id: chat });
  await db.update(branches).set({ membership: "left" }).where(record);
}

export async function membershipChanged(
  env: Env,
  change: MembershipUpdate,
  revision: number,
) {
  const { chat, from, date } = change;
  if (chat.type === "private") return;
  const joined = present(change.new_chat_member);
  // Promotions and demotions identify the actor changing permissions, not the inviter.
  if (joined === present(change.old_chat_member)) return;
  const allowed =
    joined &&
    ["group", "supergroup"].includes(chat.type) &&
    listed(env.ADMIN_IDS, from.id);
  const db = drizzle(env.DB);
  const status = allowed ? "active" : joined ? "leaving" : "left";
  const values: typeof branches.$inferInsert = {
    chat: chat.id,
    title: allowed ? (chat.title ?? "Judgment") : "",
    inviter: allowed ? from.id : null,
    membership: status,
    changed_at: date,
    revision,
    leave_after: 0,
    supergroup: +(chat.type === "supergroup"),
    ai: +allowed,
    rules: defaultRules(),
    version: revision,
    threshold: defaultThreshold,
    observe: 0,
  };
  const record = db
    .insert(branches)
    .values(values)
    .onConflictDoUpdate({
      target: branches.chat,
      set: values,
      setWhere: or(
        lt(branches.changed_at, date),
        and(eq(branches.changed_at, date), lt(branches.revision, revision)),
      ),
    });
  // A replayed exit must never clear a later admission's records.
  const left = exists(
    db
      .select({ chat: branches.chat })
      .from(branches)
      .where(
        and(
          eq(branches.chat, chat.id),
          eq(branches.revision, revision),
          ne(branches.membership, "active"),
        ),
      ),
  );
  if (allowed) await record;
  else
    await db.batch([
      record,
      db.delete(passes).where(and(eq(passes.chat, chat.id), left)),
      db.delete(consents).where(and(eq(consents.chat, chat.id), left)),
      db.delete(memberships).where(and(eq(memberships.chat, chat.id), left)),
      db.delete(posts).where(and(eq(posts.chat, chat.id), left)),
      db.delete(deliveries).where(and(eq(deliveries.chat, chat.id), left)),
      db.delete(incidents).where(and(eq(incidents.chat, chat.id), left)),
    ]);
  if (status === "leaving") await leave(env, chat.id, revision);
}
