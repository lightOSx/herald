-- The Herald window: settings on the left, the Recent journal on the right.
local _, ns = ...
local Theme = ns.Theme

local UI = {}
ns.UI = UI

-- Layout
local FRAME_W, FRAME_H = 900, 620
local MARGIN = 22                 -- parchment showing around the panels
local GAP = 14                    -- parchment between panels
local BODY_TOP = 100              -- below the header band
local LEFT_W = 460
local RIGHT_W = FRAME_W - MARGIN * 2 - GAP - LEFT_W
local BODY_H = FRAME_H - BODY_TOP - MARGIN
local STATUS_H = 118
local PAD = 14                    -- padding inside a panel
local RECENT_ROWS = 14
local ROW_H = 23

local QUALITY_ORDER = { 2, 3, 4, 5 }

local CATEGORIES = {
    { key = "levels", label = "Level-ups", help = "Every level, and 60!" },
    { key = "exploration", label = "Exploration", help = "New areas you find." },
    { key = "loot", label = "Loot", help = "Chosen quality and up." },
    { key = "professions", label = "Professions", help = "Riding and milestones." },
    { key = "deaths", label = "Deaths", help = "When and where." },
    { key = "pvp", label = "Honorable kills", help = "PvP kills that earn honor." },
    { key = "reputation", label = "Reputation", help = "Honored and beyond." },
}

local frame

---------------------------------------------------------------------------
-- How entries read in the Recent list
---------------------------------------------------------------------------

local function Hex(c)
    return string.format("%02x%02x%02x", math.floor(c[1] * 255), math.floor(c[2] * 255), math.floor(c[3] * 255))
end

local function Paint(text, colorKey)
    return "|cff" .. Hex(Theme.colors[colorKey]) .. text .. "|r"
end

local function JoinNames(names)
    if #names == 1 then
        return names[1]
    end
    return table.concat(names, ", ", 1, #names - 1) .. " and " .. names[#names]
end

-- Turn the newest entries into display lines. Honorable kills in a row become one line.
local function BuildLines(entries, limit)
    local lines = {}
    local i = 1
    while i <= #entries and #lines < limit do
        local e = entries[i]
        if e.kind == "pvp" then
            local j = i
            while entries[j + 1] and entries[j + 1].kind == "pvp" do
                j = j + 1
            end
            lines[#lines + 1] = { kind = "pvp", t = e.t, count = j - i + 1, with = e.with }
            i = j + 1
        else
            lines[#lines + 1] = e
            i = i + 1
        end
    end
    return lines
end

local function DescribeEntry(e)
    local text
    if e.kind == "levels" then
        if e.maxLevel then
            text = Paint("Reached level " .. tostring(e.level) .. "!", "heading")
        else
            text = "Reached level " .. tostring(e.level)
        end
    elseif e.kind == "loot" then
        local q = Theme.quality[e.quality]
        local name = e.item or "an item"
        if q then
            name = "|cff" .. Hex(q.color) .. name .. "|r"
        end
        local count = (e.count and e.count > 1) and (" x" .. e.count) or ""
        text = "Looted " .. name .. count
    elseif e.kind == "deaths" then
        text = (e.zone and e.zone ~= "") and ("Fell in " .. e.zone) or "Fell"
    elseif e.kind == "exploration" then
        text = "Discovered " .. tostring(e.area)
    elseif e.kind == "professions" then
        if e.skill == "Riding" then
            text = (e.rank == 150) and "Earned epic riding" or "Learned to ride"
        elseif e.learned then
            text = "Took up " .. tostring(e.skill)
        else
            text = "Reached " .. tostring(e.rank) .. " in " .. tostring(e.skill)
        end
    elseif e.kind == "reputation" then
        if e.standingIndex == 8 then
            text = Paint("Exalted with " .. tostring(e.faction) .. "!", "heading")
        else
            text = "Became " .. tostring(e.standing) .. " with " .. tostring(e.faction)
        end
    elseif e.kind == "pvp" then
        local n = e.count or 1
        text = (n == 1) and "Earned an honorable kill" or ("Earned " .. n .. " honorable kills")
    else
        text = tostring(e.kind)
    end

    if e.with and #e.with > 0 then
        text = text .. Paint(" with " .. JoinNames(e.with), "help")
    end
    return text
end

---------------------------------------------------------------------------
-- Share box: the update string members paste into Discord with /heraldupdate
---------------------------------------------------------------------------

local shareFrame

local function BuildShare()
    local f = CreateFrame("Frame", "HeraldShareFrame", UIParent, "BackdropTemplate")
    f:SetSize(580, 270)
    f:SetPoint("CENTER", 0, 60)
    f:SetFrameStrata("FULLSCREEN_DIALOG")
    f:SetToplevel(true)
    f:SetClampedToScreen(true)
    f:SetMovable(true)
    f:EnableMouse(true)
    f:RegisterForDrag("LeftButton")
    f:SetScript("OnDragStart", f.StartMoving)
    f:SetScript("OnDragStop", f.StopMovingOrSizing)
    Theme.ApplyPanel(f)
    f:Hide()
    tinsert(UISpecialFrames, "HeraldShareFrame")   -- Esc closes it

    -- Dark inset panel so the text reads well, as in the main window.
    local card = Theme.Card(f, 580 - MARGIN * 2, 270 - MARGIN * 2)
    card:SetPoint("CENTER")

    local close = CreateFrame("Button", nil, f, "UIPanelCloseButton")
    close:SetPoint("TOPRIGHT", -6, -6)
    close:SetFrameLevel(card:GetFrameLevel() + 5)

    local heading = Theme.Text(card, "heading")
    heading:SetPoint("TOP", 0, -12)
    heading:SetJustifyH("CENTER")
    heading:SetText("Share to Discord")

    local steps = Theme.Text(card, "body")
    steps:SetPoint("TOP", heading, "BOTTOM", 0, -10)
    steps:SetWidth(510)
    steps:SetJustifyH("CENTER")
    steps:SetText("Press Ctrl+C here. In Discord, type /heraldupdate and press Ctrl+V.")

    local eb = CreateFrame("EditBox", nil, card, "InputBoxTemplate")
    eb:SetSize(480, 24)
    eb:SetPoint("TOP", steps, "BOTTOM", 0, -14)
    eb:SetAutoFocus(false)
    eb:SetMaxLetters(0)
    if eb.SetMaxBytes then
        eb:SetMaxBytes(0)
    end
    eb:SetScript("OnEscapePressed", function() f:Hide() end)
    -- Read-only: undo any typing and keep everything selected, ready for Ctrl+C.
    eb:SetScript("OnTextChanged", function(self, userInput)
        if userInput then
            self:SetText(self.fullText or "")
            self:HighlightText()
        end
    end)
    eb:SetScript("OnEditFocusGained", function(self) self:HighlightText() end)
    eb:SetScript("OnMouseUp", function(self) self:HighlightText() end)

    local info = Theme.Text(card, "help")
    info:SetPoint("TOP", eb, "BOTTOM", 0, -10)
    info:SetWidth(510)
    info:SetJustifyH("CENTER")
    info:SetSpacing(2)

    local nextButton = CreateFrame("Button", nil, card, "UIPanelButtonTemplate")
    nextButton:SetSize(120, 26)
    nextButton:SetPoint("BOTTOM", -66, 10)
    nextButton:SetText("Next part")
    nextButton:SetScript("OnClick", function() f:ShowPart(f.index + 1) end)

    local done = CreateFrame("Button", nil, card, "UIPanelButtonTemplate")
    done:SetSize(120, 26)
    done:SetPoint("BOTTOM", 66, 10)
    done:SetText("Done")
    done:SetScript("OnClick", function() f:Hide() end)

    function f:ShowPart(i)
        local n = #self.strings
        self.index = i
        eb.fullText = self.strings[i]
        eb:SetText(eb.fullText)
        eb:SetCursorPosition(0)
        eb:SetFocus()
        eb:HighlightText()

        local msg = string.format("%d %s", self.count, self.count == 1 and "entry" or "entries")
        if n > 1 then
            msg = msg .. string.format("  ·  Part %d of %d. Paste each part with its own /heraldupdate.", i, n)
        end
        if self.again then
            msg = msg .. "\nNothing new since your last copy, so this is the same update again. "
                .. "Discord skips entries it already has."
        end
        info:SetText(msg)
        nextButton:SetShown(i < n)
        done:ClearAllPoints()
        done:SetPoint("BOTTOM", (i < n) and 66 or 0, 10)
    end

    shareFrame = f
end

-- Says "nothing to share" where the member is looking: on the button when clicked there,
-- and in the middle of the screen when typed as /herald share. Chat gets it too.
local function NothingToShare(button)
    local title = "Nothing to share yet"
    local detail = "Updates include what Herald recorded in the last 12 hours. "
        .. "Discover, level up or loot something, then try again."
    ns.Print(title .. ". " .. detail)
    if button and button:IsVisible() then
        GameTooltip:SetOwner(button, "ANCHOR_RIGHT")
        GameTooltip:SetText(title, 1, 0.82, 0)
        GameTooltip:AddLine(detail, 1, 1, 1, true)
        GameTooltip:Show()
        if C_Timer and C_Timer.After then
            C_Timer.After(5, function()
                if GameTooltip:GetOwner() == button then
                    GameTooltip:Hide()
                end
            end)
        end
    elseif UIErrorsFrame then
        UIErrorsFrame:AddMessage(title .. ".", 1, 0.82, 0)
    end
end

-- Opens the share box with everything new since the last copy.
-- If nothing is new, shows the last update again so a missed paste can be redone.
function UI.Share(button)
    if not ns.db then
        return
    end
    local log = ns.accountDB
    local from = log.copiedSeq or 0
    local strings, count, maxSeq = ns.Recorder.BuildUpdate(from)
    local again = false
    if not strings then
        strings, count = ns.Recorder.BuildUpdate(log.prevCopiedSeq or 0)
        again = strings ~= nil
    end
    if not strings then
        NothingToShare(button)
        return
    end
    if not again then
        log.prevCopiedSeq = from
        log.copiedSeq = maxSeq
    end
    if not shareFrame then
        BuildShare()
    end
    shareFrame.strings, shareFrame.count, shareFrame.again = strings, count, again
    shareFrame:Show()
    shareFrame:ShowPart(1)
end

---------------------------------------------------------------------------
-- Building the window
---------------------------------------------------------------------------

local function Build()
    local db = ns.db

    frame = CreateFrame("Frame", "HeraldFrame", UIParent, "BackdropTemplate")
    frame:SetSize(FRAME_W, FRAME_H)
    frame:SetPoint("CENTER")
    frame:SetFrameStrata("DIALOG")
    frame:SetToplevel(true)
    frame:SetClampedToScreen(true)
    frame:SetMovable(true)
    frame:EnableMouse(true)
    frame:RegisterForDrag("LeftButton")
    frame:SetScript("OnDragStart", frame.StartMoving)
    frame:SetScript("OnDragStop", frame.StopMovingOrSizing)
    Theme.ApplyPanel(frame)
    frame:Hide()
    tinsert(UISpecialFrames, "HeraldFrame")   -- Esc closes it

    -- Header
    Theme.HeaderBand(frame, 74)

    local title = Theme.Text(frame, "title")
    title:SetPoint("TOP", 0, -20)
    title:SetJustifyH("CENTER")
    title:SetText("Herald")

    local tagline = Theme.Text(frame, "tagline")
    tagline:SetPoint("TOP", title, "BOTTOM", 0, -3)
    tagline:SetJustifyH("CENTER")
    tagline:SetText("Your journey, shared with your community")

    local close = CreateFrame("Button", nil, frame, "UIPanelCloseButton")
    close:SetPoint("TOPRIGHT", -8, -8)

    -----------------------------------------------------------------------
    -- Left, top: on/off, status, pause
    -----------------------------------------------------------------------
    local statusCard = Theme.Card(frame, LEFT_W, STATUS_H)
    statusCard:SetPoint("TOPLEFT", MARGIN, -BODY_TOP)

    local enable = Theme.Check(statusCard, "Record my journey",
        "A log of your own milestones for your community. Nothing leaves your PC "
        .. "unless you share it.",
        LEFT_W - PAD * 2 - 34,
        function(checked)
            db.enabled = checked
            ns.NotifyChange()
        end)
    enable:SetPoint("TOPLEFT", PAD - 4, -PAD + 2)

    local statusLabel = Theme.Text(statusCard, "body", "help")
    statusLabel:SetPoint("BOTTOMLEFT", PAD, PAD + 4)
    statusLabel:SetText("Status:")

    local status = Theme.Text(statusCard, "body")
    status:SetPoint("LEFT", statusLabel, "RIGHT", 6, 0)

    local pause = CreateFrame("Button", nil, statusCard, "UIPanelButtonTemplate")
    pause:SetSize(116, 26)
    pause:SetPoint("BOTTOMRIGHT", -PAD, PAD - 2)
    pause:SetScript("OnClick", function()
        ns.SetPaused(not db.paused)
    end)

    local share = CreateFrame("Button", nil, statusCard, "UIPanelButtonTemplate")
    share:SetSize(168, 26)
    share:SetPoint("RIGHT", pause, "LEFT", -8, 0)
    share:SetText("Create Update String")
    share:SetScript("OnClick", function(self) UI.Share(self) end)
    share:SetScript("OnEnter", function(self)
        GameTooltip:SetOwner(self, "ANCHOR_RIGHT")
        GameTooltip:SetText("Share to Discord")
        GameTooltip:AddLine("Copies what's new since your last update. In Discord, type /heraldupdate "
            .. "and paste it. No companion app needed.", 1, 1, 1, true)
        GameTooltip:Show()
    end)
    share:SetScript("OnLeave", GameTooltip_Hide)

    -----------------------------------------------------------------------
    -- Left, bottom: what to record
    -----------------------------------------------------------------------
    local whatCard = Theme.Card(frame, LEFT_W, BODY_H - STATUS_H - GAP)
    whatCard:SetPoint("TOPLEFT", statusCard, "BOTTOMLEFT", 0, -GAP)

    local whatHeading = Theme.Text(whatCard, "heading")
    whatHeading:SetPoint("TOPLEFT", PAD, -PAD)
    whatHeading:SetText("What to record")

    local colW = (LEFT_W - PAD * 2) / 2
    local checks = {}
    for i, cat in ipairs(CATEGORIES) do
        local col = (i - 1) % 2
        local row = math.floor((i - 1) / 2)
        local cb = Theme.Check(whatCard, cat.label, cat.help, colW - 40, function(checked)
            db.categories[cat.key] = checked
            ns.NotifyChange()
        end)
        cb:SetPoint("TOPLEFT", PAD - 4 + col * colW, -46 - row * 50)
        cb.key = cat.key
        checks[#checks + 1] = cb
    end

    -- Loot quality
    local qLabel = Theme.Text(whatCard, "body", "help")
    qLabel:SetPoint("TOPLEFT", PAD, -258)
    qLabel:SetText("Loot quality:")

    local qButton = CreateFrame("Button", nil, whatCard, "UIPanelButtonTemplate")
    qButton:SetSize(116, 26)
    qButton:SetPoint("LEFT", qLabel, "RIGHT", 10, 0)
    qButton:RegisterForClicks("LeftButtonUp", "RightButtonUp")
    qButton:SetScript("OnClick", function(_, mouse)
        local idx = 1
        for i, q in ipairs(QUALITY_ORDER) do
            if q == db.lootMinQuality then idx = i end
        end
        idx = ((idx - 1 + ((mouse == "RightButton") and -1 or 1)) % #QUALITY_ORDER) + 1
        db.lootMinQuality = QUALITY_ORDER[idx]
        ns.NotifyChange()
    end)
    qButton:SetScript("OnEnter", function(self)
        GameTooltip:SetOwner(self, "ANCHOR_RIGHT")
        GameTooltip:SetText("Lowest loot quality")
        GameTooltip:AddLine("Left-click for higher, right-click for lower.", 1, 1, 1, true)
        GameTooltip:Show()
    end)
    qButton:SetScript("OnLeave", GameTooltip_Hide)

    local qValue = Theme.Text(whatCard, "body")
    qValue:SetPoint("LEFT", qButton, "RIGHT", 10, 0)

    local rule = Theme.Rule(whatCard, LEFT_W - PAD * 2)
    rule:SetPoint("TOPLEFT", PAD, -294)

    local together = Theme.Check(whatCard, "Together",
        "Name community or guild members you're grouped with.",
        LEFT_W - PAD * 2 - 34,
        function(checked)
            db.together = checked
            ns.NotifyChange()
        end)
    together:SetPoint("TOPLEFT", PAD - 4, -306)

    -----------------------------------------------------------------------
    -- Right: Recent
    -----------------------------------------------------------------------
    local recentCard = Theme.Card(frame, RIGHT_W, BODY_H)
    recentCard:SetPoint("TOPLEFT", statusCard, "TOPRIGHT", GAP, 0)

    local recentHeading = Theme.Text(recentCard, "heading")
    recentHeading:SetPoint("TOPLEFT", PAD, -PAD)
    recentHeading:SetText("Recent")

    local rows = {}
    for i = 1, RECENT_ROWS do
        local when = Theme.Text(recentCard, "help")
        when:SetPoint("TOPLEFT", PAD, -48 - (i - 1) * ROW_H)
        when:SetWidth(46)

        local what = Theme.Text(recentCard, "body")
        what:SetPoint("LEFT", when, "RIGHT", 6, 0)
        what:SetWidth(RIGHT_W - PAD * 2 - 52)
        what:SetWordWrap(false)

        rows[i] = { when = when, what = what }
    end

    local empty = Theme.Text(recentCard, "help")
    empty:SetPoint("TOPLEFT", PAD, -48)
    empty:SetWidth(RIGHT_W - PAD * 2)

    local footer = Theme.Text(recentCard, "help")
    footer:SetPoint("BOTTOMLEFT", PAD, PAD - 2)
    footer:SetText("/herald pause  ·  /herald resume")

    local version = Theme.Text(recentCard, "help")
    version:SetPoint("BOTTOMRIGHT", -PAD, PAD - 2)
    version:SetText("v" .. ns.version)

    local later = Theme.Text(recentCard, "help")
    later:SetPoint("BOTTOMLEFT", footer, "TOPLEFT", 0, 10)
    later:SetWidth(RIGHT_W - PAD * 2)
    later:SetSpacing(2)
    later:SetText("Coming later: dungeon clears with your community, and rare and boss kills. "
        .. "Honorable kills will be refined.")

    local footRule = Theme.Rule(recentCard, RIGHT_W - PAD * 2)
    footRule:SetPoint("BOTTOMLEFT", later, "TOPLEFT", 0, 8)

    -----------------------------------------------------------------------
    -- Refresh
    -----------------------------------------------------------------------
    function frame:Refresh()
        local state = ns.State()
        enable:SetChecked(db.enabled)

        if state == "recording" then
            status:SetText("Recording")
            Theme.SetColor(status, "good")
        elseif state == "paused" then
            status:SetText("Paused")
            Theme.SetColor(status, "warn")
        else
            status:SetText("Off")
            Theme.SetColor(status, "off")
        end

        pause:SetText(db.paused and "Resume" or "Pause")
        pause:SetEnabled(db.enabled)

        for _, cb in ipairs(checks) do
            cb:SetChecked(db.categories[cb.key])
            cb:SetShownEnabled(db.enabled)
        end

        together:SetChecked(db.together)
        together:SetShownEnabled(db.enabled)

        local lootOn = db.enabled and db.categories.loot
        local q = Theme.quality[db.lootMinQuality] or Theme.quality[3]
        qButton:SetText(q.name)
        qButton:SetEnabled(lootOn)
        qValue:SetText("|cff" .. Hex(q.color) .. "or better|r")
        qLabel:SetAlpha(lootOn and 1 or 0.45)
        qValue:SetAlpha(lootOn and 1 or 0.45)

        -- Read further back than we show, so a run of honorable kills can be folded into one line.
        local recent = BuildLines(ns.Recorder.Recent(200), RECENT_ROWS)
        for i, row in ipairs(rows) do
            local e = recent[i]
            if e then
                row.when:SetText(date("%H:%M", e.t))
                row.what:SetText(DescribeEntry(e))
            else
                row.when:SetText("")
                row.what:SetText("")
            end
        end
        if #recent == 0 then
            empty:SetText(db.enabled and "Nothing yet. Go make some history."
                or "Nothing recorded yet. Turn on \"Record my journey\" to begin.")
        else
            empty:SetText("")
        end
    end

    ns.OnChange(function()
        if frame:IsShown() then
            frame:Refresh()
        end
    end)
    frame:SetScript("OnShow", frame.Refresh)
end

function UI.Show()
    if not ns.db then
        return
    end
    if not frame then
        Build()
    end
    frame:Show()
end

function UI.Toggle()
    if frame and frame:IsShown() then
        frame:Hide()
    else
        UI.Show()
    end
end
