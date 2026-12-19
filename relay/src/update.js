// Reads the update strings members paste into Discord with /heraldupdate.
// Herald builds them in addon/Herald/Recorder.lua (Recorder.BuildUpdate); keep the two in step.
//
//   HERALD1 <part>/<parts>;@<char>~<realm>;<entry>;<entry>;@<other char>~<realm>;<entry>...
//   entry: <kind>~<time>~<seq>~<level>~<zone>~<with>[~<kind fields>]
//
// Values escape % ~ ; , and line breaks as %XX. The result is entries in the same shape the
// companion app sends, so they go through the same checks (validate.js) and roll-ups.

const KINDS = {
  lv: "levels",
  lt: "loot",
  dt: "deaths",
  ex: "exploration",
  pr: "professions",
  rp: "reputation",
  hk: "pvp",
};

const unescape = (s) => s.replace(/%([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const num = (s) => (s === undefined || s === "" ? undefined : Number(s));

// Herald's entry ID: name-realm(without spaces)-time-seq. Rebuilding it here means a pasted
// entry and the same entry sent by the companion app are recognized as one.
export const entryId = (char, realm, t, seq) => `${char}-${realm.replace(/\s/g, "")}-${t}-${seq}`;

// Returns { part, parts, entries, bad } or { error } when the text is not an update string.
export function parseUpdate(text) {
  if (typeof text !== "string") return { error: "empty" };
  const start = text.indexOf("HERALD1 ");
  if (start < 0) return { error: "not an update" };

  // Herald never puts raw line breaks in a string, so any here came from the paste.
  const segments = text.slice(start).replace(/[\r\n]+/g, "").trim().split(";");
  const head = segments.shift().trim().match(/^HERALD1 (\d+)\/(\d+)$/);
  if (!head) return { error: "not an update" };

  let char = null;
  let realm = "";
  const entries = [];
  let bad = 0;

  for (const seg of segments) {
    if (!seg) continue;
    if (seg.startsWith("@")) {
      const [c = "", r = ""] = seg.slice(1).split("~");
      char = unescape(c) || null;
      realm = unescape(r);
      continue;
    }

    const f = seg.split("~");
    const kind = KINDS[f[0]];
    const t = num(f[1]);
    const seq = num(f[2]);
    if (!char || !kind || !Number.isInteger(t) || !Number.isInteger(seq)) {
      bad++;
      continue;
    }

    const e = { id: entryId(char, realm, t, seq), t, kind, char, realm };
    if (f[3]) e.level = num(f[3]);
    if (f[4]) e.zone = unescape(f[4]);
    if (f[5]) e.with = f[5].split(",").map(unescape);

    switch (kind) {
      case "levels":
        if (f[6] === "1") e.maxLevel = true;
        break;
      case "loot":
        e.item = unescape(f[6] ?? "");
        e.itemID = num(f[7]);
        e.quality = num(f[8]);
        e.count = num(f[9]) ?? 1;
        break;
      case "exploration":
        e.area = unescape(f[6] ?? "");
        break;
      case "professions":
        e.skill = unescape(f[6] ?? "");
        e.rank = num(f[7]);
        if (f[8] === "1") e.learned = true;
        break;
      case "reputation":
        e.faction = unescape(f[6] ?? "");
        e.standing = unescape(f[7] ?? "");
        e.standingIndex = num(f[8]);
        break;
      default:
        break; // deaths and honorable kills carry nothing extra
    }
    entries.push(e);
  }

  return { part: Number(head[1]), parts: Number(head[2]), entries, bad };
}
