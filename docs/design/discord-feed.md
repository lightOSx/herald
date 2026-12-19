# Discord feed: look and wording (for when we build the bot)

Ideas from the owner, 2026-12-16. Flavor for later; the addon does not need to change for these.

## Names
- Always use the character's plain name from the entry (`char`). Never a title, rank or prefix ("Sergeant", "the Patient", etc.); Herald never stores those.
- Nothing about enemy players is stored: not their name, race or class. Herald only counts honorable kills.

## Wording
| Entry | Discord line |
|---|---|
| Level | **Name** reached level 34 |
| Level 60 | **Name** reached level 60! (the big one, see below) |
| Loot | **Name** looted [Item] (item colored by quality) |
| Death | **Name** fell in Duskwood |
| Exploration | **Name** discovered Goldshire |
| Profession learned | **Name** took up Mining |
| Profession milestone | **Name** reached 150 in Mining |
| Riding | **Name** learned to ride / **Name** earned epic riding |
| Reputation | **Name** became Honored with Stormwind / **Name** is Exalted with Stormwind! |
| Honorable kills | **Name** earned 7 honorable kills (one line per player per roll-up, however many) |
| Together suffix | ... — allied with Ana and Theo |

**Layout (owner decision, 2026-12-18):** one post per roll-up, one section per character. The section header is `**Name** · Level 45 · Zone` (highest level and latest zone in the batch), then one line per kind of event with an icon: ⬆️ level, 🎒 loot (a single item leads with its quality square instead), 🧭 exploration, 🛠️ professions, 🤝 reputation, ⚔️ honorable kills, 💀 deaths. "Allied with" goes on each line and names only the people who were grouped with the player for those events; events with different allies get separate lines (owner: being grouped for a few minutes must not look like the whole batch was together). Up to 4 allies are named, then "and N more". Level 60 and Exalted stay as big lines at the top of the post.


## Level colors: a ramp from grey to radiant
The level number (or the whole line) changes color as a character climbs:

| Levels | Feel |
|---|---|
| 1-10 | Greyscale: from dark grey toward light grey |
| 11-59 | Warming through the range toward gold, getting brighter as they climb |
| 60 | **Radiant**: white center, yellow shell, red shadow. Special art or treatment: "60! Radiant!" |

Notes for building it:
- Discord can't color text in normal messages. Options: the embed's side bar color (one color per message), a rendered image or badge per level-up (full control, works for the radiant 60), or ANSI code blocks (limited colors, looks technical). The radiant 60 probably wants its own image.
- Original art only, inspired by the parchment and gold look. No Blizzard art or logos.
- Roll-ups every 30 minutes and an end-of-day recap.

## Server layout (owner's choice, 2026-12-16: start small, split channels only if it gets noisy)
- WELCOME: `#paladin-creed` (about us, rule, addon list, pinned), `#announcements`
- THE HALL: `#general`, `#activity-feed`, voice: general plus group chats 1-5
- Herald posts its roll-ups and nightly recap to **`#activity-feed`**. Members also chat there, and Herald help is pinned there. Posts must read well in between conversation: short, one roll-up message per 30 minutes, never a flood.

## Schedule (owner decision, 2026-12-16)
- Roll-up every 30 minutes.
- Nightly recap at **2:00 AM America/New_York** (Eastern, daylight saving aware). The relay checks New York local time itself; never hard-code a UTC hour, which would drift by an hour twice a year.
