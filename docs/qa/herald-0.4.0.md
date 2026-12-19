# QA checklist: Herald v0.4.0

Everything Herald does, in one list. Replaces the 0.2 and 0.3 checklists.

Setup: `/reload` loads the changes. The version at the bottom of the window may say an older number until a full game restart; that's expected. Keep `/console scriptErrors 1` on.

## Load
- [ ] No Lua errors and no "blocked" popup on login or `/reload`.
- [ ] Herald is in the AddOns list at the character screen.

## Opening and closing
- [ ] `/herald` opens the window; typing it again closes it. `/herald help` prints help.
- [ ] Esc closes it. The X closes it.
- [ ] Esc > Options > AddOns > Herald: "Open Herald" opens the window.
- [ ] Minimap addon menu (if your client has it) opens it.
- [ ] Drags by the body; can't be dragged off screen.
- [ ] Opening it in combat causes no errors.

## Look and readability
- [ ] Parchment frame with gold border; gold "Herald" title on the dark header band.
- [ ] Three dark panels with thin gold edges: status (top left), What to record (bottom left), Recent (right). Parchment shows around and between them.
- [ ] Body text is bright white and easy to read. Headings are gold, in the carved font. Help text is a warm tan, still easy to read.
- [ ] Text is noticeably larger than before.
- [ ] Nothing overlaps or is cut off: help lines under each category fit on one line; "Together" fits inside its panel; the footnote fits at the bottom of Recent.
- [ ] Check at UI scale 0.64, 1.0 and the largest. The window fits on screen at your normal scale.

## Settings
- [ ] New character: "Record my journey" off, Status "Off", everything else greyed out, Recent says "Nothing recorded yet...".
- [ ] Turn on: Status "Recording" (green); categories, Pause and Together become clickable; Recent says "Nothing yet. Go make some history."
- [ ] Pause: Status "Paused" (amber), button reads "Resume". Resume returns to "Recording".
- [ ] Off while paused, then on: still paused.
- [ ] Each of the 7 categories toggles with a click sound; clicking the label works too.
- [ ] Loot quality: left-click steps up, right-click steps down; "or better" is in that quality's color; tooltip on hover. Loot off greys it out.
- [ ] `/herald pause` and `/herald resume` work and update the open window. With Herald off they print "Herald is off...".

## Recording
Tip: set Loot to Uncommon to test with green items.

- [ ] **Level-up:** "Reached level N". At 60: "Reached level 60!" in gold.
- [ ] **Loot:** green with quality on Uncommon records "Looted <Item>" in green. Grey and white items record nothing. Stacks show "x2". Another player's loot is never recorded as yours. Quest rewards, crafts and purchases are not recorded (expected).
- [ ] **Death:** "Fell in <Zone>". Logging in or `/reload` while dead does not add a second death.
- [ ] **Exploration:** a new area records "Discovered <Area>" once, not twice. Known areas record nothing.
- [ ] **Professions:** "Took up <Profession>", then "Reached 75/150/225/300 in <Profession>"; other ranks and weapon skills record nothing. Each milestone once per character.
- [ ] **Riding:** "Learned to ride" once; "Earned epic riding" at 150.
- [ ] **Reputation:** "Became Honored/Revered with <Faction>", "Exalted with <Faction>!" in gold. Ordinary gains, Friendly and losses record nothing. Each standing once per character.
- [ ] **Honorable kills:** one kill shows "Earned an honorable kill"; several in a row show as one line, "Earned 5 honorable kills". Duels and NPC kills record nothing.
- [ ] **Together:** grouped with a community or guild member, new entries end with "with <Name>" in tan. Solo or with strangers: no "with". Together off: no "with".
- [ ] With any category off, or Herald paused or off, nothing in it is recorded.

## Things for us to learn about Forever
- [ ] Does "You are now Honored with..." show in your chat when you reach a new standing?
- [ ] Does "<Name> dies, honorable kill" show in chat after PvP kills?
- [ ] Does "You have gained the Riding skill" or "Your skill in Riding has increased to 75" show when you learn to ride?

## Saving
- [ ] Settings and Recent survive `/reload` and logging out.
- [ ] A second character starts Off and shows only its own Recent entries.
- [ ] After logout, `WTF\Account\<ACCOUNT>\SavedVariables\Herald.lua` exists and holds the entries.

## Other addons
- [ ] No conflicts with TomTom, Questie, Bagnon, Bartender4 or your frame addons.
