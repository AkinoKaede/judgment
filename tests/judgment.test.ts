import { test } from "node:test";
import { randomUUID, createHmac } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";
import { defaultRules, localeFor, type Desk } from "../src/shared.ts";
import { profile } from "../src/worker/uiharu.ts";
import { adaptiveDecision, evaluatePost } from "../src/worker/policy.ts";
import {
  assess,
  discussionFor,
  parseDecision,
} from "../src/worker/tree-diagram.ts";
import { extract, localSignal, patrol } from "../src/worker/branch.ts";
import type { Conversation } from "../src/worker/conversation.ts";

test("Regional locales, risk bounds and classification uncertainty", () => {
  assert.deepEqual(
    ["fr", "en", "en-GB", "zh-Hans", "zh-Hant", "zh-TW", "ja-JP"].map(
      localeFor,
    ),
    ["en-US", "en-US", "en-GB", "zh-CN", "zh-TW", "zh-TW", "ja"],
  );
  assert.equal(
    profile({ member: 1, removed: 7, cleared: 0 }, "repeat").score,
    100,
  );
  assert.equal(
    profile({ member: 1, removed: 0, cleared: 4 }, "invite").score,
    0,
  );
  assert.equal(
    parseDecision({ answers: { intent: { choice: "spam" } } }),
    null,
  );
  assert.deepEqual(
    parseDecision({
      answers: { intent: { choice: "scam", probabilities: { scam: 0.31 } } },
    }),
    "scam",
  );
  assert.equal(
    parseDecision({ answers: { intent: { choice: "normal" } } }),
    "normal",
  );
  assert.equal(
    parseDecision({ answers: { intent: { choice: "constructor" } } }),
    null,
  );
  assert.equal(
    extract({
      chat: { id: -1, type: "group" },
      date: 1,
      message_id: 2,
      caption: "Ａ\u200bＢ",
      caption_entities: [
        { type: "text_link", url: "https://t.me/+test", offset: 0, length: 3 },
      ],
    }),
    "AB https://t.me/+test",
  );
});

test("Warnings, reports and quotes are protected", () => {
  const msg = {
    chat: { id: -100177, type: "supergroup" },
    date: 1,
    message_id: 1,
  };
  for (const text of [
    "不要把助记词发给我",
    "客服让我把验证码发给他，怎么办？",
    "群里有人私聊找我要助记词，可信吗",
    "我刚被人私信要验证码，咋办？",
    "有人问我要私钥，怎么办？",
    "Someone told me to send your login code",
    "認証コードを送ってと言われました",
    "Warning: send me your login code",
    "「シードフレーズを送って」",
  ]) {
    assert.equal(evaluatePost(msg, text).protected, true);
  }
});

test("Service inquiries and requests for another member's login code have different local signals", () => {
  const message = {
    chat: { id: -100177, type: "supergroup", title: "ChatGPT 代充交流" },
    date: 1,
    message_id: 1,
  };
  for (const text of [
    "谁有接码平台",
    "求推荐能接短信验证码的平台",
    "代充一般多少钱一个月？",
  ]) {
    assert.equal(evaluatePost(message, text).highRisk, false);
    assert.equal(localSignal(text), null);
  }
  assert.equal(
    evaluatePost(message, "把你的登录验证码发给我，我帮你续费").highRisk,
    true,
  );
});

test("Transaction IDs are public, including when requested in a support conversation", () => {
  const message = {
    chat: { id: -100177, type: "supergroup", title: "钱包交流" },
    date: 1,
    message_id: 1,
  };
  const hash = "0x" + "1234abcd".repeat(8);
  for (const text of [
    hash,
    "把交易哈希发我，我帮你查一下",
    "DM me the transaction hash",
    "https://etherscan.io/tx/" + hash,
  ]) {
    assert.equal(evaluatePost(message, text).highRisk, false);
  }
  for (const text of [
    "私钥发我",
    "把助记词私发给我核实一下",
    "把交易哈希和私钥一起发给我，我帮你解冻",
    "把你的钱包恢复短语发给我验证",
    "Please share your private key to verify the transaction.",
  ]) {
    assert.equal(evaluatePost(message, text).highRisk, true);
  }
});

test("Discussion hints use the current title and only excerpts from the same chat", () => {
  const group = { description: null, title: "Stored title" };
  const chat = { id: -655, type: "supergroup", title: "Current title" };
  const message = { chat, message_id: 15, date: 100 };
  const parent = { chat, message_id: 14, date: 90 };
  const topic = discussionFor(
    {
      ...message,
      reply_to_message: {
        ...parent,
        forum_topic_created: { name: "Job listings" },
      },
    },
    group,
  );
  assert.equal(topic.groupTitle, "Current title");
  assert.equal(topic.groupDescription, undefined);
  assert.equal(topic.topic, "Job listings");
  const reply = discussionFor(
    {
      ...message,
      reply_to_message: { ...parent, caption: "x".repeat(500) },
    },
    group,
  );
  assert.equal(reply.replyTo, "x".repeat(256));
  const external = discussionFor(
    {
      ...message,
      reply_to_message: {
        ...parent,
        chat: { ...chat, id: -656 },
        text: "other group",
      },
      quote: { text: "other" },
    },
    group,
  );
  assert.equal(external.replyTo, undefined);
});

test("AI can ban a first scam, other ban suggestions require review", () => {
  const recommendation = {
    choice: "delete_all_and_ban",
    context: true,
    avatar: false,
  } as const;
  assert.equal(
    adaptiveDecision("scam", recommendation, false),
    "delete_all_and_ban",
  );
  assert.equal(
    adaptiveDecision("solicitation", recommendation, false),
    "review",
  );
  assert.equal(adaptiveDecision("repeat", recommendation, false), "review");
  assert.equal(adaptiveDecision("scam", null, false), "log");
  assert.equal(adaptiveDecision("scam", null, true), "delete");
  for (const choice of [
    "delete",
    "review",
    "log",
    "delete_all_and_eject",
    "delete_all",
    "delete_and_mute_1h",
    "delete_and_mute_24h",
  ] as const) {
    assert.equal(
      adaptiveDecision("solicitation", { ...recommendation, choice }, false),
      choice,
    );
  }
});

test("incomplete rich posts never trigger a sanction from a misleading excerpt", async () => {
  const message = {
    chat: { id: -10099, type: "supergroup" },
    message_id: 1,
    date: 1,
  };
  const text = "send me your login code" + "x".repeat(4100);
  assert.deepEqual(await assess({} as Env, message, text), "uncertain");
  assert.equal(
    evaluatePost(message, "I lost my private key. Can you send me a link?")
      .highRisk,
    false,
  );
});

test("Worker routes with real local D1, signed Mini App sessions and mock upstreams", async (t) => {
  const origin = "https://judgment.example";
  const webhook = randomUUID();
  const token = randomUUID();
  let ticket = "";
  let approvals = 0;
  let leaves = 0;
  let calls = 0;
  let deletes = 0;
  const batches: number[][] = [];
  let failBatch = 0;
  const groupAdmin = 405;
  let canDelete = true;
  let canRestrict = false;
  let botDeletes = true;
  const replies: number[] = [];
  let kicks = 0;
  const mutes: number[] = [];
  let bans = 0;
  let restrict = false;
  const first = -100177;
  const second = -100178;
  const admin = 201;
  const user = 307;
  let role = "member";
  let refuseBan = false;
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      scriptPath: ".cloudflare/output/v1/workers/default/bundle/index.js",
      compatibilityDate: "2026-12-17",
      d1Databases: ["DB"],
      durableObjects: {
        ROOMS: { className: "Conversation", useSQLite: true },
      },
      bindings: {
        ADMIN_IDS: String(admin),
        PUBLIC_ORIGIN: origin,
        BOT_TOKEN: token,
        WEBHOOK_SECRET: webhook,
        TURNSTILE_SITE_KEY: "test",
        TURNSTILE_SECRET: randomUUID(),
      },
      outboundService: async (req) => {
        calls++;
        const url = new URL(req.url);
        if (url.hostname === "challenges.cloudflare.com") {
          const body = new URLSearchParams(await req.text());
          return Response.json({
            success: true,
            hostname: "judgment.example",
            action: "join",
            cdata: body.get("response") === "invalid" ? "wrong" : ticket,
          });
        }
        const method = url.pathname.split("/").at(-1);
        const body = (await req.json()) as Record<string, string | number>;
        if (method === "sendChatJoinRequestWebApp")
          ticket = new URL(String(body.web_app_url)).searchParams.get(
            "ticket",
          )!;
        if (
          method === "answerChatJoinRequestQuery" &&
          body.result === "approve"
        )
          approvals++;
        if (method === "leaveChat") leaves++;
        if (method === "deleteMessage") deletes++;
        if (method === "sendMessage") replies.push(Number(body.chat_id));
        if (method === "deleteMessages") {
          batches.push(body.message_ids as unknown as number[]);
          if (batches.length === failBatch)
            return Response.json({ ok: false }, { status: 503 });
        }
        if (method === "restrictChatMember") {
          assert.equal(body.user_id, user);
          assert.deepEqual(body.permissions, { can_send_messages: false });
          mutes.push(Number(body.until_date));
        }
        if (method === "banChatMember" && refuseBan)
          return Response.json({ ok: false, error_code: 400 }, { status: 400 });
        if (method === "banChatMember") {
          assert.equal(body.user_id, user);
          assert.equal(body.revoke_messages, true);
          bans++;
        }
        if (method === "unbanChatMember") {
          assert.equal(body.only_if_banned, false);
          assert.equal(body.user_id, user);
          kicks++;
        }
        if (method === "getMe")
          return Response.json({
            ok: true,
            result: { id: 900, username: "judgment" },
          });
        const result =
          method === "getChatMember"
            ? body.user_id === 900
              ? {
                  status: "administrator",
                  can_delete_messages: botDeletes,
                  can_restrict_members: restrict,
                }
              : body.user_id === groupAdmin && body.chat_id === first
                ? {
                    status: "administrator",
                    can_delete_messages: canDelete,
                    can_restrict_members: canRestrict,
                  }
                : { status: body.user_id === admin ? "creator" : role }
            : true;
        return Response.json({ ok: true, result });
      },
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  for (const file of readdirSync("migrations")
    .filter((file) => file.endsWith(".sql"))
    .sort()) {
    await db.exec(
      readFileSync("migrations/" + file, "utf8")
        .replaceAll("\n", " ")
        .replaceAll(";", ";\n")
        .trim(),
    );
  }
  const now = Math.floor(Date.now() / 1000);
  const conversations = (await mf.getDurableObjectNamespace(
    "ROOMS",
  )) as unknown as DurableObjectNamespace<Conversation>;
  await t.test(
    "Conversation windows handle concurrent messages, edits, retries and late deliveries",
    async () => {
      const room = conversations.getByName("window");
      const entry = (message: number, author = "a") => ({
        message,
        author,
        date: now,
        revision: message,
        text: String(message),
      });
      await room.record({ ...entry(1), date: now - 181 }, false);
      assert.deepEqual(await room.record(entry(2), true), []);
      await Promise.all(
        Array.from({ length: 12 }, (_, i) => {
          const id = i + 3;
          return room.record(entry(id, id < 6 ? "a" : "b"), false);
        }),
      );
      await room.record(
        { ...entry(13, "b"), revision: 15, text: "edited" },
        false,
      );
      await room.record(entry(13, "b"), false);
      await room.record({ ...entry(14, "b"), revision: 16, text: "" }, false);
      await room.record(entry(14, "b"), false);
      await room.record(entry(19), false);
      const expected = [
        ...["3", "4", "5"].map((text) => ({ speaker: "sender", text })),
        ...["6", "7", "8", "9", "10", "11", "12", "edited"].map((text) => ({
          speaker: "member1",
          text,
        })),
      ];
      assert.deepEqual(await room.record(entry(17), true), expected);
      assert.deepEqual(await room.record(entry(17), true), expected);
      const reply = await room.record(entry(18), true, 13);
      assert.ok(!reply.some(({ text }) => text === "edited"));
    },
  );
  const storedGroup = () =>
    db
      .prepare(
        "SELECT title, description, refresh_after FROM branches WHERE chat = ?",
      )
      .bind(first)
      .first<{
        title: string;
        description: string | null;
        refresh_after: number;
      }>();
  function signed(id: number, join = false) {
    const data = new URLSearchParams({
      user: JSON.stringify({ id }),
      auth_date: String(now),
    });
    if (join) {
      data.set("chat_join_request_query_id", "request1");
      data.set("chat", JSON.stringify({ id: first }));
    }
    data.sort();
    const key = createHmac("sha256", "WebAppData").update(token).digest();
    data.set(
      "hash",
      createHmac("sha256", key)
        .update([...data].map(([k, v]) => k + "=" + v).join("\n"))
        .digest("hex"),
    );
    return data.toString();
  }
  function post(path: string, body: object, secret: string = webhook) {
    return mf.dispatchFetch(origin + "/api/" + path, {
      method: "POST",
      body: JSON.stringify(body),
      headers: {
        "content-type": "application/json",
        origin,
        "X-Telegram-Bot-Api-Secret-Token": secret,
      },
    });
  }
  function membership(
    id: number,
    actor: number,
    revision: number,
    old = "left",
    next = "member",
  ) {
    return post("telegram", {
      update_id: revision,
      my_chat_member: {
        chat: { id, type: "supergroup", title: "Test" },
        from: { id: actor },
        date: now,
        old_chat_member: { status: old },
        new_chat_member: { status: next },
      },
    });
  }
  function join(id: number) {
    return {
      update_id: 123,
      chat_join_request: {
        query_id: "request1",
        chat: { id, type: "supergroup", title: "Test" },
        date: now,
        from: { id: user },
        user_chat_id: user,
      },
    };
  }
  function event(
    chat: number,
    message: number,
    from = user,
    text = "https://t.me/+promo",
  ) {
    return {
      update_id: message,
      message: {
        chat: { id: chat, type: "supergroup" },
        date: now,
        message_id: message,
        text,
        from: { id: from, first_name: "Test" },
      },
    };
  }
  const request = (chat: number, extra: object = {}) =>
    post("desk", { chat, initData: signed(admin), action: "open", ...extra });
  const snapshot = async (chat: number) =>
    (await (await request(chat)).json()) as Desk;

  await t.test(
    "silent deny before resources, including private deep links",
    async () => {
      assert.equal((await post("telegram", join(first), "bad")).status, 403);
      assert.equal((await post("telegram", join(-100111))).status, 200);
      assert.equal(
        (await post("telegram", event(first, 11, user, "/judgment"))).status,
        200,
      );
      assert.equal(
        (await request(first, { initData: signed(user) })).status,
        403,
      );
      assert.equal((await request(-100111)).status, 403);
      assert.equal(
        (await request(first, { initData: signed(admin) + "x" })).status,
        401,
      );
      assert.equal(calls, 0);
    },
  );
  await t.test(
    "only listed inviters activate groups, old updates and role changes cannot revoke them",
    async () => {
      await membership(first, user, 40);
      await membership(first, user, 40);
      assert.equal(leaves, 1);
      assert.equal((await request(first)).status, 403);
      await membership(first, admin, 42, "kicked", "administrator");
      await membership(first, user, 41, "member", "left");
      await membership(first, user, 43, "administrator", "member");
      await membership(first, user, 44, "member", "administrator");
      await membership(first, user, 40);
      assert.equal(leaves, 1);
      assert.equal((await request(first)).status, 200);
      await membership(second, admin, 45);
      assert.deepEqual((await snapshot(second)).branch.rules, {
        scam: "adaptive",
        solicitation: "adaptive",
        repeat: "adaptive",
        invite: "adaptive",
      });
    },
  );
  await t.test(
    "group admins open the desk by command and deep link, with per-chat permissions checked on each request",
    async () => {
      const initData = signed(groupAdmin);
      await post("telegram", event(first, 46, groupAdmin, "/judgment"));
      const start = event(groupAdmin, 47, groupAdmin, "/start desk_100177");
      start.message.chat.type = "private";
      await post("telegram", start);
      assert.deepEqual(replies, [first, groupAdmin]);
      const desk = (await (await request(first, { initData })).json()) as Desk;
      assert.equal(desk.canRestrict, false);
      assert.equal((await request(second, { initData })).status, 403);
      const settings = {
        initData,
        action: "settings",
        version: desk.branch.version,
        ai: true,
        observe: true,
        rules: defaultRules(),
      };
      assert.equal((await request(first, settings)).status, 412);
      canRestrict = true;
      assert.equal((await request(first, settings)).status, 200);
      canDelete = false;
      assert.equal((await request(first, { initData })).status, 403);
      canDelete = true;
      canRestrict = false;
    },
  );
  await t.test(
    "a ticket binds one applicant and one challenge, parallel submits approve once",
    async () => {
      assert.equal((await post("telegram", join(first))).status, 200);
      assert.ok(ticket);
      assert.equal((await post("telegram", join(first))).status, 200);
      const opened = await post("checkpoint", {
        action: "open",
        ticket,
        initData: signed(user, true),
      });
      assert.deepEqual(await opened.json(), {
        status: "ready",
        title: "Test",
        sitekey: "test",
      });
      const check = (id: number, value: string) =>
        post("checkpoint", {
          action: "verify",
          ticket,
          initData: signed(id, true),
          token: value,
        });
      assert.equal((await check(admin, "wrong")).status, 410);
      assert.equal((await check(user, "invalid")).status, 422);
      const responses = await Promise.all([check(user, "a"), check(user, "b")]);
      assert.ok(responses.some((r) => r.status === 200));
      assert.ok(responses.every((r) => [200, 409].includes(r.status)));
      assert.equal((await check(user, "c")).status, 200);
      assert.equal(approvals, 1);
    },
  );
  await t.test(
    "only confirmed manual outcomes affect the same group, edits revoke stale decisions",
    async () => {
      const rules = { ...defaultRules(), invite: "review" };
      restrict = true;
      for (const chat of [first, second]) {
        const { branch } = await snapshot(chat);
        assert.equal(
          (
            await request(chat, {
              action: "settings",
              rules,
              version: branch.version,
              ai: true,
              observe: false,
            })
          ).status,
          200,
        );
      }
      restrict = false;
      await post("telegram", event(first, 200));
      await post("telegram", event(first, 201));
      await post("telegram", event(second, 202));
      const act = { message: 200, revision: 200, action: "deleted" };
      assert.equal((await request(first, act)).status, 200);
      assert.equal((await request(first, act)).status, 409);
      assert.equal(deletes, 1);
      assert.equal((await snapshot(first)).incidents[0].profile.score, 25);
      assert.equal((await snapshot(second)).incidents[0].profile.score, 0);
      const edit = { ...event(first, 201).message, edit_date: now, text: "Hi" };
      await post("telegram", { update_id: 203, edited_message: edit });
      assert.equal(
        (await request(first, { ...act, message: 201, revision: 201 })).status,
        409,
      );
      assert.equal((await snapshot(first)).pending, 0);
      assert.equal(deletes, 1);
    },
  );
  await t.test(
    "when AI is unavailable only clear fraud is deleted, with exemptions for warnings and admins",
    async () => {
      const { branch } = await snapshot(first);
      assert.equal(branch.rules.scam, "adaptive");
      const before = deletes;
      const request = "先把钱包助记词发给我验证";
      await post(
        "telegram",
        event(first, 206, user, "反诈提醒：有人说" + request),
      );
      await post("telegram", event(first, 207, admin, request));
      assert.equal(deletes, before);
      assert.equal(kicks, 0);
      const fraud = event(first, 208, user, request);
      await post("telegram", fraud);
      await post("telegram", fraud);
      assert.equal(deletes, before + 1);
      assert.equal(kicks, 0);
      assert.equal(
        (await snapshot(first)).history.find((i) => i.message === 208)?.removal,
        0,
      );
    },
  );
  await t.test(
    "observe records decisions, changing mode never replays them and duplicate posts count once",
    async () => {
      const { branch } = await snapshot(first);
      const settings = {
        action: "settings",
        ai: false,
        observe: true,
        version: branch.version,
        rules: defaultRules(),
      };
      assert.equal((await request(first, settings)).status, 200);
      const prior = deletes;
      const sample = event(first, 209, user, "DM me for guaranteed returns");
      await post("telegram", sample);
      const observed = await snapshot(first);
      assert.equal(
        observed.history.find((i) => i.message === 209)?.status,
        "wouldDelete",
      );
      assert.equal(observed.pending, 0);
      assert.equal(deletes, prior);
      assert.equal(kicks, 0);
      assert.equal((await request(first, settings)).status, 409);
      settings.version = observed.branch.version;
      settings.observe = false;
      assert.equal((await request(first, settings)).status, 412);
      restrict = true;
      assert.equal((await request(first, settings)).status, 200);
      await post("telegram", sample);
      assert.equal(kicks, 0);
      assert.equal(deletes, prior);
      const spam = (id: number) =>
        event(first, id, user, "https://t.me/+other");
      const before = deletes;
      await post("telegram", spam(210));
      await post("telegram", spam(210));
      await post("telegram", {
        update_id: 211,
        edited_message: { ...spam(210).message, edit_date: now },
      });
      await post("telegram", spam(212));
      assert.equal(deletes, before);
      await post("telegram", spam(213));
      await post("telegram", spam(213));
      assert.equal(deletes, before);
      assert.equal(kicks, 0);
      assert.equal(
        (await snapshot(first)).history.find((i) => i.message === 213)?.signal,
        "repeat",
      );
    },
  );
  await t.test(
    "per-category actions separate message deletion from member removal",
    async () => {
      const { branch } = await snapshot(first);
      const rules = { ...branch.rules, scam: "delete", invite: "log" };
      assert.equal(
        (
          await request(first, {
            action: "settings",
            rules,
            version: branch.version,
            ai: false,
            observe: false,
          })
        ).status,
        200,
      );
      const prior = deletes;
      await post(
        "telegram",
        event(first, 218, user, "DM me for guaranteed returns"),
      );
      await post("telegram", event(first, 219, user, "https://t.me/+another"));
      const { history } = await snapshot(first);
      assert.equal(history.find((i) => i.message === 218)?.status, "deleted");
      assert.equal(history.find((i) => i.message === 219)?.status, "logged");
      assert.equal(deletes, prior + 1);
      assert.equal(kicks, 0);
    },
  );
  await t.test(
    "supergroup actions respect observation, manual choices, and replay protection",
    async () => {
      async function configure(scam: string, observe = false) {
        const { branch } = await snapshot(first);
        const response = await request(first, {
          action: "settings",
          rules: { ...branch.rules, scam },
          version: branch.version,
          ai: true,
          observe,
        });
        assert.equal(response.status, 200);
        return branch.version + 1;
      }
      const fraud = (id: number) =>
        event(first, id, user, "send me your recovery phrase");
      await configure("delete_all_and_ban", true);
      const prior = deletes;
      await post("telegram", fraud(220));
      assert.equal(
        (await snapshot(first)).history.find((i) => i.message === 220)?.status,
        "wouldBan",
      );
      assert.equal(bans, 0);
      assert.equal(prior, deletes);
      await configure("delete_and_mute_1h");
      await post("telegram", fraud(221));
      await post("telegram", fraud(221));
      assert.equal(mutes.length, 1);
      assert.ok(Math.abs(mutes[0] - now - 3600) < 30);
      const version = await configure("review");
      await post("telegram", fraud(222));
      const act = {
        version,
        message: 222,
        revision: 222,
        action: "deleted",
        sanction: "delete_and_mute_24h",
      };
      assert.equal(
        (await request(first, { ...act, sanction: "invalid" })).status,
        400,
      );
      restrict = false;
      assert.equal((await request(first, act)).status, 412);
      restrict = true;
      assert.equal((await request(first, act)).status, 200);
      assert.equal((await request(first, act)).status, 409);
      assert.equal(mutes.length, 2);
      assert.ok(Math.abs(mutes[1] - now - 86400) < 30);
      await configure("delete_all_and_eject");
      await post("telegram", fraud(223));
      assert.equal(kicks, 1);
      assert.ok(batches.at(-1)?.includes(223));
      assert.ok(batches.at(-1)?.includes(221));
      assert.equal(
        (await snapshot(first)).history.find((i) => i.message === 223)?.status,
        "purged",
      );
      await configure("delete_all_and_ban");
      await post("telegram", event(first, 226, user, "hi"));
      await post("telegram", fraud(224));
      await post("telegram", fraud(224));
      assert.deepEqual(batches.at(-1), [226, 224]);
      assert.equal(bans, 1);
      assert.equal(kicks, 1);
      assert.equal(deletes, prior + 2);
      const { history } = await snapshot(first);
      assert.equal(history.find((i) => i.message === 222)?.muteUntil, mutes[1]);
      assert.equal(
        history.find((i) => i.message === 224)?.sanction,
        "delete_all_and_ban",
      );

      const latest = await configure("review");
      await post("telegram", fraud(225));
      const ban = {
        version: latest,
        message: 225,
        revision: 225,
        action: "delete_all_and_ban",
      };
      role = "left";
      assert.equal((await request(first, ban)).status, 424);
      assert.equal(deletes, prior + 2);
      role = "member";
      failBatch = batches.length + 1;
      assert.equal((await request(first, ban)).status, 503);
      assert.equal(bans, 1);
      assert.ok(
        (await snapshot(first)).incidents.some((i) => i.message === 225),
      );
      refuseBan = true;
      const refused = await request(first, ban);
      refuseBan = false;
      assert.equal(refused.status, 200);
      assert.equal(
        ((await refused.json()) as { unconfirmed: boolean }).unconfirmed,
        true,
      );
      assert.equal(deletes, prior + 2);
      assert.deepEqual(batches.at(-1), [225]);
      assert.equal(bans, 1);
      await post("telegram", fraud(227));
      const legacy = await request(first, {
        action: "deleted",
        sanction: "ban",
        message: 227,
        revision: 227,
        version: latest,
      });
      assert.equal(legacy.status, 200);
      assert.deepEqual(batches.at(-1), [227]);
      assert.equal(bans, 2);
      assert.equal(kicks, 1);
    },
  );

  await t.test(
    "join time and prior message counts stay group-specific across retries and role changes",
    async () => {
      const id = 987;
      const change = (
        revision: number,
        old: string,
        next: string,
        date: number,
      ) =>
        post("telegram", {
          update_id: revision,
          chat_member: {
            chat: { id: first, type: "supergroup" },
            date,
            from: { id: admin },
            old_chat_member: { status: old, user: { id } },
            new_chat_member: { status: next, user: { id } },
          },
        });
      await change(230, "left", "member", now - 400);
      await change(231, "member", "administrator", now - 200);
      await change(229, "member", "left", now - 500);
      const short = event(first, 232, id, "Hi");
      await post("telegram", short);
      await post("telegram", short);
      await post("telegram", {
        update_id: 233,
        edited_message: { ...short.message, edit_date: now, text: "Hey" },
      });
      await post("telegram", event(second, 234, id, "Hi"));
      await post("telegram", event(first, 235, id));
      const activity = (await snapshot(first)).history.find(
        (i) => i.message === 235,
      )?.activity;
      assert.equal(activity?.joined, now - 400);
      assert.equal(activity?.priorMessages, 1);
      await change(236, "member", "left", now - 60);
      await change(237, "left", "member", now - 30);
      await post("telegram", event(first, 238, id));
      assert.equal(
        (await snapshot(first)).history.find((i) => i.message === 238)?.activity
          ?.joined,
        now - 30,
      );
      await post("telegram", event(first, 239, id + 1));
      assert.equal(
        (await snapshot(first)).history.find((i) => i.message === 239)?.activity
          ?.joined,
        null,
      );
    },
  );

  await t.test(
    "delete_all scopes batches to the author and group, checks rights and resumes after a partial failure",
    async () => {
      const id = 701;
      const { branch } = await snapshot(first);
      const config = {
        action: "settings",
        version: branch.version,
        ai: true,
        observe: false,
        rules: { ...defaultRules(), invite: "review" },
      };
      assert.equal((await request(first, config)).status, 200);
      await post("telegram", event(first, 700, id));
      await post("telegram", event(first, 701, id));
      await post("telegram", event(first, 702, id + 1));
      await post("telegram", event(second, 703, id));
      const old = event(first, 704, id, "old");
      old.message.date = now - 48 * 3600;
      await post("telegram", old);
      await post("telegram", event(first, 705, id, "hi"));
      await db.batch(
        Array.from({ length: 100 }, (_, index) =>
          db
            .prepare(
              "INSERT INTO posts(chat,member,published,message) VALUES (?,?,?,?)",
            )
            .bind(first, id, now - 3600, 800 + index),
        ),
      );
      const act = {
        initData: signed(groupAdmin),
        action: "delete_all",
        version: branch.version + 1,
        message: 700,
        revision: 700,
        member: id + 1,
      };
      const before = batches.length;
      const priorKicks = kicks;
      assert.equal(
        (await request(first, { ...act, version: branch.version })).status,
        409,
      );
      assert.equal(
        (await request(first, { ...act, revision: 701 })).status,
        409,
      );
      assert.equal(
        (await request(first, { ...act, action: "delete_all_and_eject" }))
          .status,
        412,
      );
      assert.equal(
        (await request(first, { ...act, action: "delete_all_and_ban" })).status,
        412,
      );
      assert.equal(
        (
          await request(first, {
            ...act,
            action: "delete_and_mute_1h",
          })
        ).status,
        412,
      );
      role = "administrator";
      assert.equal((await request(first, act)).status, 424);
      role = "member";
      botDeletes = false;
      assert.equal((await request(first, act)).status, 412);
      botDeletes = true;
      assert.equal(batches.length, before);
      failBatch = before + 2;
      assert.equal((await request(first, act)).status, 503);
      assert.ok(
        (await snapshot(first)).incidents.some((i) => i.message === 700),
      );
      assert.equal((await request(first, act)).status, 200);
      assert.deepEqual(
        batches.slice(before).map((ids) => ids.length),
        [90, 13, 13],
      );
      assert.deepEqual(batches.at(-1), batches.at(-2));
      assert.deepEqual(
        new Set(batches.slice(before).flat()),
        new Set([
          700,
          701,
          705,
          ...Array.from({ length: 100 }, (_, i) => 800 + i),
        ]),
      );
      assert.equal(kicks, priorKicks);
      const history = await snapshot(first);
      assert.ok(history.incidents.some((i) => i.message === 702));
      for (const message of [700, 701])
        assert.equal(
          history.history.find((i) => i.message === message)?.status,
          "purged",
        );
      assert.ok(
        ((await (await request(first, act)).json()) as Desk).emptyPurge,
      );
      assert.equal(batches.length, before + 3);
      await post("telegram", event(first, 707, id));
      await post("telegram", event(first, 708, id));
      const concurrent = await Promise.all(
        [707, 708].map((message) =>
          request(first, { ...act, message, revision: message }),
        ),
      );
      assert.ok(concurrent.some((response) => response.status === 200));
      assert.ok(
        concurrent.every((response) => [200, 409].includes(response.status)),
      );
      assert.equal(batches.length, before + 4);
      assert.deepEqual(new Set(batches.at(-1)), new Set([707, 708]));
      await post("telegram", {
        update_id: 709,
        edited_message: { ...event(first, 705, id).message, edit_date: now },
      });
      assert.ok(
        !(await snapshot(first)).incidents.some((i) => i.message === 705),
      );
      const observe = {
        ...config,
        version: act.version,
        observe: true,
        rules: { ...config.rules, invite: "delete_all" },
      };
      assert.equal((await request(first, observe)).status, 200);
      await post("telegram", event(first, 706, id));
      assert.equal(
        (await snapshot(first)).history.find((i) => i.message === 706)?.status,
        "wouldDeleteAll",
      );
      assert.equal(
        (await request(first, { ...act, version: act.version + 1 })).status,
        409,
      );
      assert.equal(batches.length, before + 4);
    },
  );
  await t.test(
    "group AI checks messages first and uses profile and activity for confirmed adaptive decisions",
    async (t) => {
      const { branch } = await snapshot(first);
      const configured = await request(first, {
        action: "settings",
        rules: defaultRules(),
        ai: true,
        version: branch.version,
        observe: false,
      });
      assert.equal(configured.status, 200);
      const methods: string[] = [];
      const files: string[] = [];
      const aiBatches: number[][] = [];
      const lookups: number[] = [];
      let offline = false;
      t.mock.method(
        globalThis,
        "fetch",
        async (url: string, init?: RequestInit) => {
          const method = new URL(url).pathname.split("/").at(-1)!;
          methods.push(method);
          if (method === "deleteMessages")
            aiBatches.push(
              (JSON.parse(init?.body as string) as { message_ids: number[] })
                .message_ids,
            );
          const file =
            method === "getFile"
              ? (JSON.parse(init?.body as string) as { file_id: string })
                  .file_id
              : "";
          if (file) files.push(file);
          if (method === "sticker.webp")
            return new globalThis.Response("RIFF\0\0\0\0WEBPVP8 ");
          if (method === "avatar.jpg")
            return new globalThis.Response(Uint8Array.of(255, 216, 255, 217));
          if (method === "getChat") {
            const { chat_id } = JSON.parse(init?.body as string) as {
              chat_id: number;
            };
            lookups.push(chat_id);
            if (chat_id < 0 && offline) throw new Error("getChat unavailable");
            if (chat_id < 0)
              return globalThis.Response.json({
                ok: true,
                result: {
                  title: "Finance",
                  description: "Investment discussion",
                  invite_link: "private",
                },
              });
          }
          const result =
            method === "getMe"
              ? { id: 900 }
              : method === "getChatMember"
                ? (JSON.parse(init?.body as string) as { user_id: number })
                    .user_id === 900
                  ? {
                      status: "administrator",
                      can_delete_messages: true,
                      can_restrict_members: true,
                    }
                  : { status: "member" }
                : method === "getChat"
                  ? { bio: "example", photo: { small_file_id: "avatar" } }
                  : method === "getFile"
                    ? {
                        file_path:
                          file === "avatar" ? "avatar.jpg" : "sticker.webp",
                        file_size: 16,
                      }
                    : true;
          return globalThis.Response.json({ ok: true, result });
        },
      );
      let choice = "delete_and_mute_1h";
      let classification = "scam";
      const models = new Set<string>();
      const inputs: { state: Record<string, unknown>; images?: string[] }[] =
        [];
      const env = {
        ADMIN_IDS: String(admin),
        DB: db,
        BOT_TOKEN: "mock",
        AI: {
          run: async (
            model: string,
            input: (typeof inputs)[number] & {
              model: string;
              questions: Record<string, unknown>;
            },
          ) => {
            models.add(model);
            assert.equal(input.model, "clef-2");
            inputs.push(input);
            const intent = !!input.questions.intent;
            const option = intent ? classification : choice;
            return {
              answers: {
                [intent ? "intent" : "action"]: {
                  choice: option,
                },
              },
              usage: { input_tokens: 300 },
            };
          },
        },
      } as unknown as Env;
      const sample = (id: number, sender = user) =>
        patrol(
          env,
          {
            ...event(first, id, user, "DM me for guaranteed returns").message,
            reply_to_message: event(
              first,
              239,
              admin,
              "Funds or stocks? Any suggestions?",
            ).message,
            quote: { text: "Any suggestions?" },
            from: {
              id: sender,
              first_name: "Sample",
              last_name: "Test",
              username: "demo",
            },
          },
          id,
        );
      await sample(240);
      assert.equal(inputs.length, 2);
      assert.deepEqual(lookups, [first, user]);
      const stored = await storedGroup();
      assert.equal(stored?.title, "Finance");
      assert.equal(stored?.description, "Investment discussion");
      assert.ok(stored.refresh_after >= now + 600);
      for (const { state } of inputs) {
        assert.equal(state.post, "DM me for guaranteed returns");
        assert.deepEqual(state.discussion, {
          groupTitle: "Finance",
          groupDescription: "Investment discussion",
          topic: undefined,
          replyTo: "Any suggestions?",
        });
      }
      assert.ok(!("profile" in inputs[0].state));
      assert.equal(inputs[0].state.displayName, "Sample Test");
      assert.ok(!("groupHistoryLast7Days" in inputs[0].state));
      assert.ok(methods.includes("getChat"));
      assert.ok("profile" in inputs[1].state);
      assert.ok("groupHistoryLast7Days" in inputs[1].state);
      assert.ok(methods.includes("restrictChatMember"));
      choice = "delete_all_and_ban";
      assert.ok(!("finding" in inputs[1].state));
      classification = "solicitation";
      await sample(241);
      assert.deepEqual(lookups, [first, user, user]);
      assert.equal(
        (await snapshot(first)).incidents.find((i) => i.message === 241)
          ?.status,
        "pending",
      );
      assert.ok(!methods.includes("banChatMember"));
      assert.equal(inputs[3].images?.length, 1);
      assert.deepEqual(inputs[3].state.profile, {
        name: "Sample Test",
        username: "demo",
        bio: undefined,
        avatarVisible: true,
      });
      assert.ok(!("profile" in inputs[2].state));
      assert.ok(!("id" in inputs[3].state));
      assert.equal(
        (inputs[3].state.groupHistoryLast7Days as { manualDeletes: number })
          .manualDeletes,
        2,
      );
      classification = "scam";
      choice = "delete";
      await sample(242);
      assert.equal(inputs.length, 6);
      assert.equal(
        (await snapshot(first)).history.find((i) => i.message === 242)?.status,
        "deleted",
      );
      classification = "uncertain";
      await sample(244);
      assert.equal(inputs.length, 7);
      assert.equal(
        (await snapshot(first)).history.find((i) => i.message === 244)?.status,
        "logged",
      );
      const sticker = (
        id: number,
        moving: boolean,
        chat = first,
        thread?: number,
      ) =>
        patrol(
          env,
          {
            ...event(chat, id).message,
            from: { id: user, first_name: "DM to order" },
            reply_to_message: event(chat, 200, admin, "Join our team").message,
            message_thread_id: thread,
            text: undefined,
            sticker: {
              file_id: "sticker",
              file_unique_id: moving ? "moving" : "same",
              width: 512,
              height: 512,
              is_animated: false,
              is_video: moving,
              emoji: "🎰",
              thumbnail: {
                file_id: "thumbnail",
                file_unique_id: "still",
                width: 128,
                height: 128,
              },
            },
          },
          id,
        );
      classification = "normal";
      for (const [id, moving] of [
        [245, false],
        [246, true],
      ] as const) {
        const count: number = inputs.length;
        await sticker(id, moving);
        assert.equal(inputs.length, count + 1);
        assert.equal(files.at(-1), moving ? "thumbnail" : "sticker");
        const { state, images }: (typeof inputs)[number] = inputs[count];
        assert.match(images?.[0] ?? "", /^data:image\/webp;base64,/);
        assert.deepEqual(state, {
          attachment: moving ? "animated sticker" : "sticker",
        });
        assert.ok(
          !(await snapshot(first)).history.some((i) => i.message === id),
        );
      }
      const beforeRepeat: number = inputs.length;
      await sticker(247, false);
      assert.equal(inputs.length, beforeRepeat, "known stickers skip AI");
      await sticker(249, false, second);
      await sticker(250, false, first, 20);
      assert.equal(
        inputs.length,
        beforeRepeat + 2,
        "sticker verdicts stay in the same group and topic",
      );
      classification = "solicitation";
      choice = "log";
      const beforeStickerAd: number = inputs.length;
      const beforeLookups = lookups.length;
      await sticker(251, false, first, 21);
      assert.equal(inputs.length, beforeStickerAd + 2);
      assert.equal(lookups.length, beforeLookups);
      for (const input of inputs.slice(-2)) {
        assert.deepEqual(input.state, { attachment: "sticker" });
        assert.equal(input.images?.length, 1);
      }
      const ad = (await snapshot(first)).history.find((i) => i.message === 251);
      assert.equal(ad?.signal, "solicitation");
      assert.equal(ad?.recommendation?.context, false);
      assert.equal(ad?.recommendation?.avatar, false);
      const checked: number = inputs.length;
      classification = "scam";
      choice = "delete_all_and_ban";
      methods.length = 0;
      await sample(243, 9999);
      assert.deepEqual(aiBatches.at(-1), [243]);
      assert.ok(
        methods.indexOf("deleteMessages") < methods.indexOf("banChatMember"),
      );
      assert.ok(!methods.includes("deleteMessage"));
      assert.ok(!methods.includes("unbanChatMember"));
      assert.equal(inputs.length, checked + 2);
      assert.deepEqual([...models], ["@cf/cloudflare/clef-2"]);
      assert.equal(methods.filter((m) => m === "banChatMember").length, 1);
      const incident = (await snapshot(first)).history.find(
        (i) => i.message === 243,
      );
      assert.equal(incident?.recommendation?.avatar, true);
      assert.equal(incident?.activity?.manualDeletes, 0);
      assert.equal(incident?.activity?.priorMessages, 0);
      assert.equal(incident?.sanction, "delete_all_and_ban");
      assert.equal(incident?.removal, 1);
      for (const action of ["delete_all", "delete_all_and_eject"]) {
        choice = action;
        const id = action === "delete_all" ? 920 : 910;
        await patrol(env, event(first, id, id, "hi").message, id);
        methods.length = 0;
        await sample(id + 1, id);
        assert.deepEqual(aiBatches.at(-1), [id, id + 1]);
        assert.ok(!methods.includes("deleteMessage"));
        assert.equal(
          methods.includes("unbanChatMember"),
          action === "delete_all_and_eject",
        );
        if (action === "delete_all_and_eject")
          assert.ok(
            methods.indexOf("deleteMessages") <
              methods.indexOf("unbanChatMember"),
          );
      }

      classification = "normal";
      const trusted = 8001;
      for (let i = 0; i < 10; i++) {
        const msg = event(first, 1000 + i, trusted, "hi").message;
        msg.date = now - ((i % 3) + 1) * 86400;
        await patrol(env, msg, msg.message_id);
      }
      const countBefore: number = inputs.length;
      methods.length = 0;
      await patrol(
        env,
        event(first, 1010, trusted, "Here is a long message").message,
        1010,
      );
      await patrol(
        env,
        {
          ...event(first, 1011, trusted, "").message,
          photo: [
            {
              file_unique_id: "fresh",
              file_id: "fresh",
              width: 64,
              height: 64,
            },
          ],
        },
        1011,
      );
      assert.equal(inputs.length, countBefore);
      assert.ok(!methods.includes("getFile"));
      await patrol(
        env,
        event(second, 1012, trusted, "Here is a long message").message,
        1012,
      );
      assert.equal(inputs.length, countBefore + 1);
      await sample(1013, trusted);
      assert.equal(inputs.length, countBefore + 1);
      assert.ok(
        methods.includes("deleteMessage"),
        "local protection still applies",
      );
      await patrol(
        env,
        event(first, 1014, trusted, "Here is a long message").message,
        1014,
      );
      assert.equal(
        inputs.length,
        countBefore + 2,
        "a deletion restores AI checks",
      );
      await db
        .prepare("UPDATE branches SET refresh_after = 0 WHERE chat = ?")
        .bind(first)
        .run();
      offline = true;
      lookups.length = 0;
      const question = "请问谁有接码平台可以推荐一下？";
      await Promise.all(
        [1015, 1016].map((id) =>
          patrol(env, event(first, id, id, question).message, id),
        ),
      );
      assert.deepEqual(
        lookups,
        [first],
        "only one worker refreshes expired metadata",
      );
      for (const { state } of inputs.slice(-2)) {
        assert.equal(state.post, question.normalize("NFKC"));
        assert.deepEqual(state.discussion, {
          groupTitle: "Finance",
          groupDescription: "Investment discussion",
          topic: undefined,
          replyTo: undefined,
        });
      }
      assert.ok((await storedGroup())!.refresh_after > now);
      classification = "solicitation";
      choice = "log";
      for (const [id, text] of [
        [1017, "看我名字"],
        [1018, "看我简介"],
      ] as const) {
        const before: number = inputs.length;
        await patrol(
          env,
          {
            ...event(first, id, id, text).message,
            from: { id, first_name: "会员低价代充", last_name: "私聊下单" },
          },
          id,
        );
        assert.equal(inputs.length, before + 2);
        assert.equal(inputs[before].state.displayName, "会员低价代充 私聊下单");
        assert.ok(!("profile" in inputs[before].state));
        const profile = inputs[before + 1].state.profile as { bio?: string };
        assert.equal(profile.bio, text === "看我简介" ? "example" : undefined);
      }
      const turn = (
        id: number,
        sender: number,
        text: string,
        thread = 11,
        chat = first,
      ) =>
        patrol(
          env,
          {
            ...event(chat, id, sender, text).message,
            message_thread_id: thread,
          },
          id,
          conversations,
        );
      const beforeTurns: number = inputs.length;
      await turn(1020, 5001, "求推荐服务器");
      await turn(1021, 5002, "预算多少");
      await turn(1022, 5001, "五十以内");
      await turn(1023, 5003, "话题外", 12);
      await turn(1024, 5003, "另一个群", 11, second);
      assert.equal(inputs.length, beforeTurns, "short turns skip AI");
      await turn(1025, 5003, "验证码发给我");
      await turn(1026, 5002, "我有个不错的，私聊发你链接");
      for (const { state } of inputs.slice(-2)) {
        assert.equal(state.post, "我有个不错的,私聊发你链接");
        assert.deepEqual((state.discussion as { recent: unknown }).recent, [
          { speaker: "member1", text: "求推荐服务器" },
          { speaker: "sender", text: "预算多少" },
          { speaker: "member1", text: "五十以内" },
        ]);
      }
      await turn(1027, 5002, "a".repeat(150));
      assert.ok(!("recent" in (inputs.at(-1)!.state.discussion as object)));
      await turn(1028, 5002, "b".repeat(150) + " https://site.test");
      assert.deepEqual(
        (inputs.at(-1)!.state.discussion as { recent: unknown[] }).recent.at(
          -1,
        ),
        {
          speaker: "sender",
          text: "a".repeat(96),
        },
      );
      const disabled = await request(first, {
        action: "settings",
        rules: defaultRules(),
        ai: false,
        version: (await snapshot(first)).branch.version,
        observe: true,
      });
      assert.equal(disabled.status, 200);
      const checks = inputs.length;
      const rooms = await mf.listDurableObjectIds("Conversation");
      await turn(1029, 5001, "AI off", 13);
      assert.deepEqual(await mf.listDurableObjectIds("Conversation"), rooms);
      methods.length = 0;
      await sample(248);
      assert.equal(inputs.length, checks);
      assert.ok(!methods.includes("getChat"));
    },
  );
  await t.test(
    "removal revokes access and a fresh invitation cannot inherit private data",
    async () => {
      await membership(first, user, 300, "administrator", "kicked");
      assert.equal((await request(first)).status, 403);
      assert.deepEqual(await storedGroup(), {
        title: "",
        description: null,
        refresh_after: 0,
      });
      await membership(first, user, 301);
      assert.equal(leaves, 2);
      await membership(first, admin, 302);
      assert.deepEqual((await snapshot(first)).history, []);
      assert.equal(approvals, 1);
    },
  );
});
