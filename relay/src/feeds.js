// Feeds: one Discord server = one feed, so each community only sees its own members.
//
// wrangler.toml [vars]:  FEEDS = "paladins:<server id>,emberlight:<server id>"
// The first feed is the home feed. Its webhook is the secret DISCORD_WEBHOOK_URL; every other
// feed's is DISCORD_WEBHOOK_URL_<NAME IN CAPITALS> (e.g. DISCORD_WEBHOOK_URL_EMBERLIGHT).
//
// A /heraldupdate paste goes to the feed of the server it was typed in. The companion app has no
// server, so its entries go to the member's own feed list (members.feeds, e.g.
// "paladins,emberlight"), or to the home feed when that is empty.
//
// Older setups with only DISCORD_GUILD_ID get one feed named "home".

const NAME = /^[a-z0-9_]{1,32}$/;

export function feedsFrom(env) {
  const raw = env.FEEDS || `home:${env.DISCORD_GUILD_ID ?? ""}`;
  const feeds = [];
  for (const part of String(raw).split(",")) {
    const [name = "", guild = ""] = part.split(":").map((s) => s.trim());
    if (NAME.test(name) && !feeds.some((f) => f.name === name)) feeds.push({ name, guild });
  }
  return feeds.map((f, i) => ({
    ...f,
    webhook: env[`DISCORD_WEBHOOK_URL_${f.name.toUpperCase()}`] || (i === 0 ? env.DISCORD_WEBHOOK_URL : undefined),
  }));
}

// The feed for a Discord server, or null if Herald doesn't serve that server.
// A feed with no server ID set accepts any server (only sensible with a single feed).
export function feedForGuild(feeds, guildId) {
  return feeds.find((f) => f.guild && f.guild === guildId) ?? feeds.find((f) => !f.guild) ?? null;
}

// The feeds a companion-app member's entries go to.
export function memberFeeds(feeds, stored) {
  const wanted = String(stored ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const names = feeds.filter((f) => wanted.includes(f.name)).map((f) => f.name);
  return names.length ? names : [feeds[0].name];
}

// Checks a requested feed list against the configured feeds; returns the clean "a,b" text or null.
export function cleanFeedList(feeds, requested) {
  const list = (Array.isArray(requested) ? requested : String(requested ?? "").split(","))
    .map((s) => String(s).trim())
    .filter(Boolean);
  if (!list.length || list.some((n) => !feeds.some((f) => f.name === n))) return null;
  return [...new Set(list)].join(",");
}
