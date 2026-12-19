-- Herald core: saved data, defaults, slash commands and the game Settings entry.
local ADDON_NAME, ns = ...

ns.name = "Herald"

local function GetMetadata(field)
    local fn = (C_AddOns and C_AddOns.GetAddOnMetadata) or GetAddOnMetadata
    return fn and fn(ADDON_NAME, field) or nil
end
ns.version = GetMetadata("Version") or "dev"

-- Per-character settings: a member may want Herald on for one character and not another.
local CHAR_DEFAULTS = {
    schema = 1,
    enabled = false,      -- opt-in: nothing is recorded until the member turns it on
    paused = false,
    lootMinQuality = 3,   -- Rare and better
    together = true,      -- name community members in my group
    categories = {
        levels = true,
        loot = true,
        deaths = true,
        exploration = true,
        professions = true,
        pvp = true,
        reputation = true,
    },
    milestonesDone = {},  -- profession milestones already recorded, so each counts once
}

-- Account-wide log, so the companion app only has to watch one file per account.
local ACCOUNT_DEFAULTS = {
    schema = 1,
    seq = 0,
    entries = {},
}

local function ApplyDefaults(target, defaults)
    for key, value in pairs(defaults) do
        if type(value) == "table" then
            if type(target[key]) ~= "table" then
                target[key] = {}
            end
            ApplyDefaults(target[key], value)
        elseif target[key] == nil then
            target[key] = value
        end
    end
end

function ns.Print(msg)
    print("|cffe6b422Herald|r: " .. tostring(msg))
end

local listeners = {}
function ns.OnChange(fn)
    listeners[#listeners + 1] = fn
end
function ns.NotifyChange()
    for _, fn in ipairs(listeners) do
        fn()
    end
end

function ns.State()
    if not ns.db.enabled then
        return "off"
    elseif ns.db.paused then
        return "paused"
    end
    return "recording"
end

function ns.SetPaused(paused)
    ns.db.paused = paused and true or false
    ns.NotifyChange()
end

-- Esc > Options > AddOns entry that points to the Herald window.
local function RegisterSettingsEntry()
    local panel = CreateFrame("Frame")
    panel.name = ns.name

    local title = panel:CreateFontString(nil, "ARTWORK", "GameFontNormalLarge")
    title:SetPoint("TOPLEFT", 16, -16)
    title:SetText(ns.name)

    local text = panel:CreateFontString(nil, "ARTWORK", "GameFontHighlight")
    text:SetPoint("TOPLEFT", title, "BOTTOMLEFT", 0, -8)
    text:SetWidth(520)
    text:SetJustifyH("LEFT")
    text:SetText("Herald has its own window. You can also open it any time with /herald.")

    local button = CreateFrame("Button", nil, panel, "UIPanelButtonTemplate")
    button:SetSize(160, 26)
    button:SetPoint("TOPLEFT", text, "BOTTOMLEFT", 0, -12)
    button:SetText("Open Herald")
    button:SetScript("OnClick", function()
        if SettingsPanel and SettingsPanel:IsShown() then
            HideUIPanel(SettingsPanel)
        elseif InterfaceOptionsFrame and InterfaceOptionsFrame:IsShown() then
            HideUIPanel(InterfaceOptionsFrame)
        end
        ns.UI.Show()
    end)

    if Settings and Settings.RegisterCanvasLayoutCategory and Settings.RegisterAddOnCategory then
        local category = Settings.RegisterCanvasLayoutCategory(panel, ns.name)
        Settings.RegisterAddOnCategory(category)
    elseif InterfaceOptions_AddCategory then
        InterfaceOptions_AddCategory(panel)
    end
end

SLASH_HERALD1 = "/herald"
SlashCmdList.HERALD = function(msg)
    msg = strtrim(msg or ""):lower()
    if not ns.db then
        return
    end
    if msg == "share" then
        ns.UI.Share()
    elseif msg == "pause" or msg == "resume" then
        if ns.State() == "off" then
            ns.Print("Herald is off. Type /herald to turn it on.")
            return
        end
        ns.SetPaused(msg == "pause")
        ns.Print(msg == "pause" and "Paused. Nothing new will be recorded." or "Resumed.")
    elseif msg == "help" then
        ns.Print("/herald opens the window. /herald share copies an update for Discord. "
            .. "/herald pause and /herald resume work from chat.")
    else
        ns.UI.Toggle()
    end
end

function Herald_OnAddonCompartmentClick()
    ns.UI.Toggle()
end

local loader = CreateFrame("Frame")
loader:RegisterEvent("ADDON_LOADED")
loader:SetScript("OnEvent", function(self, _, name)
    if name ~= ADDON_NAME then
        return
    end
    self:UnregisterEvent("ADDON_LOADED")

    HeraldCharDB = type(HeraldCharDB) == "table" and HeraldCharDB or {}
    ApplyDefaults(HeraldCharDB, CHAR_DEFAULTS)
    ns.db = HeraldCharDB

    HeraldDB = type(HeraldDB) == "table" and HeraldDB or {}
    ApplyDefaults(HeraldDB, ACCOUNT_DEFAULTS)
    ns.accountDB = HeraldDB

    RegisterSettingsEntry()
    if ns.Recorder then
        ns.Recorder.Start()
    end
end)
