import { and, eq, isNull, lt, lte } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import {
  branches,
  budget,
  deliveries,
  incidents,
  passes,
  memberships,
  posts,
} from "./schema.ts";
import { isSanction } from "../shared.ts";
import { settings } from "./kuroko.ts";
import { leave, membershipChanged, trackMember } from "./membership.ts";
import { desk, patrol, resolve } from "./branch.ts";
import { checkpoint, startCheck } from "./checkpoint.ts";
import {
  Failure,
  groupAllowed,
  listed,
  identity,
  matches,
  now,
  requireAdmin,
  type Update,
} from "./telegram.ts";

const text = (value: unknown) => (typeof value === "string" ? value : "");

async function submit(request: Request, env: Env, path: string) {
  if (!env.BOT_TOKEN || !env.PUBLIC_ORIGIN) throw new Failure(503);
  if (path === "/api/telegram") {
    const header = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (
      !header ||
      !env.WEBHOOK_SECRET ||
      !(await matches(header, env.WEBHOOK_SECRET))
    )
      throw new Failure(403);
    const update = await request.json<Update>();
    if (update.my_chat_member) {
      await membershipChanged(env, update.my_chat_member, update.update_id);
      return { ok: true };
    }
    if (update.chat_member) {
      if (await groupAllowed(env, update.chat_member.chat.id))
        await trackMember(env, update.chat_member, update.update_id);
      return { ok: true };
    }
    const msg = update.edited_message ?? update.message;
    const join = update.chat_join_request;
    if (join && !(await groupAllowed(env, join.chat.id))) return { ok: true };
    if (
      msg &&
      (msg.chat.type === "private"
        ? !listed(env.ADMIN_IDS, msg.from?.id ?? 0)
        : !(await groupAllowed(env, msg.chat.id)))
    )
      return { ok: true };
    try {
      if (update.chat_join_request)
        await startCheck(env, update.chat_join_request, update.update_id);
      else if (msg) await patrol(env, msg, update.update_id);
    } catch (error) {
      // A stale Telegram request or lost permission cannot be repaired by webhook retries.
      if (!(error instanceof Failure && [403, 409].includes(error.status)))
        throw error;
    }
    return { ok: true };
  }
  if (path !== "/api/checkpoint" && path !== "/api/desk")
    throw new Failure(404);
  if (request.headers.get("origin") !== env.PUBLIC_ORIGIN)
    throw new Failure(403);
  if (Number(request.headers.get("content-length") ?? Infinity) > 16384)
    throw new Failure(413);
  const data = await request.json<Record<string, unknown>>();
  const auth = await identity(text(data.initData), env.BOT_TOKEN);
  const action = text(data.action);
  if (path === "/api/checkpoint") {
    if (!["open", "verify", "queue"].includes(action)) throw new Failure(400);
    return checkpoint(
      env,
      auth,
      text(data.ticket),
      action,
      text(data.token),
      data.consent === true,
      data.profile === true,
    );
  }
  const chat = Number(data.chat);
  const canRestrict = await requireAdmin(env, chat, auth.user.id);
  let unconfirmed = false;
  if (action === "allowed" || action === "deleted") {
    const sanction = data.sanction;
    if (sanction !== undefined) {
      if (
        !isSanction(sanction) ||
        action !== "deleted" ||
        typeof data.version !== "number"
      )
        throw new Failure(400);
      if (!canRestrict) throw new Failure(412);
    }
    unconfirmed = !(await resolve(
      env,
      chat,
      Number(data.message),
      Number(data.revision),
      action,
      sanction ? Number(data.version) : undefined,
      sanction,
    ));
  } else if (action === "settings") {
    await settings(env, chat, canRestrict, data);
  } else if (action !== "open") throw new Failure(400);
  return { ...(await desk(env, chat)), unconfirmed };
}

export default {
  async fetch(request, env) {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    try {
      return Response.json(
        await submit(request, env, new URL(request.url).pathname),
        {
          headers: { "Cache-Control": "no-store" },
        },
      );
    } catch (error) {
      const status =
        error instanceof Failure
          ? error.status
          : error instanceof SyntaxError
            ? 400
            : 503;
      if (status >= 500) console.error({ event: "branch_error", status });
      return Response.json({ ok: false }, { status });
    }
  },
  async scheduled(_event, env) {
    const t = now();
    const db = drizzle(env.DB);
    const due = await db
      .select({ chat: branches.chat, revision: branches.revision })
      .from(branches)
      .where(
        and(eq(branches.membership, "leaving"), lte(branches.leave_after, t)),
      )
      .limit(10);
    for (const row of due) {
      try {
        await leave(env, row.chat, row.revision);
      } catch {
        console.warn({ event: "leave_pending" });
      }
    }
    await db.batch([
      db
        .delete(branches)
        .where(
          and(
            eq(branches.membership, "left"),
            lt(branches.changed_at, t - 2 * 86400),
          ),
        ),
      db.delete(passes).where(lt(passes.created, t - 600)),
      db
        .delete(memberships)
        .where(
          and(
            isNull(memberships.joined),
            lt(memberships.changed, t - 7 * 86400),
          ),
        ),
      db.delete(posts).where(lt(posts.published, t - 7 * 86400)),
      db.delete(deliveries).where(lt(deliveries.published, t - 120)),
      db.delete(incidents).where(lt(incidents.created, t - 7 * 86400)),
      db.delete(budget).where(lt(budget.day, Math.floor(t / 86400) - 1)),
    ]);
  },
} satisfies ExportedHandler<Env>;
