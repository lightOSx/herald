import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRollup, buildRecap, describeCharacter, escapeMarkdown, levelColor } from "../src/format.js";
import { cleanEntry } from "../src/validate.js";
import { localClock } from "../src/index.js";

const T = 1797448562;
const base = { char: "Aldric Stormheart", realm: "Stormheart", t: T, zone: "Tanaris", level: 44 };
let n = 0;
const entry = (kind, extra = {}) => ({ ...base, id: `x-${++n}`, kind, ...extra });

const sectionOf = (char, entries) => describeCharacter({ char, entries }).section;

test("a section has a header with level and latest zone", () => {
  const s = sectionOf("Aldric Stormheart", [
    entry("levels", { level: 45, zone: "Riverglades", t: T }),
    entry("deaths", { level: 45, zone: "Tanaris", t: T + 60 }),
  ]);
  assert.equal(s, "**Aldric Stormheart** · Level 45 · Tanaris\n⬆️ Reached level 45\n💀 Fell in Tanaris");
});

test("several level-ups say climbed to the highest", () => {
  const s = sectionOf("Ana", [entry("levels", { level: 45 }), entry("levels", { level: 46 })]);
  assert.equal(s.split("\n")[1], "⬆️ Climbed to level 46");
});

test("level 60 becomes a radiant highlight, not a plain line", () => {
  const { section, highlights } = describeCharacter({ char: "Ana", entries: [entry("levels", { level: 60 })] });
  assert.equal(section, null);
  assert.deepEqual(highlights, ["🌟 **Ana** reached level 60! Radiant!"]);
});

test("one item leads with its quality mark", () => {
  const s = sectionOf("Ana", [entry("loot", { item: "Pyrite", quality: 2 })]);
  assert.equal(s.split("\n")[1], "🟩 Looted Pyrite");
});

test("loot lists up to three items with quality marks, then a count", () => {
  const items = ["A", "B", "C", "D", "E"].map((item) => entry("loot", { item, quality: 4 }));
  assert.equal(sectionOf("Ana", items).split("\n")[1], "🎒 Looted 🟪 A, 🟪 B, 🟪 C and 2 more");
});

test("honorable kills are counted, never listed", () => {
  const kills = Array.from({ length: 7 }, () => entry("pvp"));
  assert.equal(sectionOf("Ana", kills).split("\n")[1], "⚔️ Earned 7 honorable kills");
  assert.equal(sectionOf("Ana", [entry("pvp")]).split("\n")[1], "⚔️ Earned an honorable kill");
});

test("many discoveries are counted", () => {
  const places = ["A", "B", "C"].map((area) => entry("exploration", { area }));
  assert.equal(sectionOf("Ana", places).split("\n")[1], "🧭 Discovered 3 places");
});

test("professions, riding and reputation", () => {
  const { section, highlights } = describeCharacter({
    char: "Ana",
    entries: [
      entry("professions", { skill: "Mining", rank: 0, learned: true }),
      entry("professions", { skill: "Mining", rank: 150 }),
      entry("professions", { skill: "Riding", rank: 0, learned: true }),
      entry("reputation", { faction: "Stormwind", standing: "Honored", standingIndex: 6 }),
      entry("reputation", { faction: "Ironforge", standing: "Exalted", standingIndex: 8 }),
    ],
  });
  assert.deepEqual(section.split("\n").slice(1), [
    "🛠️ Took up Mining",
    "🛠️ Reached 150 in Mining",
    "🛠️ Learned to ride",
    "🤝 Became Honored with Stormwind",
  ]);
  assert.deepEqual(highlights, ["👑 **Ana** is Exalted with Ironforge!"]);
});

test("allied with is said only on the lines where it was true", () => {
  const party = { with: ["Brenna Dawnforge", "Elowen Starwhisper"] };
  const s = sectionOf("Aldric Stormheart", [
    entry("loot", { item: "Pyrite", quality: 2, level: 45, ...party }),
    entry("exploration", { area: "Wavestrider Beach", level: 45, ...party }),
    entry("exploration", { area: "Lost Rigger Cove", level: 45, ...party }),
    entry("deaths", { level: 45, t: T + 3600 }),
  ]);
  assert.equal(
    s,
    [
      "**Aldric Stormheart** · Level 45 · Tanaris",
      "🟩 Looted Pyrite — allied with Brenna Dawnforge and Elowen Starwhisper",
      "🧭 Discovered Wavestrider Beach and Lost Rigger Cove — allied with Brenna Dawnforge and Elowen Starwhisper",
      "💀 Fell in Tanaris",
    ].join("\n")
  );
});

test("events with different allies get separate lines", () => {
  const s = sectionOf("Ana", [
    entry("exploration", { area: "A", with: ["Theo"] }),
    entry("exploration", { area: "B" }),
  ]);
  assert.deepEqual(s.split("\n").slice(1), ["🧭 Discovered A — allied with Theo", "🧭 Discovered B"]);
});

test("a big raid lists a few allies, then a count", () => {
  const raid = Array.from({ length: 10 }, (_, i) => `P${i}`);
  const s = sectionOf("Ana", [entry("deaths", { with: raid })]);
  assert.match(s, /allied with P0, P1, P2, P3 and 6 more$/);
});

test("names cannot inject formatting or mentions", () => {
  assert.equal(escapeMarkdown("@everyone *bold*"), "\\@everyone \\*bold\\*");
  const s = sectionOf("<@123>", [entry("deaths", { zone: "", with: ["<@456>"] })]);
  assert.ok(!s.includes("<@"));
});

test("roll-up has a section per character with highlights first", () => {
  const payloads = buildRollup([
    entry("levels", { char: "Ana", level: 12 }),
    entry("levels", { char: "Theo", level: 60 }),
    entry("loot", { char: "Ana", item: "Sword", quality: 3, level: 12 }),
  ]);
  assert.equal(payloads.length, 1);
  assert.equal(
    payloads[0].embeds[0].description,
    "🌟 **Theo** reached level 60! Radiant!\n\n**Ana** · Level 12 · Tanaris\n⬆️ Reached level 12\n🟦 Looted Sword"
  );
});

test("a huge roll-up is split across messages under Discord's limit", () => {
  const many = Array.from({ length: 400 }, (_, i) => entry("levels", { char: `Paladin${i}`, level: 30 }));
  const payloads = buildRollup(many);
  assert.ok(payloads.length > 1);
  for (const p of payloads) assert.ok(p.embeds[0].description.length <= 4096);
});

test("empty roll-up posts nothing", () => {
  assert.deepEqual(buildRollup([]), []);
});

test("recap has a title, totals and busiest first", () => {
  const payloads = buildRecap(
    [entry("levels", { char: "Ana", level: 12 }), entry("pvp", { char: "Theo" }), entry("pvp", { char: "Theo" })],
    "Tuesday, December 16"
  );
  const embed = payloads[0].embeds[0];
  assert.equal(embed.title, "The Night's Chronicle — Tuesday, December 16");
  assert.match(embed.description, /^2 champions walked the road today: 1 level gained · 2 honorable kills/);
  assert.ok(embed.description.indexOf("**Theo**") < embed.description.indexOf("**Ana**"));
});

test("quiet day still posts a recap", () => {
  const [p] = buildRecap([], "Monday");
  assert.match(p.embeds[0].description, /quiet day/);
});

test("level color goes from grey to gold to radiant", () => {
  const grey = levelColor(1);
  assert.equal(grey >> 16, grey & 0xff); // r == b: grey
  assert.equal(levelColor(60), 0xfff2b0);
  assert.ok((levelColor(50) & 0xff) < (levelColor(15) & 0xff)); // less blue = warmer
});

test("validation keeps good entries and drops junk", () => {
  const now = T + 60;
  assert.ok(cleanEntry(entry("levels", { level: 45 }), now));
  assert.equal(cleanEntry({ ...entry("levels"), level: undefined }, now), null);
  assert.equal(cleanEntry(entry("hacking"), now), null);
  assert.equal(cleanEntry(entry("loot", { item: "x".repeat(500) }), now), null);
  assert.equal(cleanEntry({ ...entry("pvp"), t: now - 40 * 86400 }, now), null);
  const cleaned = cleanEntry(entry("loot", { item: "Sword", quality: 4, link: "|cff...|r", evil: 1 }), now);
  assert.equal(cleaned.link, undefined);
  assert.equal(cleaned.evil, undefined);
});

test("recap clock follows New York time through daylight saving", () => {
  // 2:00 AM Eastern is 07:00 UTC in winter and 06:00 UTC in summer.
  assert.equal(localClock("America/New_York", new Date("2026-12-17T07:00:00Z")).hour, 2);
  assert.equal(localClock("America/New_York", new Date("2026-07-17T06:00:00Z")).hour, 2);
});
