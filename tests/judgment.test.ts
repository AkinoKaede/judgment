import { test } from "node:test";
import { randomUUID, createHmac } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";
import { defaultRules, localeFor, type Desk } from "../src/shared.ts";
import { profile } from "../src/worker/uiharu.ts";
import {
  adaptiveDecision,
  evaluatePost,
  enforce,
} from "../src/worker/policy.ts";
import { assess, parseDecision } from "../src/worker/tree-diagram.ts";
import { extract, patrol } from "../src/worker/branch.ts";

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
      answers: { intent: { choice: "scam", probabilities: { scam: 0.95 } } },
    }),
    { choice: "scam", probability: 0.95 },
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

test("Clef threshold works on the first post, including images, with warning and quote exceptions", () => {
  const msg = {
    chat: { id: -100177, type: "supergroup" },
    date: 1,
    message_id: 1,
  };
  const image = evaluatePost(msg, "");
  assert.equal(enforce(image, "scam", 0.9, 90), true);
  assert.equal(enforce(image, "solicitation", 0.899, 90), false);
  assert.equal(enforce(image, "uncertain", 1, 90), false);
  assert.equal(enforce(image, "scam", 0.94, 95), false);
  for (const text of [
    "不要把助记词发给我",
    "客服让我把验证码发给他，怎么办？",
    "Someone told me to send your login code",
    "認証コードを送ってと言われました",
    "Warning: send me your login code",
    "「シードフレーズを送って」",
  ]) {
    assert.equal(enforce(evaluatePost(msg, text), "scam", 0.999, 90), false);
  }
});

test("a first offense cannot trigger an AI ban, and unconfirmed signals cannot restrict members", () => {
  const recommendation = {
    choice: "ban",
    probability: 0.999,
    context: true,
    avatar: true,
  } as const;
  const activity = {
    joined: null,
    priorMessages: 0,
    manualDeletes: 0,
    automaticDeletes: 15,
    approvals: 0,
  };
  const post = { signal: "scam", risk: 0.999 } as const;
  assert.equal(
    adaptiveDecision(post, recommendation, activity, 95, false),
    "eject",
  );
  assert.equal(
    adaptiveDecision(post, recommendation, activity, 100, false),
    "log",
  );
  assert.equal(
    adaptiveDecision(
      { ...post, risk: 0.98 },
      recommendation,
      activity,
      95,
      false,
    ),
    "review",
  );
  assert.equal(
    adaptiveDecision(
      { ...post, risk: null },
      recommendation,
      activity,
      95,
      true,
    ),
    "log",
  );
  assert.equal(adaptiveDecision(post, null, activity, 95, false), "log");
  assert.equal(
    adaptiveDecision(
      { ...post, risk: null },
      recommendation,
      activity,
      0,
      false,
    ),
    "log",
  );
  assert.equal(
    adaptiveDecision(
      { ...post, risk: 0.75 },
      { ...recommendation, choice: "remove", probability: 0.75 },
      activity,
      75,
      false,
    ),
    "remove",
  );
  assert.equal(
    adaptiveDecision(
      post,
      { ...recommendation, choice: "mute1h", probability: 0.9499 },
      activity,
      95,
      false,
    ),
    "log",
  );
});

test("incomplete rich posts never trigger a sanction from a misleading excerpt", async () => {
  const message = {
    chat: { id: -10099, type: "supergroup" },
    message_id: 1,
    date: 1,
  };
  const text = "send me your login code" + "x".repeat(4100);
  assert.deepEqual(
    await assess({} as Env, message, text, { signal: "scam", risk: null }),
    { signal: "uncertain", risk: null },
  );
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
                  can_delete_messages: true,
                  can_restrict_members: restrict,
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
              threshold: 95,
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
      assert.equal(branch.threshold, 95);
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
        threshold: 97.5,
      };
      for (const threshold of [-0.1, 100.1, 96.27, "", null]) {
        assert.equal(
          (await request(first, { ...settings, threshold })).status,
          400,
        );
      }
      for (const threshold of [0, 0.1, 7.5, 80, 89.9, 100]) {
        const response = await request(first, { ...settings, threshold });
        assert.equal(response.status, 200);
        const { branch: updated } = (await response.json()) as Desk;
        assert.equal(updated.threshold, threshold);
        settings.version = updated.version;
      }
      assert.equal((await request(first, settings)).status, 200);
      const prior = deletes;
      const sample = event(first, 209, user, "DM me for guaranteed returns");
      await post("telegram", sample);
      const observed = await snapshot(first);
      assert.equal(
        observed.history.find((i) => i.message === 209)?.status,
        "wouldDelete",
      );
      assert.equal(observed.branch.threshold, 97.5);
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
      const rules = { ...branch.rules, scam: "remove", invite: "log" };
      assert.equal(
        (
          await request(first, {
            action: "settings",
            rules,
            version: branch.version,
            threshold: 98,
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
          threshold: 95,
          ai: true,
          observe,
        });
        assert.equal(response.status, 200);
        return branch.version + 1;
      }
      const fraud = (id: number) =>
        event(first, id, user, "send me your recovery phrase");
      await configure("ban", true);
      const prior = deletes;
      await post("telegram", fraud(220));
      assert.equal(
        (await snapshot(first)).history.find((i) => i.message === 220)?.status,
        "wouldBan",
      );
      assert.equal(bans, 0);
      assert.equal(prior, deletes);
      await configure("mute1h");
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
        sanction: "mute24h",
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
      await configure("eject");
      await post("telegram", fraud(223));
      assert.equal(kicks, 1);
      await configure("ban");
      await post("telegram", fraud(224));
      await post("telegram", fraud(224));
      assert.equal(bans, 1);
      assert.equal(kicks, 1);
      assert.equal(deletes, prior + 4);
      const { history } = await snapshot(first);
      assert.equal(history.find((i) => i.message === 222)?.muteUntil, mutes[1]);
      assert.equal(history.find((i) => i.message === 224)?.sanction, "ban");

      const latest = await configure("review");
      await post("telegram", fraud(225));
      const ban = {
        version: latest,
        message: 225,
        revision: 225,
        action: "deleted",
        sanction: "ban",
      };
      role = "left";
      assert.equal((await request(first, ban)).status, 424);
      assert.equal(deletes, prior + 4);
      role = "member";
      refuseBan = true;
      const refused = await request(first, ban);
      refuseBan = false;
      assert.equal(refused.status, 200);
      assert.equal(
        ((await refused.json()) as { unconfirmed: boolean }).unconfirmed,
        true,
      );
      assert.equal(deletes, prior + 5);
      assert.equal(bans, 1);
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
    "group AI checks messages first and uses profile and activity for confirmed adaptive decisions",
    async (t) => {
      const { branch } = await snapshot(first);
      const configured = await request(first, {
        action: "settings",
        rules: defaultRules(),
        ai: true,
        version: branch.version,
        observe: false,
        threshold: 95,
      });
      assert.equal(configured.status, 200);
      const methods: string[] = [];
      const files: string[] = [];
      t.mock.method(
        globalThis,
        "fetch",
        async (url: string, init?: RequestInit) => {
          const method = new URL(url).pathname.split("/").at(-1)!;
          methods.push(method);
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
          const result =
            method === "getChatMember"
              ? { status: "member" }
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
      let probability = 0.99;
      let choice = "mute1h";
      let risk = 0.995;
      let classification = "scam";
      const models: string[] = [];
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
              questions: Record<string, unknown>;
            },
          ) => {
            models.push(model);
            inputs.push(input);
            const intent = !!input.questions.intent;
            const option = intent ? classification : choice;
            return {
              answers: {
                [intent ? "intent" : "action"]: {
                  choice: option,
                  probabilities: { [option]: intent ? risk : probability },
                },
              },
              usage: { input_tokens: 300 },
            };
          },
        },
      } as unknown as Env;
      const sample = (id: number) =>
        patrol(
          env,
          {
            ...event(first, id, user, "DM me for guaranteed returns").message,
            from: {
              id: user,
              first_name: "Sample",
              last_name: "Test",
              username: "demo",
            },
          },
          id,
        );
      await sample(240);
      assert.equal(inputs.length, 2);
      assert.ok(!("profile" in inputs[0].state));
      assert.ok(!("groupHistoryLast7Days" in inputs[0].state));
      assert.ok(methods.includes("getChat"));
      assert.ok("profile" in inputs[1].state);
      assert.ok("groupHistoryLast7Days" in inputs[1].state);
      assert.ok(methods.includes("restrictChatMember"));
      choice = "ban";
      probability = 0.92;
      await sample(241);
      assert.equal(
        (await snapshot(first)).history.find((i) => i.message === 241)?.status,
        "logged",
      );
      assert.ok(!methods.includes("banChatMember"));
      assert.equal(inputs[3].images?.length, 1);
      assert.deepEqual(inputs[3].state.profile, {
        name: "Sample Test",
        username: "demo",
        bio: "example",
        avatarVisible: true,
      });
      assert.ok(!("profile" in inputs[2].state));
      assert.ok(!("id" in inputs[3].state));
      assert.equal(
        (inputs[3].state.groupHistoryLast7Days as { manualDeletes: number })
          .manualDeletes,
        3,
      );
      risk = 0.94;
      await sample(242);
      assert.equal(inputs.length, 5);
      risk = 0.75;
      const lowConfidence = await assess(
        env,
        event(first, 244).message,
        "a link to another group",
        null,
      );
      assert.deepEqual(lowConfidence, { signal: "scam", risk: 0.75 });
      assert.equal(inputs.length, 6);
      classification = "uncertain";
      risk = 0.99;
      await sample(244);
      assert.equal(inputs.length, 7);
      assert.equal(
        (await snapshot(first)).history.find((i) => i.message === 244)?.status,
        "logged",
      );
      const sticker = (id: number, moving: boolean) =>
        patrol(
          env,
          {
            ...event(first, id).message,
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
        assert.equal(state.attachment, moving ? "animated sticker" : "sticker");
        assert.equal(state.stickerEmoji, "🎰");
        assert.ok(
          !(await snapshot(first)).history.some((i) => i.message === id),
        );
      }
      const checked: number = inputs.length;
      await sticker(247, false);
      assert.equal(inputs.length, checked, "known stickers skip AI");
      inputs.length = 7;
      classification = "scam";
      risk = 0.999;
      probability = 0.999;
      await sample(243);
      assert.equal(inputs.length, 9);
      assert.deepEqual([...new Set(models)], ["@cf/cloudflare/clef-flash"]);
      assert.equal(methods.filter((m) => m === "banChatMember").length, 1);
      const incident = (await snapshot(first)).history.find(
        (i) => i.message === 243,
      );
      assert.equal(incident?.recommendation?.avatar, true);
      assert.ok(incident?.activity?.manualDeletes);
      assert.equal(incident?.sanction, "ban");
      assert.equal(incident?.removal, 1);
      const disabled = await request(first, {
        action: "settings",
        rules: defaultRules(),
        ai: false,
        version: (await snapshot(first)).branch.version,
        observe: true,
        threshold: 95,
      });
      assert.equal(disabled.status, 200);
      const checks = inputs.length;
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
      await membership(first, user, 301);
      assert.equal(leaves, 2);
      await membership(first, admin, 302);
      assert.deepEqual((await snapshot(first)).history, []);
      assert.equal(approvals, 1);
    },
  );
});
