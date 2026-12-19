// Turns Herald entries into Discord messages. Pure functions, no I/O, so they can be tested.
//
// Each character gets a section: a bold header, then one line per kind of event.
// "Allied with" goes on each line and names only the people present for those events.
//
//   **Aldric Stormheart** · Level 45 · Tanaris
//   🟩 Looted Pyrite — allied with Brenna Dawnforge and Elowen Starwhisper
//   🧭 Discovered Wavestrider Beach and Lost Rigger Cove
//   💀 Fell in Tanaris

export const GOLD = 0xe6b422;
const MAX_ITEMS_LISTED = 3;
const MAX_PLACES_LISTED = 2;
const MAX_ALLIES_LISTED = 4;
const EMBED_DESC_LIMIT = 4000; // Discord allows 4096; keep a margin
const MAX_LEVEL = 60;

const QUALITY_MARK = { 2: "🟩", 3: "🟦", 4: "🟪", 5: "🟧" };
const ICON = {
  levels: "⬆️",
  loot: "🎒",
  exploration: "🧭",
  professions: "🛠️",
  reputation: "🤝",
  pvp: "⚔️",
  deaths: "💀",
};

// Stop names and item text from being read as Discord formatting.
export function escapeMarkdown(text) {
  return String(text ?? "").replace(/([\\*_`~|>#\[\]()<@:-])/g, "\\$1");
}

function joinAnd(parts) {
  if (parts.length <= 1) return parts.join("");
  return parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1];
}

function plural(n, one, many) {
  return n === 1 ? one : many.replace("#", String(n));
}

// Grey for low levels, warming toward gold as a character climbs.
export function levelColor(level) {
  const l = Math.max(1, Math.min(MAX_LEVEL, Number(level) || 1));
  if (l >= MAX_LEVEL) return 0xfff2b0; // radiant
  if (l <= 10) {
    const v = Math.round(0x60 + (l - 1) * ((0xb0 - 0x60) / 9));
    return (v << 16) | (v << 8) | v;
  }
  // 11..59: from warm grey-brown to gold
  const f = (l - 11) / (59 - 11);
  const r = Math.round(0xb0 + f * (0xe6 - 0xb0));
  const g = Math.round(0xa8 + f * (0xb4 - 0xa8));
  const b = Math.round(0x98 + f * (0x22 - 0x98));
  return (r << 16) | (g << 8) | b;
}

// Group entries by character, keeping first-seen order.
export function groupByCharacter(entries) {
  const groups = new Map();
  for (const e of entries) {
    const key = `${e.char}\u0000${e.realm ?? ""}`;
    if (!groups.has(key)) groups.set(key, { char: e.char, realm: e.realm, entries: [] });
    groups.get(key).entries.push(e);
  }
  return [...groups.values()];
}

function alliesOf(e) {
  return Array.isArray(e.with) ? [...new Set(e.with.map(String))].sort() : [];
}

// Split entries by who was with the player, so "allied with" is only said where it was true.
function byAllies(entries) {
  const sets = new Map();
  for (const e of entries) {
    const allies = alliesOf(e);
    const key = allies.join("\u0000");
    if (!sets.has(key)) sets.set(key, { allies, entries: [] });
    sets.get(key).entries.push(e);
  }
  return [...sets.values()];
}

function alliedText(allies) {
  if (!allies.length) return "";
  const shown = allies.slice(0, MAX_ALLIES_LISTED).map(escapeMarkdown);
  const more = allies.length - shown.length;
  return ` — allied with ${joinAnd(more > 0 ? [...shown, `${more} more`] : shown)}`;
}

function professionPhrase(e) {
  const skill = escapeMarkdown(e.skill);
  if (e.skill === "Riding") return e.rank === 150 ? "Earned epic riding" : "Learned to ride";
  if (e.learned || e.rank === 0) return `Took up ${skill}`;
  return `Reached ${e.rank} in ${skill}`;
}

// The lines for one kind of event from one set of allies. Returns [icon, text] pairs.
function kindLines(kind, entries, name, highlights) {
  switch (kind) {
    case "levels": {
      const top = Math.max(...entries.map((e) => Number(e.level) || 0));
      if (top >= MAX_LEVEL) {
        highlights.push(`🌟 ${name} reached level ${top}! Radiant!`);
        return [];
      }
      return [[ICON.levels, entries.length === 1 ? `Reached level ${top}` : `Climbed to level ${top}`]];
    }
    case "loot": {
      if (entries.length === 1) {
        const e = entries[0];
        const count = e.count > 1 ? ` x${e.count}` : "";
        return [[QUALITY_MARK[e.quality] ?? ICON.loot, `Looted ${escapeMarkdown(e.item)}${count}`]];
      }
      const named = entries.slice(0, MAX_ITEMS_LISTED).map((e) => {
        const mark = QUALITY_MARK[e.quality] ?? "";
        const count = e.count > 1 ? ` x${e.count}` : "";
        return `${mark} ${escapeMarkdown(e.item)}${count}`.trim();
      });
      const more = entries.length - named.length;
      return [[ICON.loot, `Looted ${joinAnd(more > 0 ? [...named, `${more} more`] : named)}`]];
    }
    case "exploration":
      return [[
        ICON.exploration,
        entries.length <= MAX_PLACES_LISTED
          ? `Discovered ${joinAnd(entries.map((e) => escapeMarkdown(e.area)))}`
          : `Discovered ${entries.length} places`,
      ]];
    case "professions":
      return entries.map((e) => [ICON.professions, professionPhrase(e)]);
    case "reputation": {
      const lines = [];
      for (const e of entries) {
        const faction = escapeMarkdown(e.faction);
        if (e.standingIndex === 8) highlights.push(`👑 ${name} is Exalted with ${faction}!`);
        else lines.push([ICON.reputation, `Became ${escapeMarkdown(e.standing)} with ${faction}`]);
      }
      return lines;
    }
    case "pvp":
      return [[ICON.pvp, plural(entries.length, "Earned an honorable kill", "Earned # honorable kills")]];
    case "deaths": {
      if (entries.length > 1) return [[ICON.deaths, `Fell ${entries.length} times`]];
      const zone = entries[0].zone;
      return [[ICON.deaths, zone ? `Fell in ${escapeMarkdown(zone)}` : "Fell"]];
    }
    default:
      return [];
  }
}

// One character's section (header plus a line per kind of event), and any headline
// moments (level 60, Exalted), which go at the top of the post instead.
export function describeCharacter(group) {
  const name = `**${escapeMarkdown(group.char)}**`;
  const highlights = [];
  const lines = [];

  for (const kind of Object.keys(ICON)) {
    const ofKind = group.entries.filter((e) => e.kind === kind);
    if (!ofKind.length) continue;
    for (const set of byAllies(ofKind)) {
      for (const [icon, text] of kindLines(kind, set.entries, name, highlights)) {
        lines.push(`${icon} ${text}${alliedText(set.allies)}`);
      }
    }
  }

  if (!lines.length) return { section: null, highlights };

  // Header: highest level reached and the most recent zone in this batch.
  const level = Math.max(...group.entries.map((e) => Number(e.level) || 0));
  const latest = group.entries.reduce((a, b) => ((Number(b.t) || 0) >= (Number(a.t) || 0) ? b : a));
  const header = [name];
  if (level > 0) header.push(`Level ${level}`);
  if (latest.zone) header.push(escapeMarkdown(latest.zone));

  return { section: [header.join(" · "), ...lines].join("\n"), highlights };
}

// Pack blocks (sections) into embed-sized chunks, never splitting a block.
function chunkBlocks(blocks) {
  const chunks = [];
  let current = "";
  for (const block of blocks) {
    const next = current ? `${current}\n\n${block}` : block;
    if (next.length > EMBED_DESC_LIMIT && current) {
      chunks.push(current);
      current = block;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function describeAll(groups) {
  const highlights = [];
  const sections = [];
  for (const group of groups) {
    const { section, highlights: h } = describeCharacter(group);
    highlights.push(...h);
    if (section) sections.push(section);
  }
  return { highlights, sections };
}

// The 30-minute roll-up: returns an array of webhook payloads (usually one).
export function buildRollup(entries) {
  if (!entries.length) return [];
  const { highlights, sections } = describeAll(groupByCharacter(entries));
  const blocks = [...(highlights.length ? [highlights.join("\n")] : []), ...sections];
  if (!blocks.length) return [];
  const topLevel = Math.max(1, ...entries.map((e) => Number(e.level) || 1));
  return chunkBlocks(blocks).map((description) => ({
    embeds: [{ description, color: levelColor(topLevel) }],
  }));
}

// The nightly recap: totals for the day, then a section per character, busiest first.
export function buildRecap(entries, dateLabel) {
  const totals = { levels: 0, loot: 0, exploration: 0, professions: 0, reputation: 0, pvp: 0, deaths: 0 };
  for (const e of entries) if (e.kind in totals) totals[e.kind] += 1;

  const groups = groupByCharacter(entries);
  if (!groups.length) {
    return [{
      embeds: [{
        title: `The Night's Chronicle — ${dateLabel}`,
        description: "A quiet day on the road. Rest well, champions.",
        color: GOLD,
      }],
    }];
  }

  const summary = [];
  if (totals.levels) summary.push(plural(totals.levels, "1 level gained", "# levels gained"));
  if (totals.loot) summary.push(plural(totals.loot, "1 notable item", "# notable items"));
  if (totals.exploration) summary.push(plural(totals.exploration, "1 place discovered", "# places discovered"));
  if (totals.professions) summary.push(plural(totals.professions, "1 craft milestone", "# craft milestones"));
  if (totals.reputation) summary.push(plural(totals.reputation, "1 new standing", "# new standings"));
  if (totals.pvp) summary.push(plural(totals.pvp, "1 honorable kill", "# honorable kills"));
  if (totals.deaths) summary.push(plural(totals.deaths, "1 fall", "# falls"));

  const intro =
    `${plural(groups.length, "1 champion", "# champions")} walked the road today: ` + summary.join(" · ");

  groups.sort((a, b) => b.entries.length - a.entries.length);
  const { highlights, sections } = describeAll(groups);

  const blocks = [intro, ...(highlights.length ? [highlights.join("\n")] : []), ...sections];
  return chunkBlocks(blocks).map((description, i) => ({
    embeds: [{
      ...(i === 0 ? { title: `The Night's Chronicle — ${dateLabel}` } : {}),
      description,
      color: GOLD,
    }],
  }));
}
