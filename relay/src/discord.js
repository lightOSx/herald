// Discord slash commands for the Herald app. Discord sends each use of a command to the relay
// over HTTP (the app's Interactions Endpoint URL), signed with the app's key.
//
// Settings (wrangler.toml [vars], not secret):
//   DISCORD_PUBLIC_KEY   checks that requests really come from Discord
//   FEEDS                the Discord servers Herald answers in, one feed each (see feeds.js)

export const UPDATE_COMMAND = {
  name: "heraldupdate",
  description: "Share your Herald entries: paste the update string from /herald in game.",
  type: 1,
};

const MODAL_ID = "herald_update";
const FIELD_ID = "update";

// Interaction and response types used here.
const PING = 1;
const COMMAND = 2;
const MODAL_SUBMIT = 5;
const PONG = 1;
const MESSAGE = 4;
const OPEN_MODAL = 9;
const ONLY_YOU = 64; // message flag: only the person who used the command sees it

const fromHex = (hex) => {
  if (typeof hex !== "string" || !/^([0-9a-fA-F]{2})+$/.test(hex)) return null;
  return new Uint8Array(hex.match(/../g).map((b) => parseInt(b, 16)));
};

async function importKey(raw) {
  try {
    return await crypto.subtle.importKey("raw", raw, { name: "Ed25519" }, false, ["verify"]);
  } catch {
    // Older Workers runtimes only know Ed25519 under this name.
    return crypto.subtle.importKey("raw", raw, { name: "NODE-ED25519", namedCurve: "NODE-ED25519" }, false, ["verify"]);
  }
}

// True if the request carries a valid Discord signature for this body.
export async function verifyDiscord(request, publicKeyHex, body) {
  const signature = fromHex(request.headers.get("x-signature-ed25519"));
  const timestamp = request.headers.get("x-signature-timestamp");
  const key = fromHex(publicKeyHex);
  if (!signature || !timestamp || !key) return false;
  try {
    const cryptoKey = await importKey(key);
    return await crypto.subtle.verify(cryptoKey.algorithm, cryptoKey, signature, new TextEncoder().encode(timestamp + body));
  } catch {
    return false;
  }
}

export const pong = () => ({ type: PONG });

export const reply = (content) => ({
  type: MESSAGE,
  data: { content, flags: ONLY_YOU, allowed_mentions: { parse: [] } },
});

export const updateModal = () => ({
  type: OPEN_MODAL,
  data: {
    custom_id: MODAL_ID,
    title: "Herald update",
    components: [
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: FIELD_ID,
            style: 2,
            label: "Paste your update string (Ctrl+V)",
            placeholder: "In game: /herald, Create Update String, Ctrl+C",
            min_length: 10,
            max_length: 4000,
            required: true,
          },
        ],
      },
    ],
  },
});

// Finds the pasted text in a submitted modal, whichever layout Discord used.
export function modalValue(components, id = FIELD_ID) {
  for (const c of components ?? []) {
    if (c?.custom_id === id && typeof c.value === "string") return c.value;
    const inner = modalValue(c?.components ?? (c?.component ? [c.component] : []), id);
    if (inner !== null) return inner;
  }
  return null;
}

// What kind of interaction this is, in plain terms.
export function classify(interaction) {
  if (interaction?.type === PING) return "ping";
  if (interaction?.type === COMMAND && interaction.data?.name === UPDATE_COMMAND.name) return "update-command";
  if (interaction?.type === MODAL_SUBMIT && interaction.data?.custom_id === MODAL_ID) return "update-submit";
  return "unknown";
}

// The Discord account behind an interaction (in a server it sits under member).
export const interactionUser = (interaction) => interaction?.member?.user ?? interaction?.user ?? null;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// The private reply after a paste.
export function updateReply({ result, accepted, duplicates, rejected, tooOld, chars }) {
  if (result.error) {
    return "That doesn't look like a Herald update. In game, type `/herald`, click **Create Update String**, "
      + "press Ctrl+C, then use `/heraldupdate` here and paste with Ctrl+V.";
  }
  const lines = [];
  const announced = accepted - tooOld;
  if (announced > 0) {
    const who = chars.length ? ` for ${chars.join(", ")}` : "";
    lines.push(`📜 Got it! ${plural(announced, "new entry", "new entries")}${who}. `
      + "They'll appear in the next roll-up, within 30 minutes.");
  } else if (accepted === 0 && duplicates > 0) {
    lines.push("📜 Those entries are already in, so there's nothing new to add.");
  } else if (accepted === 0) {
    lines.push("Nothing in that update could be used. Try making a fresh one in game.");
  }
  if (tooOld > 0) {
    lines.push(`${plural(tooOld, "entry was", "entries were")} older than 12 hours, so `
      + `${tooOld === 1 ? "it's" : "they're"} saved but won't be announced.`);
  }
  if (accepted > 0 && duplicates > 0) {
    lines.push(`${plural(duplicates, "entry was", "entries were")} already in and skipped.`);
  }
  const unusable = rejected + (result.bad ?? 0);
  if (unusable > 0) lines.push(`${plural(unusable, "entry", "entries")} couldn't be read and ${unusable === 1 ? "was" : "were"} left out.`);
  if (result.parts > 1 && result.part < result.parts) {
    lines.push(`This was part ${result.part} of ${result.parts}. In game, click **Next part**, then use \`/heraldupdate\` again.`);
  }
  return lines.join("\n");
}
