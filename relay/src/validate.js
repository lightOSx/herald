// Checks entries sent by companion apps. Anything unexpected is dropped, never stored.

export const KINDS = new Set(["levels", "loot", "deaths", "exploration", "professions", "reputation", "pvp"]);

const MAX_AGE_SECONDS = 30 * 24 * 3600;   // ignore anything older than 30 days
const MAX_FUTURE_SECONDS = 24 * 3600;     // allow for a wrong PC clock

const str = (v, max) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined);
const int = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : undefined);
const bool = (v) => (typeof v === "boolean" ? v : undefined);

// Returns a clean entry, or null if it can't be used.
export function cleanEntry(raw, nowSeconds) {
  if (!raw || typeof raw !== "object") return null;

  const id = str(raw.id, 120);
  const t = int(raw.t, nowSeconds - MAX_AGE_SECONDS, nowSeconds + MAX_FUTURE_SECONDS);
  const kind = KINDS.has(raw.kind) ? raw.kind : undefined;
  const char = str(raw.char, 48);
  if (!id || !t || !kind || !char) return null;

  const e = {
    id,
    t,
    kind,
    char,
    realm: str(raw.realm, 48) ?? "",
    level: int(raw.level, 1, 100),
    zone: str(raw.zone, 80),
  };

  if (Array.isArray(raw.with)) {
    const names = raw.with.map((n) => str(n, 48)).filter(Boolean).slice(0, 5);
    if (names.length) e.with = names;
  }

  switch (kind) {
    case "levels":
      e.level = int(raw.level, 1, 100);
      if (!e.level) return null;
      e.maxLevel = bool(raw.maxLevel);
      break;
    case "loot":
      e.item = str(raw.item, 120);
      e.itemID = int(raw.itemID, 1, 10_000_000);
      e.quality = int(raw.quality, 0, 8);
      e.count = int(raw.count, 1, 10_000) ?? 1;
      if (!e.item) return null;
      break;
    case "exploration":
      e.area = str(raw.area, 80);
      if (!e.area) return null;
      break;
    case "professions":
      e.skill = str(raw.skill, 40);
      e.rank = int(raw.rank, 0, 1000);
      e.learned = bool(raw.learned);
      if (!e.skill || e.rank === undefined) return null;
      break;
    case "reputation":
      e.faction = str(raw.faction, 80);
      e.standing = str(raw.standing, 30);
      e.standingIndex = int(raw.standingIndex, 1, 8);
      if (!e.faction || !e.standing) return null;
      break;
    default:
      break; // deaths and pvp carry nothing extra
  }

  // Drop empty fields so stored rows stay small.
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return e;
}
