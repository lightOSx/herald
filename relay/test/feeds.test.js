// Feeds: each Discord server gets only its own members' entries.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.js";
import { feedsFrom, feedForGuild, memberFeeds, cleanFeedList } from "../src/feeds.js";

const NOW = Math.floor(Date.now() / 1000);
const T = NOW - 600;
const sql = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

function fakeD1(db = new DatabaseSync(":memory:")) {
  const statement = (text, args = []) => ({
    bind: (...a) => statement(text, a),
    first: async () => db.prepare(text).get(...args) ?? null,
    all: async () => ({ results: db.prepare(text).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(text).run(...args).changes) } }),
  });
  return {
    prepare: (text) => statement(text),
    batch: async (list) => {
      const out = [];
      for (const s of list) out.push(await s.run());
      return out;
    },
    raw: db,
  };
}

const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const publicHex = hex(await crypto.subtle.exportKey("raw", keys.publicKey));

async function discordRequest(payload) {
  const body = JSON.stringify(payload);
  const timestamp = String(NOW);
  const sig = hex(await crypto.subtle.sign("Ed25519", keys.privateKey, new TextEncoder().encode(timestamp + body)));
  return new Request("https://relay.test/v1/discord", {
    method: "POST",
    headers: { "content-type": "application/json", "x-signature-ed25519": sig, "x-signature-timestamp": timestamp },
    body,
  });
}

const user = { id: "555", username: "someone", global_name: "Someone" };
const submit = (text, guild) => ({
  type: 5,
  guild_id: guild,
  member: { user },
  data: { custom_id: "herald_update", components: [{ type: 1, components: [{ type: 4, custom_id: "update", value: text }] }] },
});

// Discord webhooks are faked: every post is recorded by webhook address.
const realFetch = globalThis.fetch;
let posts;
afterEach(() => { globalThis.fetch = realFetch; });
function fakeDiscord() {
  posts = {};
  globalThis.fetch = async (url, init) => {
    const hook = String(url).replace("?wait=true", "");
    (posts[hook] ??= []).push(JSON.parse(init.body));
    return new Response("{}", { status: 200 });
  };
}
const postedText = (hook) => JSON.stringify(posts[hook] ?? []);

function setup({ db, webhooks = true } = {}) {
  const DB = fakeD1(db);
  if (!db) DB.raw.exec(sql("../schema.sql"));
  const env = {
    DB,
    DISCORD_PUBLIC_KEY: publicHex,
    FEEDS: "paladins:g1,emberlight:g2",
    ADMIN_TOKEN: "admin-secret",
    ...(webhooks ? { DISCORD_WEBHOOK_URL: "https://hook/paladins", DISCORD_WEBHOOK_URL_EMBERLIGHT: "https://hook/emberlight" } : {}),
  };
  const paste = async (text, guild) => (await (await worker.fetch(await discordRequest(submit(text, guild)), env)).json()).data.content;
  const admin = async (path, body) => {
    const res = await worker.fetch(new Request(`https://relay.test${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: "Bearer admin-secret", "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    return { status: res.status, body: await res.json() };
  };
  const companion = async (key, entries) => {
    const res = await worker.fetch(new Request("https://relay.test/v1/entries", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ entries }),
    }), env);
    return res.json();
  };
  const rows = () => DB.raw.prepare("SELECT feed, id, rolled_up FROM entries ORDER BY feed, id").all();
  return { env, paste, admin, companion, rows };
}

async function addCompanionMember(s, name, key) {
  const hash = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  s.env.DB.raw.prepare("INSERT INTO members (name, key_hash, created_at) VALUES (?, ?, 0)").run(name, hash);
  return s.env.DB.raw.prepare("SELECT id FROM members WHERE key_hash = ?").get(hash).id;
}

const ana = (n, extra = {}) => ({ id: `Ana-Stormheart-${T}-${n}`, t: T, kind: "levels", char: "Ana", realm: "Stormheart", level: 10 + n, zone: "Elwynn Forest", ...extra });

// ---------------------------------------------------------------------------

test("reading the feed settings", () => {
  const feeds = feedsFrom({ FEEDS: "paladins:1, emberlight:2,Bad Name:3,paladins:9", DISCORD_WEBHOOK_URL: "w1", DISCORD_WEBHOOK_URL_EMBERLIGHT: "w2" });
  assert.deepEqual(feeds, [
    { name: "paladins", guild: "1", webhook: "w1" },
    { name: "emberlight", guild: "2", webhook: "w2" },
  ]);
  assert.equal(feedForGuild(feeds, "2").name, "emberlight");
  assert.equal(feedForGuild(feeds, "3"), null);
  assert.deepEqual(memberFeeds(feeds, null), ["paladins"]);
  assert.deepEqual(memberFeeds(feeds, "emberlight,paladins,gone"), ["paladins", "emberlight"]);
  assert.equal(cleanFeedList(feeds, "emberlight, paladins,emberlight"), "emberlight,paladins");
  assert.equal(cleanFeedList(feeds, "nope"), null);
  assert.equal(cleanFeedList(feeds, ""), null);

  // An older setup with only DISCORD_GUILD_ID is one feed named "home".
  assert.deepEqual(feedsFrom({ DISCORD_GUILD_ID: "g1", DISCORD_WEBHOOK_URL: "w" }), [{ name: "home", guild: "g1", webhook: "w" }]);
});

test("a paste goes only to the feed of the server it was typed in", async () => {
  const s = setup();
  const text = `HERALD1 1/1;@Ana~Stormheart;lv~${T}~1~11~Elwynn Forest~~`;
  assert.match(await s.paste(text, "g2"), /1 new entry/);
  assert.deepEqual(s.rows().map((r) => r.feed), ["emberlight"]);

  // The same update pasted in the other server is new there...
  assert.match(await s.paste(text, "g1"), /1 new entry/);
  assert.deepEqual(s.rows().map((r) => r.feed), ["emberlight", "paladins"]);
  // ...but never twice in one feed.
  assert.match(await s.paste(text, "g1"), /already in/);
  assert.equal(s.rows().length, 2);

  assert.match(await s.paste(text, "g3"), /isn't set up for this server/);
});

test("companion entries go to the member's feeds: the home feed unless set", async () => {
  const s = setup();
  const owner = await addCompanionMember(s, "Owner", "hk_owner");
  await addCompanionMember(s, "Other", "hk_other");

  const set = await s.admin(`/v1/admin/members/${owner}/feeds`, { feeds: "paladins,emberlight" });
  assert.deepEqual(set.body, { updated: true, feeds: "paladins,emberlight" });
  assert.equal((await s.admin(`/v1/admin/members/${owner}/feeds`, { feeds: "elsewhere" })).status, 400);
  const list = await s.admin("/v1/admin/members");
  assert.deepEqual(list.body.feeds, ["paladins", "emberlight"]);
  assert.equal(list.body.members.find((m) => m.id === owner).feeds, "paladins,emberlight");

  assert.deepEqual(await s.companion("hk_owner", [ana(1), ana(2)]), { accepted: 2, duplicates: 0, rejected: 0 });
  assert.deepEqual(await s.companion("hk_other", [{ ...ana(3), id: "Bo-Stormheart-1-3", char: "Bo" }]), { accepted: 1, duplicates: 0, rejected: 0 });
  assert.deepEqual(s.rows().map((r) => `${r.feed} ${r.id}`), [
    `emberlight Ana-Stormheart-${T}-1`,
    `emberlight Ana-Stormheart-${T}-2`,
    "paladins Bo-Stormheart-1-3",
    `paladins Ana-Stormheart-${T}-1`,
    `paladins Ana-Stormheart-${T}-2`,
  ].sort());

  // Sent again: nothing new anywhere. One entry pasted into Emberlight first is new to Paladins only.
  assert.deepEqual(await s.companion("hk_owner", [ana(1)]), { accepted: 0, duplicates: 1, rejected: 0 });
  await s.paste(`HERALD1 1/1;@Ana~Stormheart;lv~${T}~4~14~Elwynn Forest~~`, "g2");
  assert.deepEqual(await s.companion("hk_owner", [ana(4)]), { accepted: 1, duplicates: 0, rejected: 0 });
  assert.equal(s.rows().filter((r) => r.id === `Ana-Stormheart-${T}-4`).length, 2);
});

test("each feed's roll-up and recap post only that feed's entries, to its own webhook", async () => {
  const s = setup();
  fakeDiscord();
  await s.paste(`HERALD1 1/1;@Ana~Stormheart;lv~${T}~1~11~Elwynn Forest~~`, "g1");
  await s.paste(`HERALD1 1/1;@Bo~Stormheart;lv~${T}~1~22~Duskwood~~`, "g2");

  const r = await s.admin("/v1/admin/rollup", {});
  assert.deepEqual(r.body, { paladins: { posted: 1 }, emberlight: { posted: 1 } });
  assert.match(postedText("https://hook/paladins"), /Ana/);
  assert.doesNotMatch(postedText("https://hook/paladins"), /Bo/);
  assert.match(postedText("https://hook/emberlight"), /Bo/);
  assert.doesNotMatch(postedText("https://hook/emberlight"), /Ana/);
  assert.ok(s.rows().every((row) => row.rolled_up === 1));
  assert.deepEqual((await s.admin("/v1/admin/rollup", {})).body, { paladins: { posted: 0 }, emberlight: { posted: 0 } });

  fakeDiscord();
  const recap = await s.admin("/v1/admin/recap", {});
  assert.equal(recap.body.paladins.recap, "posted");
  assert.equal(recap.body.emberlight.recap, "posted");
  assert.doesNotMatch(postedText("https://hook/paladins"), /Bo/);
  assert.doesNotMatch(postedText("https://hook/emberlight"), /Ana/);
  const state = s.env.DB.raw.prepare("SELECT key FROM state ORDER BY key").all().map((x) => x.key);
  assert.deepEqual(state, ["last_recap:emberlight", "last_recap:paladins"]);
});

test("a feed without a webhook yet keeps its news, and drops it once stale", async () => {
  const s = setup({ webhooks: false });
  s.env.DISCORD_WEBHOOK_URL = "https://hook/paladins";
  fakeDiscord();
  await s.paste(`HERALD1 1/1;@Bo~Stormheart;lv~${T}~1~22~Duskwood~~`, "g2");
  const r = await s.admin("/v1/admin/rollup", {});
  assert.equal(r.body.emberlight, "no webhook set");
  assert.deepEqual(r.body.paladins, { posted: 0 });
  assert.equal(s.rows()[0].rolled_up, 0);

  // Thirteen hours later the webhook is set: the stale entry is marked done, not posted.
  s.env.DB.raw.prepare("UPDATE entries SET t = ?").run(NOW - 13 * 3600);
  s.env.DISCORD_WEBHOOK_URL_EMBERLIGHT = "https://hook/emberlight";
  assert.deepEqual((await s.admin("/v1/admin/rollup", {})).body.emberlight, { posted: 0 });
  assert.equal(posts["https://hook/emberlight"], undefined);
  assert.equal(s.rows()[0].rolled_up, 1);
});

test("one feed's Discord failing doesn't stop the other", async () => {
  const s = setup();
  await s.paste(`HERALD1 1/1;@Ana~Stormheart;lv~${T}~1~11~Elwynn Forest~~`, "g1");
  await s.paste(`HERALD1 1/1;@Bo~Stormheart;lv~${T}~1~22~Duskwood~~`, "g2");
  posts = {};
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("paladins")) return new Response("Unknown Webhook", { status: 404 });
    (posts[String(url).replace("?wait=true", "")] ??= []).push(JSON.parse(init.body));
    return new Response("{}", { status: 200 });
  };
  const r = await s.admin("/v1/admin/rollup", {});
  assert.match(r.body.paladins.error, /404/);
  assert.deepEqual(r.body.emberlight, { posted: 1 });
  assert.deepEqual(s.rows().map((x) => `${x.feed} ${x.rolled_up}`), ["emberlight 1", "paladins 0"]);
});

test("the one-time migration moves a pre-feeds database to the home feed", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(sql("./fixtures/schema-before-feeds.sql"));
  db.prepare("INSERT INTO members (name, key_hash, created_at) VALUES ('Owner', 'h1', 0)").run();
  db.prepare("INSERT INTO entries (member_id, id, t, kind, data, received_at, rolled_up) VALUES (1, 'old-1', ?, 'levels', '{}', ?, 1)").run(T, NOW);
  db.prepare("INSERT INTO entries (member_id, id, t, kind, data, received_at, rolled_up) VALUES (1, 'old-2', ?, 'levels', '{}', ?, 0)").run(T, NOW);
  db.prepare("INSERT INTO state (key, value) VALUES ('last_recap', '2026-12-19')").run();

  db.exec(sql("../migrations/001-feeds.sql"));

  assert.deepEqual(
    db.prepare("SELECT feed, id, rolled_up FROM entries ORDER BY id").all().map((r) => ({ ...r })),
    [{ feed: "paladins", id: "old-1", rolled_up: 1 }, { feed: "paladins", id: "old-2", rolled_up: 0 }]
  );
  assert.equal(db.prepare("SELECT value FROM state WHERE key = 'last_recap:paladins'").get().value, "2026-12-19");
  assert.equal(db.prepare("SELECT feeds FROM members").get().feeds, null);
  // The old code's insert (no feed column) still works for the moment before the new code is live.
  db.prepare("INSERT INTO entries (member_id, id, t, kind, data, received_at) VALUES (1, 'old-3', ?, 'levels', '{}', ?)").run(T, NOW);
  assert.equal(db.prepare("SELECT feed FROM entries WHERE id = 'old-3'").get().feed, "paladins");

  // And the new code runs on it: the migrated entry is already in Paladins, but new to Emberlight.
  const s = setup({ db });
  assert.match(await s.paste(`HERALD1 1/1;@Ana~Stormheart;lv~${T}~1~11~Elwynn Forest~~`, "g1"), /1 new entry/);
  const owner = 1;
  db.prepare("UPDATE members SET key_hash = ? WHERE id = ?").run(
    hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("hk_owner"))), owner);
  await s.admin(`/v1/admin/members/${owner}/feeds`, { feeds: "paladins,emberlight" });
  const res = await s.companion("hk_owner", [{ ...ana(9), id: "old-2" }]);
  assert.deepEqual(res, { accepted: 1, duplicates: 0, rejected: 0 });
  assert.deepEqual(db.prepare("SELECT feed FROM entries WHERE id = 'old-2' ORDER BY feed").all().map((r) => r.feed), ["emberlight", "paladins"]);
});
