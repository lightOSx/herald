// Blizzard web API: finding out whether World of Warcraft: Forever characters can be looked up.
// Uses the owner's develop.battle.net client (secrets BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET).

const OAUTH_URL = "https://oauth.battle.net/token";
const API_BASE = "https://us.api.blizzard.com";

// Game versions Blizzard's API has used, plus guesses for Forever.
const FLAVORS = [
  "", // retail
  "classic",
  "classic1x",
  "classicann",
  "forever",
  "classicforever",
  "classic-forever",
  "classicfx",
  "classichc",
  "classicsod",
];

export async function getToken(env) {
  if (!env.BLIZZARD_CLIENT_ID || !env.BLIZZARD_CLIENT_SECRET) throw new Error("Blizzard API secrets are not set");
  const res = await fetch(OAUTH_URL, {
    method: "POST",
    headers: {
      authorization: "Basic " + btoa(`${env.BLIZZARD_CLIENT_ID}:${env.BLIZZARD_CLIENT_SECRET}`),
      "content-type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!res.ok) throw new Error(`Blizzard login failed: ${res.status}`);
  return (await res.json()).access_token;
}

async function api(token, path, namespace) {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`${API_BASE}${path}${sep}namespace=${namespace}&locale=en_US`, {
    headers: { authorization: `Bearer ${token}` },
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    // not JSON
  }
  return { status: res.status, body };
}

// Ways a two-word name might be written in a profile address.
function nameVariants(name) {
  const lower = name.toLowerCase().trim();
  return [...new Set([lower, lower.replace(/\s+/g, "-"), lower.replace(/\s+/g, ""), lower.split(/\s+/)[0]])];
}

/**
 * Tries each game version: is there a realm list, does it contain our realm, and can our
 * character be found? Returns only status codes and public profile facts.
 */
export async function probe(env, { name, realmId, realmName }) {
  const token = await getToken(env);
  const results = [];
  for (const flavor of FLAVORS) {
    const dynamic = flavor ? `dynamic-${flavor}-us` : "dynamic-us";
    const profileNs = flavor ? `profile-${flavor}-us` : "profile-us";
    const index = await api(token, "/data/wow/realm/index", dynamic);
    const row = { flavor: flavor || "retail", realmList: index.status };

    if (index.status === 200 && Array.isArray(index.body?.realms)) {
      const realms = index.body.realms;
      row.realmCount = realms.length;
      const match = realms.find(
        (r) => r.id === realmId || (realmName && String(r.name).toLowerCase() === realmName.toLowerCase())
      );
      if (match) {
        row.realm = { id: match.id, name: match.name, slug: match.slug };
        row.lookups = [];
        for (const variant of nameVariants(name)) {
          const p = await api(token, `/profile/wow/character/${match.slug}/${encodeURIComponent(variant)}`, profileNs);
          const lookup = { tried: variant, status: p.status };
          if (p.status === 200) {
            lookup.character = { name: p.body?.name, level: p.body?.level, realm: p.body?.realm?.name, faction: p.body?.faction?.name };
          }
          row.lookups.push(lookup);
          if (p.status === 200) break;
        }
      } else if (realms.length <= 40) {
        row.someRealms = realms.slice(0, 40).map((r) => `${r.id}:${r.name}`);
      }
    }
    results.push(row);
  }
  return results;
}
