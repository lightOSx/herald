# /heraldupdate: setup and test checklist

Share to Discord without the companion app: in game, **Create Update String**, then Ctrl+C. In Discord, type `/heraldupdate`, press Ctrl+V and click Submit.

## One-time setup (owner)

Run these from `relay/`:

1. `npm run db:init` adds the new entry index. It's safe to rerun: existing data is kept.
2. `npm run deploy` publishes the relay with `/heraldupdate` support.
3. In the Discord Developer Portal, open Herald, then General Information. Set **Interactions Endpoint URL** to `https://herald-relay.lightosx.workers.dev/v1/discord` and click Save. Discord checks it right away, and it should save without an error.
4. In the Developer Portal, open Bot and click **Reset Token**. Copy the token into `relay/.admin` as a new line: `DISCORD_BOT_TOKEN=...`. Never paste it in chat.
5. `npm run admin -- register` should print `Registered: /heraldupdate`.

## In game

Changes to existing files only, so `/reload` is enough.

1. `/herald` shows a **Create Update String** button next to Pause. Hovering it shows a tooltip.
2. The help text under "Record my journey" now says "Nothing leaves your PC unless you share it."
3. With no entries from the last 12 hours, clicking the button shows a "Nothing to share yet" tooltip on the button for about 5 seconds, plus a line in chat, and no box opens. Typing `/herald share` instead shows "Nothing to share yet." in yellow in the middle of the screen.
4. Earn something, such as a discovery or a level. Click the button: the **Share to Discord** box opens with the text selected and says "1 entry".
5. Press Ctrl+C, then Esc closes the box.
6. Click the button again with nothing new: the same update shows again, with the "Nothing new since your last copy" note.
7. `/herald share` opens the same box.
8. `/herald help` mentions `/herald share`.
9. Try typing in the box: the text snaps back, still selected.
10. Optional: with lots of entries (more than about 70), the box shows "Part 1 of 2" and a **Next part** button.

## In Discord

1. Type `/heraldupdate` in any channel of the server: a window titled "Herald update" opens.
2. Paste with Ctrl+V and click Submit. A reply only you can see says "Got it! N new entries for <name>..."
3. Submit the same update again: the reply says "already in".
4. Submit random text: the reply says "doesn't look like a Herald update".
5. Wait for the next roll-up (on the hour or half hour): the entries appear in #activity-feed, the same as companion entries.
6. With the companion app running too: entries sent both ways post only once.
7. `npm run admin -- list` shows you as "<your Discord name> (Discord)".
