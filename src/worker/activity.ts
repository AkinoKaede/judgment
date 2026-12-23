import type { Activity } from "../shared.ts";
import { and, count, eq, gte, lt, ne, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { incidents, memberships, posts } from "./schema.ts";
import { now } from "./telegram.ts";

export async function activityFor(
  env: Env,
  chat: number,
  member: number,
  message: number,
) {
  const db = drizzle(env.DB);
  const since = now() - 7 * 86400;
  const [membership, messages, outcomes] = await db.batch([
    db
      .select({ joined: memberships.joined })
      .from(memberships)
      .where(and(eq(memberships.chat, chat), eq(memberships.member, member))),
    db
      .select({
        total: count(),
        days: sql<number>`count(distinct ${posts.published} / 86400)`,
      })
      .from(posts)
      .where(
        and(
          eq(posts.chat, chat),
          eq(posts.member, member),
          gte(posts.published, since),
          lt(posts.message, message),
        ),
      ),
    db
      .select({
        flagged: sql<number>`count(*) filter (where ${incidents.status} in ('pending','purged'))`,
        manualDeletes: sql<number>`count(*) filter (where ${incidents.status}='deleted' and ${incidents.reviewed}=1)`,
        automaticDeletes: sql<number>`count(*) filter (where ${incidents.status}='deleted' and ${incidents.reviewed}=0)`,
        approvals: sql<number>`count(*) filter (where ${incidents.status}='allowed' and ${incidents.reviewed}=1)`,
      })
      .from(incidents)
      .where(
        and(
          eq(incidents.chat, chat),
          eq(incidents.member, member),
          gte(incidents.created, since),
          ne(incidents.message, message),
        ),
      ),
  ]);
  const { flagged, ...history } = outcomes[0];
  const activity: Activity = {
    joined: membership[0]?.joined ?? null,
    priorMessages: messages[0].total,
    ...history,
  };
  // Require activity across multiple days even when Telegram has no join date.
  const exempt =
    (activity.joined === null || activity.joined <= now() - 72 * 3600) &&
    activity.priorMessages >= 10 &&
    messages[0].days >= 3 &&
    activity.manualDeletes === 0 &&
    activity.automaticDeletes === 0 &&
    flagged === 0;
  return { activity, exempt };
}
