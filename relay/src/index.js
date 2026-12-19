// Herald relay: receives entries from members' companion apps, posts a roll-up to Discord
// every 30 minutes and a recap each night. Runs on Cloudflare Workers (free plan).
//
// Secrets (set with `npx wrangler secret put NAME`, never stored in this repo):
//   DISCORD_WEBHOOK_URL  the #activity-feed webhook
//   ADMIN_TOKEN          lets the owner create and revoke member keys
// Settings (wrangler.toml [vars]): RECAP_TIMEZONE, RECAP_HOUR, DISCORD_PUBLIC_KEY, DISCORD_GUILD_ID
//
// Members without the companion app can paste an update string with /heraldupdate in Discord;
// Discord sends that to POST /v1/discord (see discord.js and update.js).

import { buildRollup, buildRecap } from "./format.js";
import { cleanEntry } from "./validate.js";
import { probe } from "./blizzard.js";
import { parseUpdate } from "./update.js";
import {
  verifyDiscord, classify, pong, reply, updateModal, modalValue, interactionUser, updateReply,
} from "./discord.js";

const MAX_BODY_BYTES = 512 * 1024;
const MAX_ENTRIES_PER_REQUEST = 500;
const MAX_ENTRIES_PER_MEMBER_PER_DAY = 3000;
const ANNOUNCE_WINDOW_SECONDS = 12 * 3600;  // older entries are stored but not announced
const ROLLUP_BATCH = 1000;
const DAY = 24 * 3600;

const now = () => Math.floor(Date.now() / 1000);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function newKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return "hk_" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function bearer(request) {
  const h = request.headers.get("authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

// Compare secrets without leaking how much matched through timing.
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function memberFromRequest(request, env) {
  const key = bearer(request);
  if (!key.startsWith("hk_")) return null;
  const hash = await sha256Hex(key);
  return env.DB.prepare("SELECT id, name FROM members WHERE key_hash = ? AND revoked = 0").bind(hash).first();
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

// Checks and stores entries for a member, from the companion app or a /heraldupdate paste.
// An entry ID already stored by anyone is skipped, so the same entry arriving both ways posts once.
async function storeEntries(env, memberId, raw) {
  const ts = now();
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM entries WHERE member_id = ? AND received_at > ?"
  ).bind(memberId, ts - DAY).first();
  if ((recent?.n ?? 0) + raw.length > MAX_ENTRIES_PER_MEMBER_PER_DAY) {
    return { error: "daily limit reached" };
  }

  const clean = [];
  let rejected = 0;
  for (const r of raw) {
    const e = cleanEntry(r, ts);
    if (e) clean.push(e);
    else rejected++;
  }

  let accepted = 0;
  let tooOld = 0;
  if (clean.length) {
    const insert = env.DB.prepare(
      "INSERT OR IGNORE INTO entries (member_id, id, t, kind, data, received_at, rolled_up) "
      + "SELECT ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM entries WHERE id = ?)"
    );
    const old = (e) => ts - e.t > ANNOUNCE_WINDOW_SECONDS;
    const results = await env.DB.batch(
      clean.map((e) => insert.bind(memberId, e.id, e.t, e.kind, JSON.stringify(e), ts, old(e) ? 1 : 0, e.id))
    );
    results.forEach((r, i) => {
      if ((r.meta?.changes ?? 0) > 0) {
        accepted++;
        if (old(clean[i])) tooOld++;
      }
    });
  }

  return { accepted, duplicates: clean.length - accepted, rejected, tooOld };
}

async function handleEntries(request, env) {
  const member = await memberFromRequest(request, env);
  if (!member) return json({ error: "unknown or revoked member key" }, 401);

  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return json({ error: "too large" }, 413);

  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: "not JSON" }, 400);
  }
  const raw = Array.isArray(body?.entries) ? body.entries : null;
  if (!raw) return json({ error: "expected { entries: [...] }" }, 400);
  if (raw.length > MAX_ENTRIES_PER_REQUEST) return json({ error: "too many entries in one request" }, 413);

  const r = await storeEntries(env, member.id, raw);
  if (r.error) return json({ error: r.error }, 429);
  return json({ accepted: r.accepted, duplicates: r.duplicates, rejected: r.rejected });
}

// ---------------------------------------------------------------------------
// Discord: /heraldupdate
// ---------------------------------------------------------------------------

// Each Discord account that pastes an update gets a member row, created on first use.
// Its key_hash holds "discord:<user id>", which no real key can ever match (real ones are hex
// hashes). That row is the private record of who submitted what, and lets the owner revoke them.
async function discordMember(env, user) {
  const tag = `discord:${user.id}`;
  const name = `${String(user.global_name || user.username || "unknown").slice(0, 48)} (Discord)`;
  return env.DB.prepare(
    "INSERT INTO members (name, key_hash, created_at) VALUES (?, ?, ?) "
    + "ON CONFLICT(key_hash) DO UPDATE SET name = excluded.name RETURNING id, revoked"
  ).bind(name, tag, now()).first();
}

async function handleInteraction(request, env) {
  const body = await request.text();
  if (!(await verifyDiscord(request, env.DISCORD_PUBLIC_KEY, body))) {
    return new Response("invalid request signature", { status: 401 });
  }
  const interaction = JSON.parse(body);
  const kind = classify(interaction);
  if (kind === "ping") return json(pong());

  if (env.DISCORD_GUILD_ID && interaction.guild_id !== env.DISCORD_GUILD_ID) {
    return json(reply("Herald only works in its home server."));
  }
  if (kind === "update-command") return json(updateModal());
  if (kind !== "update-submit") return json(reply("Herald doesn't know that one."));

  const user = interactionUser(interaction);
  if (!user?.id) return json(reply("Discord didn't say who you are, so Herald can't take this update."));

  const result = parseUpdate(modalValue(interaction.data?.components));
  if (result.error) return json(reply(updateReply({ result })));
  if (result.entries.length > MAX_ENTRIES_PER_REQUEST) {
    return json(reply("That update is too big. Make a fresh one in game; Herald splits big ones into parts."));
  }

  const member = await discordMember(env, user);
  if (!member || member.revoked) return json(reply("Your updates are turned off. Ask a server admin."));

  const stored = await storeEntries(env, member.id, result.entries);
  if (stored.error) return json(reply("You've reached today's limit for updates. Try again tomorrow."));

  const chars = [...new Set(result.entries.map((e) => e.char))].slice(0, 5);
  return json(reply(updateReply({ result, chars, ...stored })));
}

async function handleAdmin(request, env, path) {
  if (!env.ADMIN_TOKEN || !safeEqual(bearer(request), env.ADMIN_TOKEN)) {
    return json({ error: "not allowed" }, 403);
  }

  if (path === "/v1/admin/members" && request.method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT id, name, created_at, revoked FROM members ORDER BY id"
    ).all();
    return json({ members: results });
  }

  if (path === "/v1/admin/members" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 60) : "";
    if (!name) return json({ error: "name required" }, 400);
    const key = newKey();
    const row = await env.DB.prepare(
      "INSERT INTO members (name, key_hash, created_at) VALUES (?, ?, ?) RETURNING id"
    ).bind(name, await sha256Hex(key), now()).first();
    // The key is shown once, here. Only its hash is kept.
    return json({ id: row.id, name, key });
  }

  const revoke = path.match(/^\/v1\/admin\/members\/(\d+)\/revoke$/);
  if (revoke && request.method === "POST") {
    const r = await env.DB.prepare("UPDATE members SET revoked = 1 WHERE id = ?").bind(Number(revoke[1])).run();
    return json({ revoked: (r.meta?.changes ?? 0) > 0 });
  }

  if (path === "/v1/admin/rollup" && request.method === "POST") {
    return json(await runRollup(env));
  }

  if (path === "/v1/admin/recap" && request.method === "POST") {
    return json(await runRecap(env, true));
  }

  if (path === "/v1/admin/blizzard-probe" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    return json(await probe(env, {
      name: String(body.name ?? ""),
      realmId: Number(body.realmId) || undefined,
      realmName: body.realmName ? String(body.realmName) : undefined,
    }));
  }

  return json({ error: "not found" }, 404);
}

// ---------------------------------------------------------------------------
// Discord
// ---------------------------------------------------------------------------

async function postToDiscord(env, payload) {
  const body = JSON.stringify({
    username: "Herald",
    allowed_mentions: { parse: [] },   // never ping anyone, whatever the text says
    ...payload,
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(env.DISCORD_WEBHOOK_URL + "?wait=true", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    if (res.ok) return;
    if (res.status === 429) {
      const retry = Number((await res.json().catch(() => ({}))).retry_after ?? 2);
      await new Promise((r) => setTimeout(r, Math.min(retry, 10) * 1000));
      continue;
    }
    throw new Error(`Discord said ${res.status}: ${await res.text()}`);
  }
  throw new Error("Discord kept rate limiting");
}

// ---------------------------------------------------------------------------
// Scheduled jobs
// ---------------------------------------------------------------------------

async function runRollup(env) {
  const { results } = await env.DB.prepare(
    "SELECT member_id, id, data FROM entries WHERE rolled_up = 0 ORDER BY t LIMIT ?"
  ).bind(ROLLUP_BATCH).all();
  if (!results.length) return { posted: 0 };

  const entries = results.map((r) => JSON.parse(r.data));
  for (const payload of buildRollup(entries)) {
    await postToDiscord(env, payload);
  }

  const mark = env.DB.prepare("UPDATE entries SET rolled_up = 1 WHERE member_id = ? AND id = ?");
  await env.DB.batch(results.map((r) => mark.bind(r.member_id, r.id)));
  return { posted: results.length };
}

// Local date and hour in the recap time zone (handles daylight saving).
function localClock(timeZone, date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date).map((p) => [p.type, p.value])
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

function dayLabel(timeZone, date) {
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long", month: "long", day: "numeric" }).format(date);
}

async function runRecap(env, force = false) {
  const timeZone = env.RECAP_TIMEZONE || "America/New_York";
  const hour = Number(env.RECAP_HOUR ?? 2);
  const clock = localClock(timeZone);
  if (!force && clock.hour !== hour) return { recap: "not time" };

  const last = await env.DB.prepare("SELECT value FROM state WHERE key = 'last_recap'").first();
  if (!force && last?.value === clock.date) return { recap: "already posted" };

  // The recap covers the day that just ended: the last 24 hours of entries.
  const since = now() - DAY;
  const { results } = await env.DB.prepare(
    "SELECT data FROM entries WHERE t > ? ORDER BY t"
  ).bind(since).all();
  const entries = results.map((r) => JSON.parse(r.data));

  const label = dayLabel(timeZone, new Date(Date.now() - 3 * 3600 * 1000)); // name it for the evening before
  for (const payload of buildRecap(entries, label)) {
    await postToDiscord(env, payload);
  }
  await env.DB.prepare(
    "INSERT INTO state (key, value) VALUES ('last_recap', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).bind(clock.date).run();
  return { recap: "posted", entries: entries.length };
}

// ---------------------------------------------------------------------------

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "");
    try {
      if (path === "/v1/health") return json({ ok: true });
      if (path === "/v1/me" && request.method === "GET") {
        const member = await memberFromRequest(request, env);
        return member ? json({ name: member.name }) : json({ error: "unknown or revoked member key" }, 401);
      }
      if (path === "/v1/entries" && request.method === "POST") return await handleEntries(request, env);
      if (path === "/v1/discord" && request.method === "POST") return await handleInteraction(request, env);
      if (path.startsWith("/v1/admin/")) return await handleAdmin(request, env, path);
      return json({ error: "not found" }, 404);
    } catch (err) {
      console.error(err);
      return json({ error: "server error" }, 500);
    }
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      (async () => {
        try {
          await runRollup(env);
        } catch (err) {
          console.error("roll-up failed", err);
        }
        try {
          await runRecap(env);
        } catch (err) {
          console.error("recap failed", err);
        }
      })()
    );
  },
};

// Exposed for tests.
export { localClock };
