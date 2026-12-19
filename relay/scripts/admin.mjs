// Owner tools for the Herald relay: create, list and revoke member keys, or post on demand.
//
//   npm run admin -- add "Aldric Stormheart"     create a key for a member (shown once)
//   npm run admin -- list                   list members (and the feeds they post to)
//   npm run admin -- feeds 3 paladins,emberlight   send member 3's companion entries to these feeds
//   npm run admin -- revoke 3               turn off member 3's key
//   npm run admin -- rollup                 post the roll-up now (for testing)
//   npm run admin -- recap                  post a recap now (for testing)
//   npm run admin -- register               register /heraldupdate in every feed's Discord server
//                                           (once per new server, or after changing the command)
//
// Needs the relay address and admin token. Put them in a file named .admin in this folder
// (it is git-ignored):
//   RELAY_URL=https://herald-relay.<your-subdomain>.workers.dev
//   ADMIN_TOKEN=<the token you set with wrangler secret put ADMIN_TOKEN>
//   DISCORD_BOT_TOKEN=<Developer Portal, Bot, Reset Token; only needed for register>

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { UPDATE_COMMAND } from "../src/discord.js";

const here = dirname(fileURLToPath(import.meta.url));

// Reads a [vars] value from wrangler.toml, so the app and server IDs live in one place.
function wranglerVar(name) {
  const toml = readFileSync(join(here, "..", "wrangler.toml"), "utf8");
  return toml.match(new RegExp(`^${name}\\s*=\\s*"([^"]*)"`, "m"))?.[1];
}

// The Discord servers in FEEDS ("name:server id,..."), or the older single DISCORD_GUILD_ID.
function feedServers() {
  const feeds = wranglerVar("FEEDS");
  if (!feeds) {
    const guild = wranglerVar("DISCORD_GUILD_ID");
    return guild ? [{ name: "home", guild }] : [];
  }
  return feeds.split(",").map((p) => p.split(":").map((x) => x.trim())).filter(([, g]) => g).map(([name, guild]) => ({ name, guild }));
}

async function registerCommands(config) {
  const appId = wranglerVar("DISCORD_APPLICATION_ID");
  const servers = feedServers();
  if (!config.DISCORD_BOT_TOKEN) {
    console.error("Missing DISCORD_BOT_TOKEN in relay/.admin (Developer Portal, Bot, Reset Token).");
    process.exit(1);
  }
  if (!appId || !servers.length) {
    console.error("Missing DISCORD_APPLICATION_ID or FEEDS in wrangler.toml.");
    process.exit(1);
  }
  let failed = false;
  for (const { name, guild } of servers) {
    // PUT replaces this server's Herald commands with exactly this list.
    const res = await fetch(`https://discord.com/api/v10/applications/${appId}/guilds/${guild}/commands`, {
      method: "PUT",
      headers: { authorization: `Bot ${config.DISCORD_BOT_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify([UPDATE_COMMAND]),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      console.log(`${name}: registered ${data.map((c) => "/" + c.name).join(", ")}`);
    } else {
      failed = true;
      const hint = res.status === 403 ? " (add Herald to that server first)" : "";
      console.error(`${name}: Discord said ${res.status}: ${data.message ?? JSON.stringify(data)}${hint}`);
    }
  }
  if (failed) process.exit(1);
}

function loadConfig() {
  const config = {
    RELAY_URL: process.env.RELAY_URL,
    ADMIN_TOKEN: process.env.ADMIN_TOKEN,
    DISCORD_BOT_TOKEN: process.env.DISCORD_BOT_TOKEN,
  };
  try {
    for (const line of readFileSync(join(here, "..", ".admin"), "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
      if (m && !config[m[1]]) config[m[1]] = m[2];
    }
  } catch {
    // no .admin file; rely on environment variables
  }
  if (!config.RELAY_URL || !config.ADMIN_TOKEN) {
    console.error("Missing RELAY_URL or ADMIN_TOKEN. Create relay/.admin (see the top of this script).");
    process.exit(1);
  }
  config.RELAY_URL = config.RELAY_URL.replace(/\/+$/, "");
  return config;
}

async function call(config, method, path, body) {
  const res = await fetch(config.RELAY_URL + path, {
    method,
    headers: { authorization: `Bearer ${config.ADMIN_TOKEN}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`Relay said ${res.status}:`, data.error ?? data);
    process.exit(1);
  }
  return data;
}

const [command, ...args] = process.argv.slice(2);
const config = loadConfig();

switch (command) {
  case "add": {
    const name = args.join(" ").trim();
    if (!name) {
      console.error('Usage: npm run admin -- add "Member name"');
      process.exit(1);
    }
    const r = await call(config, "POST", "/v1/admin/members", { name });
    console.log(`Member #${r.id}: ${r.name}`);
    console.log(`Key (send privately, shown only once): ${r.key}`);
    break;
  }
  case "list": {
    const r = await call(config, "GET", "/v1/admin/members");
    for (const m of r.members) {
      const when = new Date(m.created_at * 1000).toISOString().slice(0, 10);
      const feeds = m.name.endsWith("(Discord)") ? "" : `  feeds: ${m.feeds || r.feeds?.[0] || "home"}`;
      console.log(`#${m.id}  ${m.name}  (added ${when})${feeds}${m.revoked ? "  REVOKED" : ""}`);
    }
    if (!r.members.length) console.log("No members yet.");
    break;
  }
  case "revoke": {
    const r = await call(config, "POST", `/v1/admin/members/${Number(args[0])}/revoke`);
    console.log(r.revoked ? "Revoked." : "No member with that number.");
    break;
  }
  case "feeds": {
    const [id, list] = args;
    if (!Number(id) || !list) {
      console.error("Usage: npm run admin -- feeds <member number> paladins,emberlight");
      process.exit(1);
    }
    const r = await call(config, "POST", `/v1/admin/members/${Number(id)}/feeds`, { feeds: list });
    console.log(r.updated ? `Member #${Number(id)} now posts to: ${r.feeds}` : "No member with that number.");
    break;
  }
  case "rollup":
    console.log(await call(config, "POST", "/v1/admin/rollup"));
    break;
  case "recap":
    console.log(await call(config, "POST", "/v1/admin/recap"));
    break;
  case "probe": {
    // npm run admin -- probe "Aldric Stormheart" 91 [RealmName]
    const [name, realmId, realmName] = args;
    const r = await call(config, "POST", "/v1/admin/blizzard-probe", { name, realmId, realmName });
    console.log(JSON.stringify(r, null, 2));
    break;
  }
  case "register":
    await registerCommands(config);
    break;
  default:
    console.log("Commands: add <name>, list, feeds <number> <a,b>, revoke <number>, rollup, recap, register");
}
