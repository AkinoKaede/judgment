import { botCopy, localeFor } from "../shared.ts";
import {
  Failure,
  listed,
  now,
  telegram,
  type Join,
  type identity,
} from "./telegram.ts";

import { and, eq, gt, inArray, lt, or, getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { passes, branches, consents } from "./schema.ts";

export async function startCheck(env: Env, join: Join, update: number) {
  const chat = join.chat.id;
  const query = join.query_id ?? null;
  const age = now() - join.date;
  if (
    age >= (query ? 9 : 290) ||
    !env.TURNSTILE_SITE_KEY ||
    !env.TURNSTILE_SECRET
  ) {
    if (query)
      await telegram(env, "answerChatJoinRequestQuery", {
        chat_join_request_query_id: query,
        result: "queue",
      });
    return;
  }
  const db = drizzle(env.DB);
  const values = {
    ticket: crypto.randomUUID(),
    chat,
    applicant: join.from.id,
    query_id: query,
    update_id: update,
    created: join.date,
  };
  const pass =
    (await db
      .insert(passes)
      .values(values)
      .onConflictDoUpdate({
        target: [passes.chat, passes.applicant],
        set: { ...values, status: "waiting", lease: 0 },
        setWhere: or(
          lt(passes.created, join.date),
          and(eq(passes.created, join.date), lt(passes.update_id, update)),
        ),
      })
      .returning({ ticket: passes.ticket })
      .get()) ??
    (await db
      .select({ ticket: passes.ticket })
      .from(passes)
      .where(and(eq(passes.update_id, update), eq(passes.status, "waiting")))
      .get());
  if (!pass) return;
  const url = env.PUBLIC_ORIGIN + "/?ticket=" + pass.ticket;
  if (query) {
    await telegram(env, "sendChatJoinRequestWebApp", {
      chat_join_request_query_id: query,
      web_app_url: url,
    });
  } else {
    const t = botCopy[localeFor(join.from.language_code)];
    await telegram(env, "sendMessage", {
      chat_id: join.user_chat_id,
      text: t.check + "\n" + join.chat.title,
      reply_markup: {
        inline_keyboard: [[{ text: t.verify, web_app: { url } }]],
      },
    });
  }
  await db
    .update(passes)
    .set({ status: "sent" })
    .where(and(eq(passes.ticket, pass.ticket), eq(passes.status, "waiting")));
}

async function verify(env: Env, pass: { ticket: string }, token: string) {
  if (typeof token !== "string" || token.length > 2048 || !token)
    throw new Failure(422);
  const response = await fetch(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    {
      method: "POST",
      body: new URLSearchParams({
        secret: env.TURNSTILE_SECRET,
        response: token,
      }),
      signal: AbortSignal.timeout(5000),
    },
  );
  if (!response.ok) throw new Failure(503);
  const result = await response.json<{
    success: boolean;
    hostname: string;
    action: string;
    cdata: string;
  }>();
  if (
    !result.success ||
    result.action !== "join" ||
    result.cdata !== pass.ticket ||
    result.hostname !== new URL(env.PUBLIC_ORIGIN).hostname
  )
    throw new Failure(422);
}

export async function checkpoint(
  env: Env,
  auth: Awaited<ReturnType<typeof identity>>,
  ticket: string,
  action: string,
  token: string,
  consent: boolean,
  profile: boolean,
) {
  const db = drizzle(env.DB);
  const pass = await db
    .select({
      ...getTableColumns(passes),
      title: branches.title,
      ai: branches.ai,
      inviter: branches.inviter,
    })
    .from(passes)
    .innerJoin(branches, eq(branches.chat, passes.chat))
    .where(
      and(
        eq(branches.membership, "active"),
        eq(passes.ticket, ticket),
        eq(passes.applicant, auth.user.id),
        gt(passes.created, now() - 300),
      ),
    )
    .get();
  if (
    !pass ||
    !pass.inviter ||
    !listed(env.ADMIN_IDS, pass.inviter) ||
    pass.query_id !== auth.query ||
    (pass.query_id && pass.chat !== auth.chat)
  )
    throw new Failure(410);
  if (pass.status === "approved" || pass.status === "queued")
    return { status: pass.status };
  if (action === "open")
    return {
      status: "ready",
      title: pass.title,
      sitekey: env.TURNSTILE_SITE_KEY,
      ai: pass.ai,
    };
  const queue = action === "queue" && !!pass.query_id;
  if (!queue) await verify(env, pass, token);
  const lease = now() + 15;
  const acquired = await db
    .update(passes)
    .set({ lease })
    .where(
      and(
        eq(passes.ticket, ticket),
        lt(passes.lease, now()),
        inArray(passes.status, ["sent", "waiting"]),
        gt(passes.created, now() - 300),
      ),
    )
    .returning({ ticket: passes.ticket })
    .get();
  const owned = and(eq(passes.ticket, ticket), eq(passes.lease, lease));
  if (!acquired) throw new Failure(409);
  try {
    if (pass.query_id) {
      await telegram(env, "answerChatJoinRequestQuery", {
        chat_join_request_query_id: pass.query_id,
        result: queue ? "queue" : "approve",
      });
    } else {
      await telegram(env, "approveChatJoinRequest", {
        chat_id: pass.chat,
        user_id: pass.applicant,
      });
    }
  } catch (error) {
    await db.update(passes).set({ lease: 0 }).where(owned);
    throw error;
  }
  const status = queue ? "queued" : "approved";
  const save = pass.ai && consent && !queue;
  const scope = { profile: Number(profile), granted: now() };
  await db.batch([
    db.update(passes).set({ status }).where(owned),
    save
      ? db
          .insert(consents)
          .values({ chat: pass.chat, member: pass.applicant, ...scope })
          .onConflictDoUpdate({
            target: [consents.chat, consents.member],
            set: scope,
          })
      : db
          .delete(consents)
          .where(
            and(
              eq(consents.chat, pass.chat),
              eq(consents.member, pass.applicant),
            ),
          ),
  ]);
  return { status };
}
