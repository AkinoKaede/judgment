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
): Promise<Activity> {
  const db = drizzle(env.DB);
  const since = now() - 7 * 86400;
  const [membership, messages, outcomes] = await db.batch([
    db
      .select({ joined: memberships.joined })
      .from(memberships)
      .where(and(eq(memberships.chat, chat), eq(memberships.member, member))),
    db
      .select({ total: count() })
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
  return {
    joined: membership[0]?.joined ?? null,
    priorMessages: messages[0].total,
    ...outcomes[0],
  };
}
