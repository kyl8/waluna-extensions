-- Waluna Profile Cosmetics Auto-Builder & Updater Plugin
-- Builds and auto-updates Avatar Decorations, Nameplates, and Multi-Layer Profile Effects
-- directly from upstream catalogs (3limssmile/Discord-Profile-Editor, Decor/Vencord, Wickstudio,
-- or raw Discord collectibles-categories/v2 captures), archiving local offline snapshots.

local SCHEDULE_ID = "refresh_avatar_decorations"
local REFRESH_HOOK = "on_avatar_decorations_refresh"
local LOCAL_MANIFEST = "pack.json"
local SOURCE_CONFIG = "source-config.json"
local DEFAULT_CAPTURE_FILE = "collectibles-capture.json"

local DEFAULT_THREELIMS_URL = "https://raw.githubusercontent.com/3limssmile/Discord-Profile-Editor/main/editor/js/catalog.js"
local DEFAULT_DECOR_URL = "https://decor.fieryflames.dev/api/decorations/presets"
local DEFAULT_DECOR_CDN = "https://ugc.decor.fieryflames.dev"
local DEFAULT_WICKSTUDIO_URL = "https://raw.githubusercontent.com/wickstudio/Discord-Avatar-Decoration-Bot/main/effects.json"
local DEFAULT_FALLBACK_PACK_URL = "https://raw.githubusercontent.com/kyl8/waluna-extensions/main/cosmetics/pack.json"

local SNAP_THREELIMS = "snapshots/3limssmile_catalog.json"
local SNAP_DECOR = "snapshots/decor_presets.json"
local SNAP_WICKSTUDIO = "snapshots/wickstudio_effects.json"
local SNAP_COLLECTIBLES = "snapshots/collectibles_v2.json"

local PALETTE_COLORS = {
  crimson = "#e11d48",
  berry = "#d946ef",
  sky = "#38bdf8",
  teal = "#14b8a6",
  forest = "#22c55e",
  bubble_gum = "#f472b6",
  violet = "#8b5cf6",
  cobalt = "#3b82f6",
  clover = "#10b981",
  lemon = "#eab308",
  white = "#e4e4e7",
  blurple = "#5865f2",
  amber = "#f59e0b",
  rose = "#fb7185",
  indigo = "#6366f1",
  emerald = "#10b981",
  orange = "#f97316",
  pink = "#ec4899",
  purple = "#a855f7",
  blue = "#3b82f6",
  green = "#22c55e",
  red = "#ef4444",
  yellow = "#eab308",
  cyan = "#06b6d4"
}

local ANIME_KEYWORDS = {
  "anime", "manga", "sakura", "kitsune", "kawaii", "katana", "shonen", "oni", "yokai",
  "torii", "ramen", "miku", "naruto", "luffy", "goku", "frieren", "ghibli", "mecha",
  "samurai", "ninja", "boba", "matcha", "otaku", "neko", "cyberpunk", "evangelion",
  "chainsaw", "jujutsu", "demon slayer", "lofi", "tokyo", "kyoto", "bonsai", "koi",
  "origami", "lantern", "daruma", "hanami", "genshin", "honkai", "zenless", "miyabi",
  "persona", "aespa", "chibi", "magical girl"
}

local GAMING_KEYWORDS = {
  "game", "gaming", "gamer", "pixel", "arcade", "retro", "controller", "valorant",
  "arcane", "jinx", "league", "minecraft", "zelda", "mario", "sonic", "portal",
  "doom", "marvel", "spider", "avengers", "star wars", "jedi", "sith", "hollow knight",
  "undertale", "fallout", "overwatch", "halo", "elden", "dark souls", "fortnite",
  "street fighter", "splatoon", "stardew", "cyber", "glitch", "hud", "matrix",
  "quest", "dungeon", "rpg", "d20", "dice", "synthwave", "vaporwave", "batman"
}

local CUTE_KEYWORDS = {
  "cat", "kitty", "kitten", "paw", "bunny", "rabbit", "dog", "puppy", "shiba", "corgi",
  "bear", "panda", "fox", "frog", "duck", "penguin", "capybara", "axolotl", "shark",
  "plush", "cute", "cozy", "sleepy", "heart", "love", "cupid", "pastel", "candy",
  "cake", "cookie", "strawberry", "peach", "cherry", "ribbon", "bow", "sparkle",
  "pink", "fluffy", "unicorn", "bee", "dino", "sanrio", "hello kitty", "kuromi",
  "cinnamoroll", "wumpus", "clyde"
}

local NATURE_KEYWORDS = {
  "autumn", "fall", "spring", "summer", "winter", "flower", "floral", "blossom",
  "bloom", "petal", "rose", "tulip", "daisy", "sunflower", "lavender", "clover",
  "leaf", "leaves", "tree", "forest", "garden", "bamboo", "mushroom", "ocean",
  "sea", "wave", "coral", "beach", "water", "rain", "cloud", "sky", "sunset",
  "sunrise", "rainbow", "snow", "frost", "mountain", "butterfly", "firefly", "bird"
}

local FANTASY_KEYWORDS = {
  "galaxy", "cosmic", "space", "nebula", "star", "moon", "lunar", "eclipse", "aurora",
  "void", "portal", "magic", "mystic", "arcane", "witch", "wizard", "crystal", "gem",
  "holo", "aura", "glow", "neon", "plasma", "lightning", "storm", "fire", "flame",
  "ember", "phoenix", "dragon", "fairy", "angel", "halo", "wings", "celestial",
  "devil", "demon", "skull", "ghost", "phantom", "spirit", "halloween", "vampire",
  "goth", "dark", "shadow", "midnight", "crimson", "crown", "sword", "gold", "chrome"
}

local function trim(s)
  if type(s) ~= "string" then
    return ""
  end
  return (s:gsub("^%s+", ""):gsub("%s+$", ""))
end

local function slugify(input)
  local s = string.lower(trim(input))
  s = s:gsub("[^a-z0-9]+", "-")
  s = s:gsub("^%-+", ""):gsub("%-+$", "")
  if #s > 48 then
    s = s:sub(1, 48):gsub("%-+$", "")
  end
  if s == "" then
    return "cosmetic"
  end
  return s
end

local function clean_title(raw)
  local s = trim(raw)
  s = s:gsub("_", " "):gsub("%s+", " ")
  local stripped = trim(s:gsub("[Bb][Uu][Nn][Dd][Ll][Ee]$", ""))
  if stripped ~= "" then
    return stripped
  end
  if s == "" then
    return "Cosmetic"
  end
  return s
end

-- Lightweight deterministic 64-bit-ish hex digest in pure Lua (2x 32-bit FNV-1a lanes -> 16 hex chars)
-- padded cleanly to a valid deterministic identifier hash for catalog items.
local function stable_hash64(str)
  local h1 = 2166136261
  local h2 = 3359036143
  local mod = 4294967296
  for i = 1, #str do
    local b = string.byte(str, i)
    h1 = ((h1 ~ b) * 16777619) % mod
    h2 = ((h2 ~ (b * 31 + i)) * 16777619) % mod
  end
  return string.format("%08x%08x", h1, h2)
end

local function map_palette_color(raw)
  local key = string.lower(trim(raw))
  if key:match("^#%x%x%x%x%x%x$") or key:match("^#%x%x%x$") then
    return key
  end
  return PALETTE_COLORS[key] or "#71717a"
end

local function matches_keywords(lower, list)
  for _, kw in ipairs(list) do
    if lower:find(kw, 1, true) then
      return true
    end
  end
  return false
end

local function classify_category(item_type, text)
  local lower = string.lower(trim(text))
  if item_type == "nameplate" then
    if lower:find("flag", 1, true) then
      return "bandeiras"
    end
    if matches_keywords(lower, GAMING_KEYWORDS) then return "jogos" end
    if matches_keywords(lower, CUTE_KEYWORDS) then return "fofo" end
    if matches_keywords(lower, NATURE_KEYWORDS) then return "natureza" end
    if matches_keywords(lower, FANTASY_KEYWORDS) then return "fantasia" end
    return "outros"
  end
  if matches_keywords(lower, ANIME_KEYWORDS) then return "anime" end
  if matches_keywords(lower, GAMING_KEYWORDS) then return "jogos" end
  if matches_keywords(lower, CUTE_KEYWORDS) then return "fofo" end
  if matches_keywords(lower, NATURE_KEYWORDS) then return "natureza" end
  if matches_keywords(lower, FANTASY_KEYWORDS) then return "fantasia" end
  return "outros"
end

local function extract_discord_preset_hash(raw_url)
  if type(raw_url) ~= "string" then
    return nil
  end
  local hash = raw_url:lower():match("/avatar%-decoration%-presets/(a_%x+)")
  if hash then
    return hash
  end
  return raw_url:lower():match("(a_%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x%x)")
end

local function normalize_discord_preset_url(raw_url, passthrough)
  local u = trim(raw_url)
  if u == "" then
    return ""
  end
  local asset = u:match("/avatar%-decoration%-presets/([a-zA-Z0-9_]+)%.[a-zA-Z0-9]+")
  if asset then
    local pt = passthrough and "true" or "false"
    return "https://cdn.discordapp.com/avatar-decoration-presets/" .. asset .. ".png?size=300&passthrough=" .. pt
  end
  return u
end

local function read_source_config()
  if not waluna.assets.exists(SOURCE_CONFIG) then
    return {}
  end
  local ok, config = pcall(function()
    return waluna.assets.read_json_file(SOURCE_CONFIG)
  end)
  if ok and type(config) == "table" then
    return config
  end
  return {}
end

local function fetch_text_with_snapshot(url, snap_path, timeout_ms)
  if type(url) == "string" and url:match("^https?://") then
    local ok, resp = pcall(function()
      return waluna.http.request({
        url = url,
        timeoutMs = timeout_ms or 25000,
        headers = {
          ["user-agent"] = "waluna-avatar-decorations-plugin/1.1"
        }
      })
    end)
    if ok and type(resp) == "table" and resp.ok and type(resp.body) == "string" and #resp.body > 0 then
      return resp.body, "remote"
    end
  end
  if snap_path and waluna.assets.exists(snap_path) then
    local ok, cached = pcall(function()
      return waluna.assets.read_file(snap_path)
    end)
    if ok and type(cached) == "string" and #cached > 0 then
      return cached, "snapshot"
    end
  end
  return nil, "failed"
end

-- Extract JSON object from JS file like `/* ... */\nwindow.DISCORD_CATALOG={...};`
-- and parse via native Rust serde_json through waluna.assets.write + read_json_file.
local function parse_json_via_snapshot(raw_text, snap_path)
  local first_brace = raw_text:find("{", 1, true)
  local last_brace = raw_text:match(".*()}")
  if not first_brace or not last_brace or last_brace <= first_brace then
    return nil
  end
  local clean_json = raw_text:sub(first_brace, last_brace)
  local ok_write = pcall(function()
    waluna.assets.write(snap_path, clean_json)
  end)
  if not ok_write then
    return nil
  end
  local ok_read, parsed = pcall(function()
    return waluna.assets.read_json_file(snap_path)
  end)
  if ok_read and type(parsed) == "table" then
    return parsed
  end
  return nil
end

-- Exact Lua port of 3limssmile/Discord-Profile-Editor's tools/build_catalog.py:
-- converts Discord's GET /api/v9/collectibles-categories/v2 JSON (or _capture/capture.json)
-- into the compact DISCORD_CATALOG structure so Waluna stays independent of upstream repos.
local function compact_collectibles_v2(raw_table)
  if type(raw_table) ~= "table" then
    return nil
  end

  local data = raw_table
  if type(raw_table.grab) == "table" then
    for k, v in pairs(raw_table.grab) do
      if type(k) == "string" and k:lower():find("collectibles-categories", 1, true) and type(v) == "string" then
        local parsed = parse_json_via_snapshot(v, "snapshots/collectibles_grab_inner.json")
        if type(parsed) == "table" then
          data = parsed
          break
        end
      end
    end
  end

  if type(data.categories) ~= "table" then
    return nil
  end

  local cats = {}
  local decos, effects, plates = {}, {}, {}
  local seen_dec, seen_eff, seen_np = {}, {}, {}

  for ci, cat in ipairs(data.categories) do
    local cat_name = type(cat.name) == "string" and cat.name or ""
    cats[ci] = cat_name
    local products = type(cat.products) == "table" and cat.products or {}
    for _, prod in ipairs(products) do
      local pname = type(prod.name) == "string" and prod.name or ""
      local bundled = {}
      if type(prod.bundled_products) == "table" then
        for _, b in ipairs(prod.bundled_products) do
          if type(b.sku_id) == "string" and type(b.name) == "string" then
            bundled[b.sku_id] = b.name
          end
        end
      end
      local items = type(prod.items) == "table" and prod.items or {}
      for _, it in ipairs(items) do
        local sku = tostring(it.sku_id or "")
        if sku ~= "" then
          local name = bundled[sku]
          if not name or name == "" then
            if prod.type == 1000 and type(it.title) == "string" and it.title ~= "" then
              name = it.title
            else
              name = pname
            end
          end

          if it.type == 0 and not seen_dec[sku] and type(it.asset) == "string" and it.asset ~= "" then
            seen_dec[sku] = true
            table.insert(decos, { s = sku, n = name, ne = name, a = it.asset, l = it.label or "", c = ci - 1 })
          elseif it.type == 1 and not seen_eff[sku] and type(it.effects) == "table" and #it.effects > 0 then
            seen_eff[sku] = true
            local eff_layers = {}
            for _, e in ipairs(it.effects) do
              if type(e.src) == "string" and e.src ~= "" then
                table.insert(eff_layers, {
                  e.src,
                  e.loop and 1 or 0,
                  tonumber(e.duration) or 3000,
                  tonumber(e.start) or 0,
                  tonumber(e.loopDelay) or 0,
                  tonumber(e.zIndex) or 100
                })
              end
            end
            if #eff_layers > 0 then
              table.insert(effects, {
                s = sku,
                n = (type(it.title) == "string" and it.title ~= "") and it.title or name,
                ne = (type(it.title) == "string" and it.title ~= "") and it.title or name,
                t = it.thumbnailPreviewSrc or "",
                r = it.reducedMotionSrc or "",
                c = ci - 1,
                e = eff_layers
              })
            end
          elseif it.type == 2 and not seen_np[sku] and type(it.asset) == "string" and it.asset ~= "" then
            seen_np[sku] = true
            table.insert(plates, {
              s = sku,
              n = name,
              ne = name,
              a = it.asset,
              p = it.palette or "",
              l = it.label or "",
              c = ci - 1
            })
          end
        end
      end
    end
  end

  return {
    categories = cats,
    categoriesEn = cats,
    decorations = decos,
    effects = effects,
    nameplates = plates
  }
end

local function ingest_compact_catalog(cat, source_id, priority, collector)
  if type(cat) ~= "table" then
    return 0, 0, 0
  end
  local cats_en = type(cat.categoriesEn) == "table" and cat.categoriesEn or {}
  local cats_pl = type(cat.categories) == "table" and cat.categories or {}
  local function cat_label(idx)
    if type(idx) ~= "number" then return "" end
    local v = cats_en[idx + 1] or cats_pl[idx + 1]
    return type(v) == "string" and v or ""
  end

  local dec_n, np_n, eff_n = 0, 0, 0

  -- 1. Avatar Decorations
  if type(cat.decorations) == "table" then
    for _, d in ipairs(cat.decorations) do
      local asset = trim(d.a)
      if asset ~= "" then
        local title = clean_title((type(d.ne) == "string" and d.ne ~= "") and d.ne or (d.n or d.s or "Decoration"))
        local animated = asset:lower():sub(1, 2) == "a_"
        local raw_cdn = "https://cdn.discordapp.com/avatar-decoration-presets/" .. asset .. ".png"
        local url = normalize_discord_preset_url(raw_cdn, true)
        local static_url = normalize_discord_preset_url(raw_cdn, false)
        collector.add({
          type = "decoration",
          name = title,
          category = classify_category("decoration", title .. " " .. cat_label(d.c)),
          source = source_id,
          priority = priority,
          animated = animated,
          url = url,
          staticUrl = static_url,
          scale = 1.2,
          dedupKey = "decoration::" .. asset:lower()
        })
        dec_n = dec_n + 1
      end
    end
  end

  -- 2. Profile Effects (multi-layer)
  if type(cat.effects) == "table" then
    for _, ef in ipairs(cat.effects) do
      if type(ef.e) == "table" and #ef.e > 0 then
        local layers = {}
        local layer_sig = {}
        for i, tuple in ipairs(ef.e) do
          if type(tuple) == "table" and type(tuple[1]) == "string" and trim(tuple[1]) ~= "" then
            local src = trim(tuple[1])
            local is_loop = (tuple[2] == 1 or tuple[2] == true)
            local duration_ms = tonumber(tuple[3]) or 3000
            local start_ms = tonumber(tuple[4]) or 0
            local loop_delay_ms = tonumber(tuple[5]) or 0
            local z_order = tonumber(tuple[6]) or i
            table.insert(layers, {
              url = src,
              zOrder = z_order,
              startMs = start_ms,
              durationMs = duration_ms,
              loop = is_loop,
              loopDelayMs = loop_delay_ms,
              position = is_loop and "loop" or "intro"
            })
            table.insert(layer_sig, src)
          end
        end
        if #layers > 0 then
          local title = clean_title((type(ef.ne) == "string" and ef.ne ~= "") and ef.ne or (ef.n or ef.s or "Profile Effect"))
          local thumb = trim(ef.t)
          local reduced = trim(ef.r)
          if thumb == "" then thumb = reduced end
          if reduced == "" then reduced = thumb end
          local sku = trim(tostring(ef.s or ""))
          collector.add({
            type = "profile_effect",
            name = title,
            category = classify_category("profile_effect", title .. " " .. cat_label(ef.c)),
            source = source_id,
            priority = priority,
            animated = true,
            staticUrl = thumb ~= "" and thumb or nil,
            reducedMotionUrl = reduced ~= "" and reduced or nil,
            layers = layers,
            sig = table.concat(layer_sig, "|"),
            dedupKey = "profile_effect::" .. (sku ~= "" and sku or slugify(title))
          })
          eff_n = eff_n + 1
        end
      end
    end
  end

  -- 3. Nameplates
  if type(cat.nameplates) == "table" then
    for _, np in ipairs(cat.nameplates) do
      local asset = trim(np.a):gsub("^/+", ""):gsub("/+$", "")
      if asset ~= "" then
        local title = clean_title((type(np.ne) == "string" and np.ne ~= "") and np.ne or (np.n or np.s or "Nameplate"))
        local base = "https://cdn.discordapp.com/assets/collectibles/" .. asset
        collector.add({
          type = "nameplate",
          name = title,
          category = classify_category("nameplate", title .. " " .. cat_label(np.c)),
          source = source_id,
          priority = priority,
          animated = true,
          url = base .. "/asset.webm",
          staticUrl = base .. "/static.png",
          paletteColor = map_palette_color(np.p),
          dedupKey = "nameplate::" .. asset:lower()
        })
        np_n = np_n + 1
      end
    end
  end

  return dec_n, np_n, eff_n
end

local function make_collector()
  local by_key = {}
  local by_name = {}
  local order = {}
  local used_sources = {}

  local function should_replace(existing, incoming)
    if incoming.animated ~= existing.animated then
      return incoming.animated
    end
    if incoming.priority ~= existing.priority then
      return incoming.priority < existing.priority
    end
    if (incoming.staticUrl ~= nil) ~= (existing.staticUrl ~= nil) then
      return incoming.staticUrl ~= nil
    end
    return false
  end

  return {
    add = function(entry)
      local key = entry.dedupKey
      local name_key = entry.type .. "::name::" .. slugify(entry.name)
      local existing = (key and by_key[key]) or by_name[name_key]
      if existing then
        if should_replace(existing, entry) then
          if not entry.staticUrl and existing.staticUrl then
            entry.staticUrl = existing.staticUrl
          end
          for k, v in pairs(entry) do
            existing[k] = v
          end
        else
          if not existing.staticUrl and entry.staticUrl then
            existing.staticUrl = entry.staticUrl
          end
        end
        if key and not by_key[key] then by_key[key] = existing end
        if not by_name[name_key] then by_name[name_key] = existing end
        return
      end

      table.insert(order, entry)
      if key then by_key[key] = entry end
      by_name[name_key] = entry
    end,

    finalize = function(pack_id, pack_name)
      local items = {}
      local dec_count, np_count, eff_count = 0, 0, 0
      for _, entry in ipairs(order) do
        used_sources[entry.source] = true
        local sig_input = entry.type .. ":" .. (entry.url or entry.sig or entry.name)
        local h = stable_hash64(sig_input)
        local item_id = slugify(entry.name) .. "-" .. h:sub(1, 6)
        local sha_pad = h .. stable_hash64(sig_input .. "#2") .. stable_hash64(sig_input .. "#3") .. stable_hash64(sig_input .. "#4")

        local item = {
          id = item_id,
          type = entry.type,
          name = entry.name,
          category = entry.category or "outros",
          source = entry.source,
          animated = entry.animated and true or false,
          sha256 = sha_pad
        }
        if entry.type == "profile_effect" then
          item.staticUrl = entry.staticUrl
          item.reducedMotionUrl = entry.reducedMotionUrl
          item.layers = entry.layers
          eff_count = eff_count + 1
        elseif entry.type == "nameplate" then
          item.url = entry.url
          item.staticUrl = entry.staticUrl
          item.paletteColor = entry.paletteColor or "#71717a"
          np_count = np_count + 1
        else
          item.url = entry.url
          item.staticUrl = entry.staticUrl
          item.scale = entry.scale or 1.2
          dec_count = dec_count + 1
        end
        table.insert(items, item)
      end

      local credits = {}
      if used_sources["3limssmile"] or used_sources["discord-capture"] or eff_count > 0 then
        table.insert(credits, {
          name = "3limssmile — Discord-Profile-Editor",
          url = "https://github.com/3limssmile/Discord-Profile-Editor",
          note = "Catalog reference, profile effect layer structure, and profile preview inspiration"
        })
      end
      if used_sources["decor"] then
        table.insert(credits, {
          name = "Decor (Vencord)",
          url = "https://github.com/decor-discord",
          note = "Open-source community avatar decorations"
        })
      end
      if np_count > 0 then
        table.insert(credits, {
          name = "lezzthanthree — Discord-Nameplate",
          url = "https://github.com/lezzthanthree/Discord-Nameplate",
          note = "Nameplate layout reference"
        })
      end
      if used_sources["wickstudio"] then
        table.insert(credits, {
          name = "wickstudio — Discord-Avatar-Decoration-Bot",
          url = "https://github.com/wickstudio/Discord-Avatar-Decoration-Bot",
          note = "Preset effects catalog"
        })
      end

      return {
        id = pack_id or "avatar-decorations",
        name = pack_name or "Avatar Decorations",
        version = "1.1.0",
        fallbackBaseUrl = "https://raw.githubusercontent.com/kyl8/waluna-extensions/main/cosmetics",
        credits = credits,
        items = items
      }, dec_count, np_count, eff_count
    end
  }
end

local function build_and_sync_catalog(config)
  local collector = make_collector()
  local report = {
    sources = {},
    decorations = 0,
    nameplates = 0,
    profileEffects = 0
  }

  -- 1. Direct Discord collectibles-categories/v2 capture (local file or configured URL)
  local capture_file = config.collectiblesFile or DEFAULT_CAPTURE_FILE
  if type(capture_file) == "string" and waluna.assets.exists(capture_file) then
    local ok, raw_cap = pcall(function()
      return waluna.assets.read_json_file(capture_file)
    end)
    if ok and type(raw_cap) == "table" then
      local compact = compact_collectibles_v2(raw_cap)
      if compact then
        pcall(function() waluna.assets.write_json(SNAP_COLLECTIBLES, compact) end)
        local d, n, e = ingest_compact_catalog(compact, "discord-capture", 2, collector)
        report.sources["discord-capture"] = { mode = "local-file", decorations = d, nameplates = n, effects = e }
      end
    end
  elseif type(config.collectiblesUrl) == "string" and config.collectiblesUrl:match("^https?://") then
    local body, mode = fetch_text_with_snapshot(config.collectiblesUrl, SNAP_COLLECTIBLES, 25000)
    if body then
      local parsed = parse_json_via_snapshot(body, SNAP_COLLECTIBLES)
      local compact = compact_collectibles_v2(parsed)
      if compact then
        local d, n, e = ingest_compact_catalog(compact, "discord-capture", 2, collector)
        report.sources["discord-capture"] = { mode = mode, decorations = d, nameplates = n, effects = e }
      end
    end
  end

  -- 2. Decor / Vencord community presets (priority 2)
  if config.enableDecor ~= false then
    local decor_url = config.decorUrl or DEFAULT_DECOR_URL
    local decor_cdn = (config.decorCdnUrl or DEFAULT_DECOR_CDN):gsub("/+$", "")
    local body, mode = fetch_text_with_snapshot(decor_url, SNAP_DECOR, 20000)
    if body then
      local ok_w = pcall(function() waluna.assets.write(SNAP_DECOR, body) end)
      local ok_r, presets = false, nil
      if ok_w then
        ok_r, presets = pcall(function() return waluna.assets.read_json_file(SNAP_DECOR) end)
      end
      if ok_r and type(presets) == "table" then
        local count = 0
        for _, preset in ipairs(presets) do
          if type(preset.decorations) == "table" then
            for _, dec in ipairs(preset.decorations) do
              local hash = trim(dec.hash)
              if hash ~= "" then
                local title = clean_title((type(dec.alt) == "string" and dec.alt ~= "") and dec.alt or (preset.name or "Decoration"))
                collector.add({
                  type = "decoration",
                  name = title,
                  category = classify_category("decoration", title),
                  source = "decor",
                  priority = 2,
                  animated = dec.animated == true,
                  url = decor_cdn .. "/" .. hash .. ".png",
                  scale = 1.2,
                  dedupKey = "decoration::decor::" .. hash:lower()
                })
                count = count + 1
              end
            end
          end
        end
        report.sources["decor"] = { mode = mode, decorations = count }
      end
    end
  end

  -- 3. 3limssmile/Discord-Profile-Editor catalog.js (priority 3 -> Decorations + Nameplates + Profile Effects)
  if config.enableThreeLims ~= false then
    local catalog_url = config.catalogUrl or DEFAULT_THREELIMS_URL
    local body, mode = fetch_text_with_snapshot(catalog_url, SNAP_THREELIMS, 25000)
    if body then
      local parsed = parse_json_via_snapshot(body, SNAP_THREELIMS)
      if parsed then
        local d, n, e = ingest_compact_catalog(parsed, "3limssmile", 3, collector)
        report.sources["3limssmile"] = { mode = mode, decorations = d, nameplates = n, effects = e }
      end
    end
  end

  -- 4. Wickstudio effects.json (priority 6)
  if config.enableWickstudio ~= false then
    local wick_url = config.wickstudioUrl or DEFAULT_WICKSTUDIO_URL
    local body, mode = fetch_text_with_snapshot(wick_url, SNAP_WICKSTUDIO, 20000)
    if body then
      local ok_w = pcall(function() waluna.assets.write(SNAP_WICKSTUDIO, body) end)
      local ok_r, entries = false, nil
      if ok_w then
        ok_r, entries = pcall(function() return waluna.assets.read_json_file(SNAP_WICKSTUDIO) end)
      end
      if ok_r and type(entries) == "table" then
        local count = 0
        for _, e in ipairs(entries) do
          local raw_u = trim(e.url)
          if raw_u ~= "" then
            local url = normalize_discord_preset_url(raw_u, true)
            local static_url = normalize_discord_preset_url(raw_u, false)
            local title = clean_title((type(e.label) == "string" and e.label ~= "") and e.label or (e.name or e.id or "Decoration"))
            local dhash = extract_discord_preset_hash(url)
            collector.add({
              type = "decoration",
              name = title,
              category = classify_category("decoration", title),
              source = "wickstudio",
              priority = 6,
              animated = url:lower():find("/avatar-decoration-presets/a_", 1, true) ~= nil,
              url = url,
              staticUrl = static_url ~= url and static_url or nil,
              scale = 1.2,
              dedupKey = dhash and ("decoration::" .. dhash) or nil
            })
            count = count + 1
          end
        end
        report.sources["wickstudio"] = { mode = mode, decorations = count }
      end
    end
  end

  local built_pack, dec_count, np_count, eff_count = collector.finalize("avatar-decorations", "Avatar Decorations")
  report.decorations = dec_count
  report.nameplates = np_count
  report.profileEffects = eff_count
  report.total = #built_pack.items

  if #built_pack.items > 0 then
    waluna.assets.write_json(LOCAL_MANIFEST, built_pack)
    local registered = waluna.profiles.register_decoration_manifest(LOCAL_MANIFEST)
    pcall(function()
      waluna.storage.set("last_build", {
        total = report.total,
        decorations = dec_count,
        nameplates = np_count,
        profileEffects = eff_count,
        sources = report.sources
      })
    end)
    report.registered = registered
    report.mode = "self-built"
    return true, report
  end

  return false, report
end

local function register_local_pack()
  if not waluna.assets.exists(LOCAL_MANIFEST) then
    return 0
  end
  return waluna.profiles.register_decoration_manifest(LOCAL_MANIFEST)
end

local function register_schedule()
  return waluna.schedule.every({
    id = SCHEDULE_ID,
    hook = REFRESH_HOOK,
    every = "7d",
    runOnRegister = false
  })
end

function on_app_start(ctx, payload)
  local count = register_local_pack()
  local schedule = register_schedule()

  -- First-run bootstrap: if no self-built catalog has been created yet, build immediately so
  -- Decorations, Nameplates, and Profile Effects are ready right after installing the plugin.
  local ok_st, last_build = pcall(function()
    return waluna.storage.get("last_build")
  end)
  if (not ok_st or type(last_build) ~= "table" or (last_build.profileEffects or 0) == 0) then
    local config = read_source_config()
    local ok_build, built = pcall(build_and_sync_catalog, config)
    if ok_build and built then
      count = register_local_pack()
    end
  end

  waluna.log.info({
    message = "Avatar Decorations & Profile Effects ready",
    items = count,
    schedule = schedule
  })
  return { ok = true, items = count, schedule = schedule }
end

function on_avatar_decorations_refresh(ctx, payload)
  local config = read_source_config()

  -- 1. Self-build directly from live upstream catalogs (with automatic local snapshot fallback)
  local ok_self, ok_items, report = pcall(build_and_sync_catalog, config)
  if ok_self and ok_items then
    waluna.log.info({
      message = "Profile Cosmetics catalog rebuilt and updated",
      decorations = report.decorations,
      nameplates = report.nameplates,
      profileEffects = report.profileEffects,
      total = report.total,
      sources = report.sources
    })
    return { ok = true, source = "self-built", report = report }
  end

  -- 2. Fallback: sync pre-built pack.json from waluna-extensions mirror
  local pack_url = config.packUrl or config.url or DEFAULT_FALLBACK_PACK_URL
  if type(pack_url) == "string" and pack_url:match("^https?://") then
    local ok, count_or_err = pcall(function()
      return waluna.profiles.register_decoration_url(pack_url)
    end)
    if ok then
      waluna.log.info({
        message = "Profile Cosmetics synced from fallback pack.json",
        url = pack_url,
        items = count_or_err
      })
      return { ok = true, source = "fallback-remote", url = pack_url, items = count_or_err }
    end

    waluna.log.warn({
      message = "Profile Cosmetics remote sync failed; keeping local pack.json",
      url = pack_url,
      error = tostring(count_or_err)
    })
  end

  local count = register_local_pack()
  return { ok = true, source = "local", items = count }
end
