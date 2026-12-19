# Herald

**Your journey, shared with your community.** A World of Warcraft: Forever addon (interface 16001) that keeps a journal of your character's milestones (level-ups, loot, discoveries, professions, reputation, honorable kills, deaths, and who you were with) and can share them to a community's Discord feed.

Get it on CurseForge: search **Herald**.

| Folder | What it is |
|---|---|
| `addon/Herald/` | The addon. `/herald` opens it |
| `relay/` | Cloudflare Worker: receives entries, posts a roll-up every 30 minutes and a nightly recap to Discord, and answers the `/heraldupdate` Discord command |
| `companion/` | Optional Windows tray app that sends new Herald entries to the relay after `/reload` or logout |
| `docs/` | Design notes, QA checklists, CurseForge description |
| `tools/` | Lua syntax check and the CurseForge packaging script |

## Developing

- Link `addon/Herald` into `World of Warcraft\_forever_\Interface\AddOns\` (a directory junction), then `/reload` in game after changes. New files need a full game restart.
- Lua syntax check: `cd tools/luacheck && npm install && node check.js ../../addon/*/*.lua`
- Relay tests: `cd relay && npm install && npm test`
- Companion tests: Windows Smart App Control can block `dotnet test`, so publish the runner as one program: `dotnet publish companion/TestRunner/TestRunner.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o <folder>` and run `TestRunner.exe`.
- Package for CurseForge: `powershell -File tools/package-addon.ps1 Herald` (writes `dist/Herald-<version>.zip`).

Relay secrets (the Discord webhook URL, the admin token, the bot token) are never kept in this repo; they live in Cloudflare and a git-ignored `relay/.admin`.

## Copyright

© 2026 lightOSx. All rights reserved.

The code is public so anyone can see exactly what the addon does, as Blizzard requires. That does not grant permission to copy, modify, redistribute or sell it. Download and play it freely from CurseForge.
