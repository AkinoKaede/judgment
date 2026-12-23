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
import { isBulkAction, isSanction } from "../shared.ts";
import { deleteAll, settings } from "./kuroko.ts";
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

export { Conversation } from "./conversation.ts";

const text = (value: unknown) => (typeof value === "string" ? value : "");

// Earlier Mini Apps sent a member action alongside the message decision.
function deskAction(action: string, sanction: unknown) {
  if (sanction === undefined) {
    if (action === "deleted") return "delete";
    if (
      action === "open" ||
      action === "settings" ||
      action === "allowed" ||
      action === "delete" ||
      action === "delete_all" ||
      isSanction(action)
    )
      return action;
    throw new Failure(400);
  }
  if (action !== "deleted" && action !== "delete_all") throw new Failure(400);
  if (
    action === "delete_all" &&
    sanction !== "eject" &&
    !isBulkAction(sanction)
  )
    throw new Failure(400);
  switch (sanction) {
    case "mute1h":
      return "delete_and_mute_1h";
    case "mute24h":
      return "delete_and_mute_24h";
    case "eject":
      return "delete_all_and_eject";
    case "ban":
      return "delete_all_and_ban";
    default:
      if (!isSanction(sanction)) throw new Failure(400);
      return sanction;
  }
}

async function submit(
  request: Request,
  env: Env,
  path: string,
  ctx: ExecutionContext,
) {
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
      msg.chat.type !== "private" &&
      !(await groupAllowed(env, msg.chat.id))
    )
      return { ok: true };
    if (
      msg?.chat.type === "private" &&
      !listed(env.ADMIN_IDS, msg.from?.id ?? 0) &&
      !/^\/start\s+desk_\d+$/.test(msg.text?.trim() ?? "")
    )
      return { ok: true };
    try {
      if (update.chat_join_request)
        await startCheck(env, update.chat_join_request, update.update_id);
      else if (msg)
        await patrol(env, msg, update.update_id, ctx.exports.Conversation);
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
  if (path === "/api/checkpoint") {
    const action = text(data.action);
    if (!["open", "verify", "queue"].includes(action)) throw new Failure(400);
    return checkpoint(env, auth, text(data.ticket), action, text(data.token));
  }
  const chat = Number(data.chat);
  const canRestrict = await requireAdmin(env, chat, auth.user.id);
  const action = deskAction(text(data.action), data.sanction);
  if (isSanction(action) && !canRestrict) throw new Failure(412);
  let unconfirmed = false;
  let emptyPurge = false;
  if (isBulkAction(action)) {
    if (
      !Number.isSafeInteger(data.message) ||
      !Number.isSafeInteger(data.revision) ||
      !Number.isSafeInteger(data.version)
    )
      throw new Failure(400);
    const result = await deleteAll(
      env,
      chat,
      Number(data.message),
      Number(data.revision),
      Number(data.version),
      action,
    );
    emptyPurge = result === "empty";
    unconfirmed = result === "unconfirmed";
  } else if (action === "settings") {
    await settings(env, chat, canRestrict, data);
  } else if (action !== "open") {
    const sanction = isSanction(action) ? action : undefined;
    if (sanction && !Number.isSafeInteger(data.version)) throw new Failure(400);
    unconfirmed = !(await resolve(
      env,
      chat,
      Number(data.message),
      Number(data.revision),
      action === "allowed" ? "allowed" : "deleted",
      sanction ? Number(data.version) : undefined,
      sanction,
    ));
  }
  return { ...(await desk(env, chat, canRestrict)), unconfirmed, emptyPurge };
}

export default {
  async fetch(request, env, ctx) {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    try {
      return Response.json(
        await submit(request, env, new URL(request.url).pathname, ctx),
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
