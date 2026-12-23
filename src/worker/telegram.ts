import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { branches } from "./schema.ts";

export interface User {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  is_bot?: boolean;
}
interface Chat {
  id: number;
  type: string;
  title?: string;
}
interface Entity {
  type: string;
  url?: string;
  offset: number;
  length: number;
}
export interface Picture {
  file_id: string;
  file_unique_id: string;
  width: number;
  height: number;
  file_size?: number;
}
interface Sticker extends Picture {
  is_animated: boolean;
  is_video: boolean;
  emoji?: string;
  thumbnail?: Picture;
}
export interface Message {
  chat: Chat;
  from?: User;
  sender_chat?: Chat;
  date: number;
  edit_date?: number;
  message_id: number;
  message_thread_id?: number;
  reply_to_message?: Message;
  quote?: { text: string };
  forum_topic_created?: { name: string };
  forum_topic_edited?: { name?: string };
  text?: string;
  caption?: string;
  entities?: Entity[];
  caption_entities?: Entity[];
  photo?: Picture[];
  sticker?: Sticker;
  rich_message?: { blocks: unknown[] };
}
export interface Join {
  chat: Chat;
  from: User;
  user_chat_id: number;
  query_id?: string;
  date: number;
}
interface Membership {
  user?: User;
  status: string;
  is_member?: boolean;
}
export interface MembershipUpdate {
  chat: Chat;
  from: User;
  date: number;
  old_chat_member: Membership;
  new_chat_member: Membership;
}
export interface Update {
  my_chat_member?: MembershipUpdate;
  chat_member?: MembershipUpdate;
  update_id: number;
  message?: Message;
  edited_message?: Message;
  chat_join_request?: Join;
}

export class Failure extends Error {
  status: number;
  constructor(status: number) {
    super("Request failed");
    this.status = status;
  }
}

export const now = () => Math.floor(Date.now() / 1000);

export async function telegram<T = boolean>(
  env: Env,
  method: string,
  body: object,
  timeoutMs = 5500,
): Promise<T> {
  const result = await fetch(
    `https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`,
    {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    },
  );
  const data = await result.json<{
    ok: boolean;
    result: T;
    description?: string;
  }>();
  if (!data.ok) {
    if (
      method === "deleteMessage" &&
      data.description?.includes("message to delete not found")
    ) {
      return data.result;
    }
    if (
      method === "leaveChat" &&
      /not a member|was kicked|chat not found/i.test(data.description ?? "")
    ) {
      return data.result;
    }
    console.warn({ event: "telegram_error", method, status: result.status });
    throw new Failure(
      result.status === 400 || result.status === 403 ? 409 : 503,
    );
  }
  return data.result;
}

export async function member(env: Env, chat: number, user: number) {
  return telegram<{
    status: string;
    is_member?: boolean;
    can_delete_messages?: boolean;
    can_restrict_members?: boolean;
  }>(env, "getChatMember", {
    chat_id: chat,
    user_id: user,
  });
}

export function listed(csv: string | undefined, id: number) {
  return (
    Number.isSafeInteger(id) &&
    id !== 0 &&
    !!csv?.split(",").some((item) => item.trim() === String(id))
  );
}

export async function groupAllowed(env: Env, chat: number) {
  if (!Number.isSafeInteger(chat) || chat >= 0) return false;
  const owner = await drizzle(env.DB)
    .select({ inviter: branches.inviter })
    .from(branches)
    .where(and(eq(branches.chat, chat), eq(branches.membership, "active")))
    .get();
  return !!owner?.inviter && listed(env.ADMIN_IDS, owner.inviter);
}

export async function requireAdmin(env: Env, chat: number, user: number) {
  if (!(await groupAllowed(env, chat))) throw new Failure(403);
  const m = await member(env, chat, user);
  if (
    m.status !== "creator" &&
    !(m.status === "administrator" && m.can_delete_messages)
  ) {
    throw new Failure(403);
  }
  return m.status === "creator" || m.can_restrict_members === true;
}

const encoder = new TextEncoder();
export async function digest(value: string) {
  return crypto.subtle.digest("SHA-256", encoder.encode(value));
}
export async function matches(left: string, right: string) {
  const [a, b] = await Promise.all([digest(left), digest(right)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

async function hmacKey(bytes: BufferSource) {
  return crypto.subtle.importKey(
    "raw",
    bytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

// WebAppData uses a different HMAC key derivation from the Telegram Login Widget.
export async function identity(raw: string, token: string) {
  const data = new URLSearchParams(raw);
  const hash = data.get("hash") ?? "";
  const date = Number(data.get("auth_date"));
  if (
    !/^[\da-f]{64}$/.test(hash) ||
    !Number.isInteger(date) ||
    date < now() - 900 ||
    date > now() + 30
  ) {
    throw new Failure(401);
  }
  data.delete("hash");
  data.sort();
  const check = Array.from(data, ([k, v]) => k + "=" + v).join("\n");
  const secret = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(encoder.encode("WebAppData")),
    encoder.encode(token),
  );
  const sig = Uint8Array.from(hash.match(/../g)!, (byte) => parseInt(byte, 16));
  if (
    !(await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret),
      sig,
      encoder.encode(check),
    ))
  )
    throw new Failure(401);
  const user = JSON.parse(data.get("user") ?? "null") as User | null;
  if (!user || !Number.isSafeInteger(user.id)) throw new Failure(401);
  return {
    user,
    chat: (JSON.parse(data.get("chat") ?? "null") as Chat | null)?.id,
    query: data.get("chat_join_request_query_id"),
  };
}
