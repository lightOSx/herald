-- Recorder: listens for the player's own milestones and writes them to the log.
local _, ns = ...

local Recorder = {}
ns.Recorder = Recorder

local MAX_ENTRIES = 2000      -- keep the saved file small; oldest entries drop off first
local LOGIN_GRACE = 10        -- seconds after login during which a "death" is ignored
local MAX_LEVEL = (GetMaxPlayerLevel and GetMaxPlayerLevel()) or 60
local PROFESSION_MILESTONES = { [75] = true, [150] = true, [225] = true, [300] = true }

-- Skills that count as professions. Weapon and armor skills are left out on purpose.
-- English names for now; other client languages come later.
local PROFESSIONS = {
    Alchemy = true, Blacksmithing = true, Enchanting = true, Engineering = true,
    Herbalism = true, Leatherworking = true, Mining = true, Skinning = true,
    Tailoring = true, Jewelcrafting = true, Inscription = true,
    Cooking = true, ["First Aid"] = true, Fishing = true, Riding = true,
}
local RIDING = "Riding"

---------------------------------------------------------------------------
-- Helpers
---------------------------------------------------------------------------

-- Turn a game message like "You receive loot: %s." into a match pattern.
local function ToPattern(fmt)
    local p = fmt:gsub("([%(%)%.%%%+%-%*%?%[%]%^%$])", "%%%1")
    p = p:gsub("%%%%s", "(.+)")
    p = p:gsub("%%%%d", "(%%d+)")
    return "^" .. p .. "$"
end

local function PatternsFor(keys)
    local out = {}
    for _, key in ipairs(keys) do
        if type(_G[key]) == "string" then
            out[#out + 1] = ToPattern(_G[key])
        end
    end
    return out
end

-- Order matters within each list: the more specific form first.
local SELF_LOOT = PatternsFor({ "LOOT_ITEM_SELF_MULTIPLE", "LOOT_ITEM_SELF" })
local EXPLORED = PatternsFor({ "ERR_ZONE_EXPLORED_XP", "ERR_ZONE_EXPLORED" })
local SKILL_GAINED = PatternsFor({ "ERR_SKILL_GAINED_S" })
local SKILL_UP = PatternsFor({ "SKILL_RANK_UP" })
local STANDING_CHANGED = PatternsFor({ "FACTION_STANDING_CHANGED" })   -- "You are now %s with %s."

-- Standings worth sharing: 6 Honored, 7 Revered, 8 Exalted.
local MIN_STANDING = 6

-- Which standing (1 Hated ... 8 Exalted) a label like "Honored" is, in the client's language.
local function StandingIndex(label)
    for i = 1, 8 do
        if label == _G["FACTION_STANDING_LABEL" .. i] or label == _G["FACTION_STANDING_LABEL" .. i .. "_FEMALE"] then
            return i
        end
    end
end

local function MatchAny(patterns, text)
    for _, pattern in ipairs(patterns) do
        local a, b = text:match(pattern)
        if a then
            return a, b
        end
    end
end

-- Item quality from a link: ask the game first, then read the link's color code.
local HEX_QUALITY = {
    ["9d9d9d"] = 0, ["ffffff"] = 1, ["1eff00"] = 2,
    ["0070dd"] = 3, ["a335ee"] = 4, ["ff8000"] = 5,
}

local function LinkQuality(link)
    local getInfo = (C_Item and C_Item.GetItemInfo) or GetItemInfo
    if getInfo then
        local quality = select(3, getInfo(link))
        if quality then
            return quality
        end
    end
    local iq = link:match("|cnIQ(%d):")
    if iq then
        return tonumber(iq)
    end
    local hex = link:match("|c%x%x(%x%x%x%x%x%x)")
    return hex and HEX_QUALITY[hex:lower()]
end

-- Forever allows multi-word names like "Aldric Stormheart", which the game may write with a
-- dash ("Aldric-Stormheart"). So never cut a name at the first dash: only remove a trailing
-- "-<our realm>" when it really is our realm.
local function RealmSuffix()
    local realm = GetRealmName and GetRealmName() or ""
    return "-" .. realm:gsub("%s", "")
end

local function ShortName(name)
    if type(name) ~= "string" then
        return name
    end
    local suffix = RealmSuffix()
    if suffix ~= "-" and name:sub(-#suffix) == suffix then
        return name:sub(1, -#suffix - 1)
    end
    return name
end

-- Forever returns a two-word name like "Aldric Stormheart" from UnitName as two values,
-- "Aldric" and "Stormheart" (confirmed in game 2026-12-18; GetRealmName() is empty there).
-- Join them back, unless the second value really is our realm.
local function FullUnitName(unit)
    local name, second = UnitName(unit)
    if type(name) ~= "string" or name == "" then
        return nil
    end
    if type(second) == "string" and second ~= "" then
        local realm = (GetRealmName and GetRealmName() or ""):gsub("%s", "")
        if second:gsub("%s", "") ~= realm then
            name = name .. " " .. second
        end
    end
    return ShortName(name)
end

-- Names can arrive as "Aldric Stormheart" or "Aldric-Stormheart"; compare them the same way.
local function NameKey(name)
    return (name:gsub("-", " "))
end

local function PlayerIdentity()
    local name = FullUnitName("player") or "Unknown"
    local realm = GetRealmName() or ""
    return name, realm
end

-- Ignore the same message arriving twice (some lines reach more than one event).
local recentText = {}
local function Seen(text)
    local now = GetTime()
    if recentText[text] and now - recentText[text] < 5 then
        return true
    end
    recentText[text] = now
    return false
end

---------------------------------------------------------------------------
-- Community: who in my group belongs to one of my communities or my guild
---------------------------------------------------------------------------

local community = {}
local communityDirty = true

local function RefreshCommunity()
    wipe(community)
    communityDirty = false
    if not (C_Club and C_Club.GetSubscribedClubs and C_Club.GetClubMembers and C_Club.GetMemberInfo) then
        return
    end
    local ok, clubs = pcall(C_Club.GetSubscribedClubs)
    if not ok or type(clubs) ~= "table" then
        return
    end
    local CHARACTER = (Enum and Enum.ClubType and Enum.ClubType.Character) or 1
    local GUILD = (Enum and Enum.ClubType and Enum.ClubType.Guild) or 2
    for _, club in ipairs(clubs) do
        if club.clubType == CHARACTER or club.clubType == GUILD then
            local okMembers, members = pcall(C_Club.GetClubMembers, club.clubId)
            if okMembers and type(members) == "table" then
                for _, memberId in ipairs(members) do
                    local info = C_Club.GetMemberInfo(club.clubId, memberId)
                    if info and info.name then
                        community[NameKey(ShortName(info.name))] = true
                    end
                end
            end
        end
    end
end

local function CommunityCompanions()
    if not ns.db.together or not IsInGroup or not IsInGroup() then
        return nil
    end
    if communityDirty then
        RefreshCommunity()
    end
    local prefix = IsInRaid() and "raid" or "party"
    local me = FullUnitName("player")
    local out = {}
    for i = 1, GetNumGroupMembers() do
        local name = FullUnitName(prefix .. i)
        if name and name ~= me and community[NameKey(name)] then
            out[#out + 1] = name
            if #out >= 5 then
                break
            end
        end
    end
    return #out > 0 and out or nil
end

---------------------------------------------------------------------------
-- Recording
---------------------------------------------------------------------------

local function Record(kind, data)
    local db = ns.db
    if not db or not db.enabled or db.paused or not db.categories[kind] then
        return
    end

    local log = ns.accountDB
    log.seq = (log.seq or 0) + 1
    local name, realm = PlayerIdentity()

    local entry = {
        id = string.format("%s-%s-%d-%d", name, (realm:gsub("%s", "")), time(), log.seq),
        t = time(),
        kind = kind,
        char = name,
        realm = realm,
        level = UnitLevel("player"),
        zone = GetRealZoneText(),
        with = CommunityCompanions(),
    }
    for k, v in pairs(data) do
        entry[k] = v
    end

    log.entries[#log.entries + 1] = entry
    while #log.entries > MAX_ENTRIES do
        table.remove(log.entries, 1)
    end
    ns.NotifyChange()
end

---------------------------------------------------------------------------
-- Event handlers
---------------------------------------------------------------------------

local handlers = {}
local loginTime = 0

function handlers.PLAYER_ENTERING_WORLD()
    loginTime = GetTime()
    communityDirty = true
end

local function MarkCommunityDirty()
    communityDirty = true
end
handlers.CLUB_ADDED = MarkCommunityDirty
handlers.CLUB_REMOVED = MarkCommunityDirty
handlers.CLUB_MEMBER_ADDED = MarkCommunityDirty
handlers.CLUB_MEMBER_REMOVED = MarkCommunityDirty
handlers.INITIAL_CLUBS_LOADED = MarkCommunityDirty

function handlers.PLAYER_LEVEL_UP(newLevel)
    local level = tonumber(newLevel) or UnitLevel("player")
    Record("levels", { level = level, maxLevel = (level >= MAX_LEVEL) or nil })
end

function handlers.CHAT_MSG_LOOT(text)
    if type(text) ~= "string" then
        return
    end
    local link, count = MatchAny(SELF_LOOT, text)
    if not link then
        return
    end
    local quality = LinkQuality(link)
    if quality and quality >= (ns.db.lootMinQuality or 3) then
        Record("loot", {
            item = link:match("%[(.-)%]") or link,
            itemID = tonumber(link:match("item:(%d+)")),
            quality = quality,
            count = tonumber(count) or 1,
            link = link,
        })
    end
end

function handlers.PLAYER_DEAD()
    if GetTime() - loginTime < LOGIN_GRACE then
        return
    end
    Record("deaths", {})
end

-- Milestones (profession ranks, reputation standings) are recorded once per character, ever.
local function RecordOnce(kind, key, data)
    local db = ns.db
    if db.milestonesDone[key] then
        return
    end
    if not (db.enabled and not db.paused and db.categories[kind]) then
        return   -- not recorded now, so it may still be recorded later
    end
    db.milestonesDone[key] = true
    Record(kind, data)
end

-- rank 0 means "took up the profession" (for Riding: learned to ride).
local function RecordSkillOnce(skill, rank)
    RecordOnce("professions", skill .. ":" .. rank,
        { skill = skill, rank = rank, learned = (rank == 0) or nil })
end

-- Exploration and skills arrive as text on a few different events.
local function OnText(text)
    if type(text) ~= "string" then
        return
    end

    local standing, faction = MatchAny(STANDING_CHANGED, text)
    if standing then
        local index = StandingIndex(standing)
        if index and index >= MIN_STANDING then
            RecordOnce("reputation", "rep:" .. faction .. ":" .. index,
                { faction = faction, standing = standing, standingIndex = index })
        end
        return
    end

    local area = MatchAny(EXPLORED, text)
    if area then
        -- One discovery can arrive as two differently worded messages.
        if not Seen("explore:" .. area) then
            Record("exploration", { area = area })
        end
        return
    end

    local gained = MatchAny(SKILL_GAINED, text)
    if gained then
        if PROFESSIONS[gained] then
            RecordSkillOnce(gained, 0)
        end
        return
    end

    local skill, rank = MatchAny(SKILL_UP, text)
    rank = tonumber(rank)
    if skill and rank and PROFESSIONS[skill] then
        if skill == RIDING then
            -- 75 is the same moment as learning to ride; 150 is epic riding.
            if rank == 75 then
                RecordSkillOnce(skill, 0)
            elseif rank == 150 then
                RecordSkillOnce(skill, 150)
            end
        elseif PROFESSION_MILESTONES[rank] then
            RecordSkillOnce(skill, rank)
        end
    end
end

handlers.CHAT_MSG_SKILL = OnText
handlers.CHAT_MSG_SYSTEM = OnText
handlers.CHAT_MSG_COMBAT_XP_GAIN = OnText
handlers.CHAT_MSG_COMBAT_FACTION_CHANGE = OnText
function handlers.UI_INFO_MESSAGE(a, b)
    -- Newer clients send (type, message); older ones send (message).
    OnText(type(b) == "string" and b or a)
end

-- Honorable kills.
-- Forever blocks the combat log for addons, so personal killing blows can't be seen.
-- We count the honorable kill message the game prints to chat instead.
-- Nothing about the enemy is stored.
local HONOR_KILL = PatternsFor({ "COMBATLOG_HONORGAIN", "COMBATLOG_HONORGAIN_NO_RANK" })

function handlers.CHAT_MSG_COMBAT_HONOR_GAIN(text)
    if type(text) == "string" and MatchAny(HONOR_KILL, text) then
        Record("pvp", {})
    end
end

function Recorder.Start()
    local f = CreateFrame("Frame")
    for event in pairs(handlers) do
        -- Some events may not exist in every client; skip those quietly.
        pcall(f.RegisterEvent, f, event)
    end
    f:SetScript("OnEvent", function(_, event, ...)
        handlers[event](...)
    end)
end

---------------------------------------------------------------------------
-- Reading the log
---------------------------------------------------------------------------

-- Entries for the current character, newest first.
function Recorder.Recent(limit)
    local name, realm = PlayerIdentity()
    -- Before 0.5.2, two-word names were saved as just the first word ("Aldric"), sometimes
    -- with the second word as the realm. Keep showing those entries too.
    local firstWord = UnitName("player")
    local out = {}
    local entries = ns.accountDB.entries
    for i = #entries, 1, -1 do
        local e = entries[i]
        if (e.char == name and e.realm == realm) or (firstWord ~= name and e.char == firstWord) then
            out[#out + 1] = e
            if #out >= limit then
                break
            end
        end
    end
    return out
end

---------------------------------------------------------------------------
-- Update strings for /heraldupdate in Discord
---------------------------------------------------------------------------
-- Format (read by the relay's src/update.js; keep the two in step):
--   HERALD1 <part>/<parts>;@<char>~<realm>;<entry>;<entry>;@<other char>~<realm>;<entry>...
--   entry: <kind>~<time>~<seq>~<level>~<zone>~<with>[~<kind fields>]
--   kinds: lv (max level flag), lt (item~itemID~quality~count), dt, ex (area),
--          pr (skill~rank~learned flag), rp (faction~standing~standingIndex), hk
-- Values escape % ~ ; , and line breaks as %XX. "|" is never used: the game treats it as a text code.
-- The relay rebuilds each entry's ID from char, realm, time and seq, so a pasted entry and the
-- same entry sent by the companion app are recognized as one.

local UPDATE_MAX_BYTES = 3800      -- Discord's paste window takes at most 4,000 characters
local UPDATE_WINDOW = 12 * 3600    -- the relay only announces entries up to 12 hours old

local KIND_CODES = {
    levels = "lv", loot = "lt", deaths = "dt", exploration = "ex",
    professions = "pr", reputation = "rp", pvp = "hk",
}

local function Esc(v)
    if v == nil then
        return ""
    end
    return (tostring(v):gsub("[%%~;,\r\n]", function(c)
        return string.format("%%%02X", c:byte())
    end))
end

local function EntrySeq(e)
    return type(e.id) == "string" and tonumber(e.id:match("%-(%d+)$")) or nil
end

local function PackEntry(e, seq)
    local with = {}
    for _, n in ipairs(e.with or {}) do
        with[#with + 1] = Esc(n)
    end
    local f = { KIND_CODES[e.kind], e.t, seq, e.level or "", Esc(e.zone), table.concat(with, ",") }
    if e.kind == "levels" then
        f[#f + 1] = e.maxLevel and "1" or ""
    elseif e.kind == "loot" then
        f[#f + 1] = Esc(e.item)
        f[#f + 1] = e.itemID or ""
        f[#f + 1] = e.quality or ""
        f[#f + 1] = e.count or 1
    elseif e.kind == "exploration" then
        f[#f + 1] = Esc(e.area)
    elseif e.kind == "professions" then
        f[#f + 1] = Esc(e.skill)
        f[#f + 1] = e.rank or 0
        f[#f + 1] = e.learned and "1" or ""
    elseif e.kind == "reputation" then
        f[#f + 1] = Esc(e.faction)
        f[#f + 1] = Esc(e.standing)
        f[#f + 1] = e.standingIndex or ""
    end
    for i = 1, #f do
        f[i] = tostring(f[i])
    end
    return table.concat(f, "~")
end

-- Packs entries from every character on this account with a sequence number above fromSeq
-- (and no older than 12 hours) into one or more update strings.
-- Returns strings, entry count, highest seq included; or nil when there is nothing to share.
function Recorder.BuildUpdate(fromSeq)
    local cutoff = time() - UPDATE_WINDOW
    local parts, part, size, partChar = {}, nil, 0, nil
    local count, maxSeq = 0, fromSeq

    local function StartPart()
        part = {}
        parts[#parts + 1] = part
        size = 16          -- room for the "HERALD1 n/n;" header
        partChar = nil
    end
    StartPart()

    for _, e in ipairs(ns.accountDB.entries) do
        local seq = EntrySeq(e)
        if seq and seq > fromSeq and type(e.t) == "number" and e.t >= cutoff
            and KIND_CODES[e.kind] and e.char then
            local body = PackEntry(e, seq)
            local charKey = "@" .. Esc(e.char) .. "~" .. Esc(e.realm)
            local need = #body + 1
            if partChar ~= charKey then
                need = need + #charKey + 1
            end
            if size + need > UPDATE_MAX_BYTES and #part > 0 then
                StartPart()
                need = #body + #charKey + 2
            end
            if partChar ~= charKey then
                part[#part + 1] = charKey
                partChar = charKey
            end
            part[#part + 1] = body
            size = size + need
            count = count + 1
            if seq > maxSeq then
                maxSeq = seq
            end
        end
    end

    if count == 0 then
        return nil
    end
    local out = {}
    for i, p in ipairs(parts) do
        out[i] = string.format("HERALD1 %d/%d;", i, #parts) .. table.concat(p, ";")
    end
    return out, count, maxSeq
end
