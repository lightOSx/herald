-- Look and feel: a parchment frame with a gold border and dark gilded panels,
-- so the text can be bright and easy to read. Built only from the game's own assets.
local _, ns = ...

local Theme = {}
ns.Theme = Theme

Theme.textures = {
    parchment = "Interface\\AchievementFrame\\UI-Achievement-Parchment-Horizontal",
    goldBorder = "Interface\\DialogFrame\\UI-DialogBox-Gold-Border",
}

Theme.fontFiles = {
    display = "Fonts\\MORPHEUS.TTF",   -- the carved, sharp lettering
    text = "Fonts\\FRIZQT__.TTF",      -- the game's standard UI font
}

-- Colors for text on the dark panels.
Theme.colors = {
    gold = { 1.00, 0.82, 0.30 },          -- window title
    paleGold = { 0.93, 0.84, 0.60 },      -- tagline
    heading = { 1.00, 0.80, 0.20 },       -- section headings, big moments
    body = { 1.00, 1.00, 1.00 },          -- main text: bright white
    help = { 0.86, 0.78, 0.62 },          -- secondary text: warm parchment tan
    good = { 0.40, 0.92, 0.40 },
    warn = { 1.00, 0.66, 0.18 },
    off = { 0.70, 0.66, 0.60 },
    band = { 0.09, 0.05, 0.02, 0.94 },    -- header band
    panel = { 0.07, 0.045, 0.02, 0.86 },  -- dark inset panels
    gilt = { 0.80, 0.60, 0.18, 1.00 },    -- gold lines and panel edges
}

-- Standard item quality colors, lightened where needed so they read on dark panels.
Theme.quality = {
    [2] = { name = "Uncommon", color = { 0.12, 1.00, 0.00 } },
    [3] = { name = "Rare", color = { 0.30, 0.62, 1.00 } },
    [4] = { name = "Epic", color = { 0.75, 0.42, 1.00 } },
    [5] = { name = "Legendary", color = { 1.00, 0.50, 0.00 } },
}

-- Text styles: font file, size, template to fall back on, color.
local STYLES = {
    title = { "display", 36, "GameFontNormalHuge", "gold" },
    tagline = { "text", 13, "GameFontHighlight", "paleGold" },
    heading = { "display", 21, "GameFontNormalLarge", "heading" },
    body = { "text", 15, "GameFontHighlight", "body" },
    help = { "text", 13, "GameFontHighlight", "help" },
}

function Theme.SetColor(fs, colorKey)
    local c = Theme.colors[colorKey] or Theme.colors.body
    fs:SetTextColor(c[1], c[2], c[3])
end

function Theme.Text(parent, style, colorKey)
    local s = STYLES[style] or STYLES.body
    local fs = parent:CreateFontString(nil, "OVERLAY", s[3])
    -- Use the named font; if the client cannot load it, keep the template's font at our size.
    if not fs:SetFont(Theme.fontFiles[s[1]], s[2], "") then
        local file = fs:GetFont()
        fs:SetFont(file, s[2], "")
    end
    fs:SetJustifyH("LEFT")
    fs:SetShadowColor(0, 0, 0, 1)
    fs:SetShadowOffset(1, -1)
    Theme.SetColor(fs, colorKey or s[4])
    return fs
end

function Theme.Rule(parent, width, height)
    local t = parent:CreateTexture(nil, "ARTWORK")
    local c = Theme.colors.gilt
    t:SetColorTexture(c[1], c[2], c[3], c[4])
    t:SetSize(width, height or 1)
    return t
end

function Theme.ApplyPanel(frame)
    frame:SetBackdrop({
        bgFile = Theme.textures.parchment,
        edgeFile = Theme.textures.goldBorder,
        tile = false,
        edgeSize = 32,
        insets = { left = 11, right = 12, top = 12, bottom = 11 },
    })
end

-- The dark band with the gold title across the top of the window.
function Theme.HeaderBand(frame, height)
    local band = frame:CreateTexture(nil, "BACKGROUND", nil, 1)
    local c = Theme.colors.band
    band:SetColorTexture(c[1], c[2], c[3], c[4])
    band:SetPoint("TOPLEFT", 11, -12)
    band:SetPoint("TOPRIGHT", -12, -12)
    band:SetHeight(height)

    local edge = Theme.Rule(frame, 10, 2)
    edge:ClearAllPoints()
    edge:SetPoint("TOPLEFT", band, "BOTTOMLEFT", 0, 0)
    edge:SetPoint("TOPRIGHT", band, "BOTTOMRIGHT", 0, 0)
    return band
end

-- A dark panel with a thin gold edge, set into the parchment.
function Theme.Card(parent, width, height)
    local card = CreateFrame("Frame", nil, parent)
    card:SetSize(width, height)

    local fill = card:CreateTexture(nil, "BACKGROUND")
    local p = Theme.colors.panel
    fill:SetColorTexture(p[1], p[2], p[3], p[4])
    fill:SetAllPoints()

    local g = Theme.colors.gilt
    local function Edge(a1, a2, w, h)
        local t = card:CreateTexture(nil, "BORDER")
        t:SetColorTexture(g[1], g[2], g[3], 0.85)
        t:SetPoint(a1)
        t:SetPoint(a2)
        if w then t:SetWidth(w) end
        if h then t:SetHeight(h) end
    end
    Edge("TOPLEFT", "TOPRIGHT", nil, 1)
    Edge("BOTTOMLEFT", "BOTTOMRIGHT", nil, 1)
    Edge("TOPLEFT", "BOTTOMLEFT", 1, nil)
    Edge("TOPRIGHT", "BOTTOMRIGHT", 1, nil)

    return card
end

local function PlayCheckSound(on)
    if SOUNDKIT and PlaySound then
        PlaySound(on and SOUNDKIT.IG_MAINMENU_OPTION_CHECKBOX_ON or SOUNDKIT.IG_MAINMENU_OPTION_CHECKBOX_OFF)
    end
end

-- A checkbox with a label and an optional line of help text under it.
function Theme.Check(parent, label, help, width, onClick)
    local cb = CreateFrame("CheckButton", nil, parent, "UICheckButtonTemplate")
    cb:SetSize(28, 28)

    cb.label = Theme.Text(cb, "body")
    cb.label:SetPoint("LEFT", cb, "RIGHT", 3, 1)
    cb.label:SetText(label)

    if help then
        cb.help = Theme.Text(cb, "help")
        cb.help:SetPoint("TOPLEFT", cb.label, "BOTTOMLEFT", 0, -3)
        cb.help:SetWidth(width or 200)
        cb.help:SetText(help)
    end

    -- Clicking the label toggles too.
    cb:SetHitRectInsets(0, -((cb.label:GetStringWidth() or 100) + 8), 0, 0)

    cb:SetScript("OnClick", function(self)
        PlayCheckSound(self:GetChecked())
        if onClick then
            onClick(self:GetChecked() and true or false)
        end
    end)

    function cb:SetShownEnabled(enabled)
        local a = enabled and 1 or 0.45
        if enabled then self:Enable() else self:Disable() end
        self.label:SetAlpha(a)
        if self.help then self.help:SetAlpha(a) end
    end

    return cb
end
