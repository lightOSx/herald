import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { parseUpdate, entryId } from "../src/update.js";
import { modalValue, updateReply, verifyDiscord } from "../src/discord.js";
import worker from "../src/index.js";

const NOW = Math.floor(Date.now() / 1000);
const T = NOW - 600; // ten minutes ago

// ---------------------------------------------------------------------------
// Reading update strings (the format Herald's Recorder.BuildUpdate writes)
// ---------------------------------------------------------------------------

test("reads a simple update with one character", () => {
  const r = parseUpdate(`HERALD1 1/1;@Aldric Stormheart~Stormheart;lv~${T}~41~34~Duskwood~~;ex~${T}~42~34~Duskwood~~Raven Hill`);
  assert.equal(r.part, 1);
  assert.equal(r.parts, 1);
  assert.equal(r.bad, 0);
  assert.deepEqual(r.entries[0], {
    id: `Aldric Stormheart-Stormheart-${T}-41`, t: T, kind: "levels", char: "Aldric Stormheart", realm: "Stormheart",
    level: 34, zone: "Duskwood",
  });
  assert.equal(r.entries[1].kind, "exploration");
  assert.equal(r.entries[1].area, "Raven Hill");
});

test("rebuilds the same entry ID the companion app sends", () => {
  // Herald: string.format("%s-%s-%d-%d", name, realm:gsub("%s", ""), time(), seq)
  assert.equal(entryId("Aldric Stormheart", "Pyrewood Village", 1797448562, 7), "Aldric Stormheart-PyrewoodVillage-1797448562-7");
});

test("unescapes commas, tildes, semicolons and percent signs in values", () => {
  const r = parseUpdate(
    `HERALD1 1/1;@Ana~Stormheart;lt~${T}~3~60~Molten Core~~Thunderfury%2C Blessed Blade~19019~5~1;`
    + `rp~${T}~4~60~Orgrimmar~~Odd%7EFaction%3B 100%25~Exalted~8`
  );
  assert.equal(r.entries[0].item, "Thunderfury, Blessed Blade");
  assert.equal(r.entries[0].itemID, 19019);
  assert.equal(r.entries[0].quality, 5);
  assert.equal(r.entries[1].faction, "Odd~Faction; 100%");
  assert.equal(r.entries[1].standingIndex, 8);
});

test("keeps accented names intact", () => {
  const r = parseUpdate(`HERALD1 1/1;@Thérèse~Stormheart;dt~${T}~9~22~Stranglethorn Vale~~`);
  assert.equal(r.entries[0].char, "Thérèse");
  assert.equal(r.entries[0].id, `Thérèse-Stormheart-${T}-9`);
});

test("handles several characters, grouping and flags", () => {
  const r = parseUpdate(
    `HERALD1 2/3;@Ana~Stormheart;lv~${T}~1~60~Tanaris~Theo,Mira~1;@Theo~Stormheart;pr~${T}~2~40~Ironforge~~Riding~0~1;hk~${T}~3~40~Alterac Valley~~`
  );
  assert.equal(r.part, 2);
  assert.equal(r.parts, 3);
  assert.deepEqual(r.entries.map((e) => e.char), ["Ana", "Theo", "Theo"]);
  assert.equal(r.entries[0].maxLevel, true);
  assert.deepEqual(r.entries[0].with, ["Theo", "Mira"]);
  assert.equal(r.entries[1].skill, "Riding");
  assert.equal(r.entries[1].rank, 0);
  assert.equal(r.entries[1].learned, true);
  assert.equal(r.entries[2].kind, "pvp");
});

test("tolerates text around the string and line breaks from the paste", () => {
  const r = parseUpdate(`  here you go\nHERALD1 1/1;@Ana~Stormheart;\ndt~${T}~5~10~Elwynn Forest~~\n`);
  assert.equal(r.entries.length, 1);
});

test("counts unreadable entries instead of failing", () => {
  const r = parseUpdate(`HERALD1 1/1;dt~${T}~1~10~Nowhere~~;@Ana~Stormheart;zz~${T}~2~10~X~~;dt~soon~3~10~X~~;dt~${T}~4~10~X~~`);
  assert.equal(r.entries.length, 1);
  assert.equal(r.bad, 3);
});

test("rejects text that is not an update", () => {
  assert.ok(parseUpdate("hello").error);
  assert.ok(parseUpdate("HERALD1 oops;dt~1~1").error);
  assert.ok(parseUpdate(undefined).error);
});

// ---------------------------------------------------------------------------
// Discord pieces
// ---------------------------------------------------------------------------

test("finds the pasted text in either modal layout", () => {
  const rows = [{ type: 1, components: [{ type: 4, custom_id: "update", value: "A" }] }];
  const labels = [{ type: 18, component: { type: 4, custom_id: "update", value: "B" } }];
  assert.equal(modalValue(rows), "A");
  assert.equal(modalValue(labels), "B");
  assert.equal(modalValue([]), null);
});

test("the reply says what happened in plain words", () => {
  const ok = updateReply({ result: { part: 1, parts: 2, bad: 0 }, accepted: 3, duplicates: 1, rejected: 0, tooOld: 0, chars: ["Ana"] });
  assert.match(ok, /3 new entries for Ana/);
  assert.match(ok, /1 entry was already in/);
  assert.match(ok, /part 1 of 2/);
  const dup = updateReply({ result: { part: 1, parts: 1, bad: 0 }, accepted: 0, duplicates: 4, rejected: 0, tooOld: 0, chars: [] });
  assert.match(dup, /already in/);
  assert.match(updateReply({ result: { error: "x" } }), /doesn't look like a Herald update/);
});

// ---------------------------------------------------------------------------
// End to end through the relay, with a real SQLite database standing in for D1
// ---------------------------------------------------------------------------

function fakeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  const statement = (sql, args = []) => ({
    bind: (...a) => statement(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return {
    prepare: (sql) => statement(sql),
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

async function discordRequest(payload, { badSignature = false } = {}) {
  const body = JSON.stringify(payload);
  const timestamp = String(NOW);
  const signature = await crypto.subtle.sign("Ed25519", keys.privateKey, new TextEncoder().encode(timestamp + body));
  const sig = hex(signature);
  return new Request("https://relay.test/v1/discord", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-signature-ed25519": badSignature ? sig.replace(/^./, sig[0] === "a" ? "b" : "a") : sig,
      "x-signature-timestamp": timestamp,
    },
    body,
  });
}

const user = { id: "555", username: "lightosx", global_name: "Lightosx" };
const submit = (text, guild = "g1") => ({
  type: 5,
  guild_id: guild,
  member: { user },
  data: { custom_id: "herald_update", components: [{ type: 1, components: [{ type: 4, custom_id: "update", value: text }] }] },
});

function setup() {
  const env = { DB: fakeD1(), DISCORD_PUBLIC_KEY: publicHex, DISCORD_GUILD_ID: "g1" };
  const call = async (payload, opts) => {
    const res = await worker.fetch(await discordRequest(payload, opts), env);
    return { status: res.status, body: res.status === 200 ? await res.json() : await res.text() };
  };
  return { env, call };
}

test("signature check: accepts Discord's signature and refuses a forged one", async () => {
  const { call } = setup();
  assert.deepEqual((await call({ type: 1 })).body, { type: 1 });
  assert.equal((await call({ type: 1 }, { badSignature: true })).status, 401);
  const req = new Request("https://relay.test/v1/discord", { method: "POST", body: "{}" });
  assert.equal(await verifyDiscord(req, publicHex, "{}"), false);
});

test("/heraldupdate opens the paste window", async () => {
  const { call } = setup();
  const r = await call({ type: 2, guild_id: "g1", member: { user }, data: { name: "heraldupdate" } });
  assert.equal(r.body.type, 9);
  assert.equal(r.body.data.custom_id, "herald_update");
  assert.equal(r.body.data.components[0].components[0].max_length, 4000);
});

test("a paste is stored for the next roll-up, answered privately, and recorded by Discord account", async () => {
  const { env, call } = setup();
  const text = `HERALD1 1/1;@Aldric Stormheart~Stormheart;lv~${T}~41~34~Duskwood~~;dt~${T}~42~34~Duskwood~~`;
  const r = await call(submit(text));
  assert.equal(r.body.type, 4);
  assert.equal(r.body.data.flags, 64);
  assert.match(r.body.data.content, /2 new entries for Aldric Stormheart/);

  const rows = env.DB.raw.prepare("SELECT id, kind, rolled_up, member_id FROM entries ORDER BY id").all();
  assert.equal(rows.length, 2);
  assert.ok(rows.every((row) => row.rolled_up === 0));
  const member = env.DB.raw.prepare("SELECT name, key_hash FROM members").get();
  assert.equal(member.name, "Lightosx (Discord)");
  assert.equal(member.key_hash, "discord:555");

  // Pasting the same update again adds nothing.
  const again = await call(submit(text));
  assert.match(again.body.data.content, /already in/);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM entries").get().n, 2);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM members").get().n, 1);
});

test("an entry already sent by the companion app is not posted twice", async () => {
  const { env, call } = setup();
  env.DB.raw.prepare("INSERT INTO members (name, key_hash, created_at) VALUES ('Aldric Stormheart', 'abc', 0)").run();
  env.DB.raw.prepare(
    "INSERT INTO entries (feed, member_id, id, t, kind, data, received_at) VALUES ('home', 1, ?, ?, 'levels', '{}', ?)"
  ).run(`Aldric Stormheart-Stormheart-${T}-41`, T, NOW);

  const r = await call(submit(`HERALD1 1/1;@Aldric Stormheart~Stormheart;lv~${T}~41~34~Duskwood~~;lv~${T}~43~35~Duskwood~~`));
  assert.match(r.body.data.content, /1 new entry for Aldric Stormheart/);
  assert.match(r.body.data.content, /1 entry was already in/);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM entries").get().n, 2);
});

test("old entries are kept but not announced, and the reply says so", async () => {
  const { env, call } = setup();
  const old = NOW - 13 * 3600;
  const r = await call(submit(`HERALD1 1/1;@Ana~Stormheart;dt~${old}~1~10~Elwynn Forest~~;dt~${T}~2~10~Elwynn Forest~~`));
  assert.match(r.body.data.content, /1 new entry/);
  assert.match(r.body.data.content, /older than 12 hours/);
  const rolled = env.DB.raw.prepare("SELECT rolled_up FROM entries ORDER BY t").all().map((x) => x.rolled_up);
  assert.deepEqual(rolled, [1, 0]);
});

test("refuses other servers, revoked accounts and text that isn't an update", async () => {
  const { env, call } = setup();
  assert.match((await call(submit("HERALD1 1/1;", "other"))).body.data.content, /isn't set up for this server/);
  assert.match((await call(submit("just some words here"))).body.data.content, /doesn't look like/);

  await call(submit(`HERALD1 1/1;@Ana~Stormheart;dt~${T}~1~10~Elwynn Forest~~`));
  env.DB.raw.prepare("UPDATE members SET revoked = 1").run();
  assert.match((await call(submit(`HERALD1 1/1;@Ana~Stormheart;dt~${T}~2~10~Elwynn Forest~~`))).body.data.content, /turned off/);
});

test("the companion app route still works, and skips entries already pasted", async () => {
  const { env, call } = setup();
  await call(submit(`HERALD1 1/1;@Ana~Stormheart;dt~${T}~1~10~Elwynn Forest~~`));

  const key = "hk_test";
  const hash = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  env.DB.raw.prepare("INSERT INTO members (name, key_hash, created_at) VALUES ('Ana', ?, 0)").run(hash);
  const entries = [
    { id: `Ana-Stormheart-${T}-1`, t: T, kind: "deaths", char: "Ana", realm: "Stormheart", level: 10, zone: "Elwynn Forest" },
    { id: `Ana-Stormheart-${T}-2`, t: T, kind: "levels", char: "Ana", realm: "Stormheart", level: 11, zone: "Elwynn Forest" },
  ];
  const res = await worker.fetch(new Request("https://relay.test/v1/entries", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ entries }),
  }), env);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { accepted: 1, duplicates: 1, rejected: 0 });
});
