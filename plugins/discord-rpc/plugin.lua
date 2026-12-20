-- Discord RPC Plugin para Waluna
-- Mostra no Discord o que o usuario esta assistindo ou navegando.

local DEFAULT_CONFIG = {
  fallbackLargeImageKey = "waluna",
  showWalunaButton = true,
  showAniListButton = true,
  showProgress = true,
  showEpisodeTitle = true,
  watchActivityName = "Waluna",
  walunaButtonUrl = "https://kyl8.dev",
  privacyMode = false
}

local function get_config()
  local ok, saved = pcall(function() return waluna.storage.get("config") end)
  if not ok or saved == nil or type(saved) ~= "table" then
    waluna.storage.set("config", DEFAULT_CONFIG)
    return DEFAULT_CONFIG
  end
  local changed = false
  for key, value in pairs(DEFAULT_CONFIG) do
    if saved[key] == nil then
      saved[key] = value
      changed = true
    end
  end
  if saved.watchActivityName == "anime" or saved.watchActivityName == "anime no Waluna" then
    saved.watchActivityName = DEFAULT_CONFIG.watchActivityName
    changed = true
  end
  if changed then
    waluna.storage.set("config", saved)
  end
  return saved
end

local function format_time(seconds)
  seconds = math.max(0, math.floor(tonumber(seconds) or 0))
  local m = math.floor(seconds / 60)
  local s = seconds % 60
  return string.format("%02d:%02d", m, s)
end

local function now_sec()
  return math.floor(tonumber(waluna.time.now()) or 0)
end

local function starts_with(value, prefix)
  return type(value) == "string" and value:sub(1, #prefix) == prefix
end

local function safe_get_field(value, key)
  if value == nil then return nil end
  local ok, result = pcall(function() return value[key] end)
  if ok then return result end
  return nil
end

local function is_object(value)
  local value_type = type(value)
  return value_type == "table" or value_type == "userdata"
end

local function clean_text(value, fallback)
  if value == nil then return fallback end
  local text = tostring(value):gsub("%s+", " "):gsub("^%s+", ""):gsub("%s+$", "")
  if text == "" then return fallback end
  return text
end

local function anilist_url(anilist_id)
  if anilist_id == nil then return nil end
  return "https://anilist.co/anime/" .. tostring(anilist_id)
end

local function get_title(anime)
  if anime == nil then return nil end
  return safe_get_field(anime, "title")
    or safe_get_field(anime, "romajiTitle")
    or safe_get_field(anime, "romaji_title")
    or safe_get_field(anime, "englishTitle")
    or safe_get_field(anime, "english_title")
    or safe_get_field(anime, "name")
end

local function get_episode_title(episode)
  if episode == nil then return nil end
  return safe_get_field(episode, "title")
    or safe_get_field(episode, "episodeTitle")
    or safe_get_field(episode, "episode_title")
end

local function get_episode_number(episode)
  if episode == nil then return nil end
  return safe_get_field(episode, "number")
    or safe_get_field(episode, "episodeNumber")
    or safe_get_field(episode, "episode_number")
end

local function is_redundant_episode_title(title, episode_number)
  local text = clean_text(title, nil)
  local number = tonumber(episode_number)
  if not text or not number then return false end

  local normalized = text:lower():gsub("^%s+", ""):gsub("%s+$", "")
  local n = tostring(math.floor(number))
  return normalized == n
    or normalized == "ep " .. n
    or normalized == "ep. " .. n
    or normalized == "episode " .. n
    or normalized == "episodio " .. n
    or normalized == "episódio " .. n
end

local function is_public_http_url(url)
  if type(url) ~= "string" then return false end
  if url:sub(1, 7) ~= "http://" and url:sub(1, 8) ~= "https://" then
    return false
  end
  local host = url:match("^https?://([^/:?#]+)")
  if not host then return false end
  local lower = host:lower()
  if lower == "localhost"
    or lower == "127.0.0.1"
    or lower == "0.0.0.0"
    or lower == "[::1]"
    or lower:sub(1, 8) == "192.168."
    or lower:sub(1, 3) == "10."
  then
    return false
  end
  local b = lower:match("^172%.(%d+)%.")
  if b then
    local second = tonumber(b)
    if second and second >= 16 and second <= 31 then
      return false
    end
  end
  return true
end

local function get_cover_url(anime)
  if anime == nil then return nil end
  local candidates = {
    safe_get_field(anime, "coverImage"),
    safe_get_field(anime, "cover_image"),
    safe_get_field(anime, "cover"),
    safe_get_field(anime, "poster"),
    safe_get_field(anime, "image"),
    safe_get_field(anime, "thumbnail"),
    safe_get_field(anime, "bannerImage"),
    safe_get_field(anime, "banner_image"),
  }
  for _, candidate in ipairs(candidates) do
    if is_public_http_url(candidate) then
      return candidate
    end
  end
  return nil
end

local function get_episode_image_url(episode)
  if episode == nil then return nil end
  local candidates = {
    safe_get_field(episode, "image"),
    safe_get_field(episode, "thumbnail"),
    safe_get_field(episode, "poster"),
  }
  local artwork = safe_get_field(episode, "artwork")
  if is_object(artwork) then
    candidates[#candidates + 1] = safe_get_field(artwork, "thumbnail")
    candidates[#candidates + 1] = safe_get_field(artwork, "image")
  end
  for _, candidate in ipairs(candidates) do
    if is_public_http_url(candidate) then
      return candidate
    end
  end
  return nil
end

local function get_anilist_id(anime)
  if anime == nil then return nil end
  local id = safe_get_field(anime, "anilistId")
    or safe_get_field(anime, "anilist_id")
    or safe_get_field(anime, "id")
    or safe_get_field(anime, "mediaId")
    or safe_get_field(anime, "media_id")
  if id == nil then return nil end
  local num = tonumber(id)
  if num == nil or num <= 0 then return nil end
  return math.floor(num)
end

local function get_trailer_url(anime)
  if anime == nil then return nil end
  local url = safe_get_field(anime, "trailerUrl")
    or safe_get_field(anime, "trailer_url")
    or safe_get_field(anime, "trailer")

  if is_object(url) then
    local direct_url = safe_get_field(url, "url")
    local site = safe_get_field(url, "site")
    local trailer_id = safe_get_field(url, "id")
    if direct_url then
      url = direct_url
    elseif site == "youtube" and trailer_id then
      url = "https://www.youtube.com/watch?v=" .. tostring(trailer_id)
    else
      url = nil
    end
  end

  if type(url) ~= "string" or url == "" then return nil end
  if url:sub(1, 7) == "http://" or url:sub(1, 8) == "https://" then
    return url
  end
  return nil
end

local function safe_call(callback)
  local ok, value = pcall(callback)
  if ok then return value end
  return nil
end

local function get_current_anime()
  return safe_call(function() return waluna.anime.get_current() end)
end

local function get_current_episode()
  return safe_call(function() return waluna.episode.get_current() end)
end

local function get_current_stream()
  return safe_call(function() return waluna.stream.get_current() end)
end

local function get_page()
  local ok, page = pcall(function() return waluna.page.get_current() end)
  if ok and is_object(page) then
    return page
  end
  return nil
end

local function get_page_route(page)
  if not is_object(page) then return nil end
  return safe_get_field(page, "route")
    or safe_get_field(page, "path")
    or safe_get_field(page, "pathname")
    or safe_get_field(page, "url")
end

local function is_watch_route(route)
  return starts_with(route, "/watch/")
end

local function get_playback_info()
  local state = safe_call(function() return waluna.player.get_state() end)
  if state == nil then
    return { status = "idle", currentTime = 0, duration = 0 }
  end

  local p = safe_get_field(state, "player") or safe_get_field(state, "playback") or state
  if p == nil or not is_object(p) then
    return { status = "idle", currentTime = 0, duration = 0 }
  end

  local current = tonumber(
    safe_get_field(p, "currentTime")
      or safe_get_field(p, "current_time")
      or safe_get_field(p, "position")
  ) or 0
  local duration = tonumber(safe_get_field(p, "duration")) or 0
  local paused = safe_get_field(p, "paused")
  local buffering = safe_get_field(p, "isBuffering") or safe_get_field(p, "is_buffering")

  local status = "playing"
  if buffering == true then
    status = "buffering"
  elseif paused == true then
    status = "paused"
  end

  return {
    status = status,
    currentTime = current,
    duration = duration
  }
end

local function get_stream_label(stream)
  if not is_object(stream) then return nil end
  local quality = clean_text(safe_get_field(stream, "quality"), nil)
  local kind = clean_text(safe_get_field(stream, "type"), nil)
  local source = clean_text(
    safe_get_field(stream, "source")
      or safe_get_field(stream, "sourceId")
      or safe_get_field(stream, "provider"),
    nil
  )

  local parts = {}
  if source then parts[#parts + 1] = source end
  if quality then parts[#parts + 1] = quality end
  if kind then parts[#parts + 1] = kind end
  if #parts == 0 then return nil end
  return table.concat(parts, " • ")
end

local function build_buttons(config, options)
  options = options or {}
  local buttons = {}
  local anilist_id = options.anilistId
  local trailer_url = options.trailerUrl
  local include_waluna = options.includeWaluna ~= false

  if anilist_id and config.showAniListButton ~= false and not config.privacyMode then
    buttons[#buttons + 1] = {
      label = "Ver no AniList",
      url = anilist_url(anilist_id)
    }
  end
  if trailer_url and not config.privacyMode and #buttons < 2 then
    buttons[#buttons + 1] = {
      label = "Assistir trailer",
      url = tostring(trailer_url)
    }
  end
  if include_waluna and config.showWalunaButton and config.walunaButtonUrl and #buttons < 2 then
    buttons[#buttons + 1] = {
      label = "Baixar",
      url = tostring(config.walunaButtonUrl)
    }
  end
  return buttons
end

local function attach_buttons(activity, buttons)
  if #buttons > 0 then
    activity.buttons = buttons
  end
  return activity
end

local function signature_value(value)
  if value == nil then return "" end
  return tostring(value)
end

local function hash_signature(value)
  local hash = 5381
  for index = 1, #value do
    hash = ((hash * 33) + value:byte(index)) % 4294967296
  end
  return string.format("v6:%08x", hash)
end

local function activity_signature(activity)
  local parts = {
    signature_value(activity.name),
    signature_value(activity.activityType),
    signature_value(activity.statusDisplayType),
    signature_value(activity.details),
    signature_value(activity.detailsUrl),
    signature_value(activity.state),
    signature_value(activity.stateUrl),
    signature_value(activity.largeImageKey),
    signature_value(activity.largeImageText),
    signature_value(activity.largeImageUrl),
    signature_value(activity.smallImageKey),
    signature_value(activity.smallImageText),
    signature_value(activity.smallImageUrl),
    signature_value(activity.startTimestamp),
    signature_value(activity.endTimestamp),
    signature_value(activity.partyId),
    signature_value(activity.partyCurrentSize),
    signature_value(activity.partyMaxSize),
  }

  if type(activity.buttons) == "table" then
    for _, button in ipairs(activity.buttons) do
      parts[#parts + 1] = signature_value(button.label)
      parts[#parts + 1] = signature_value(button.url)
    end
  end

  return hash_signature(table.concat(parts, "\31"))
end

local function get_last_presence()
  local ok, saved = pcall(function() return waluna.storage.get("last_presence") end)
  if ok and type(saved) == "table" then
    return saved
  end
  return nil
end

local function get_last_presence_signature()
  local saved = get_last_presence()
  if saved then
    return saved.signature
  end
  return nil
end

local function set_last_presence(signature, reason, meta)
  pcall(function()
    local record = {
      signature = signature,
      reason = reason,
      updatedAt = waluna.time.now()
    }
    if type(meta) == "table" then
      record.mode = meta.mode
      record.status = meta.status
      record.startTs = meta.startTs
      record.endTs = meta.endTs
    end
    waluna.storage.set("last_presence", record)
  end)
end

local DISCORD_STATUS_CACHE_SECONDS = 30

local function get_cached_discord_running()
  local ok, saved = pcall(function() return waluna.storage.get("discord_status") end)
  if not ok or not is_object(saved) then return nil end

  local checked_at = tonumber(safe_get_field(saved, "checkedAt")) or 0
  local is_running = safe_get_field(saved, "running")
  if type(is_running) ~= "boolean" then return nil end

  local now = waluna.time.now()
  if now - checked_at <= DISCORD_STATUS_CACHE_SECONDS then
    return is_running
  end

  return nil
end

local function set_cached_discord_running(is_running)
  pcall(function()
    waluna.storage.set("discord_status", {
      running = is_running,
      checkedAt = waluna.time.now()
    })
  end)
end

local function is_discord_running()
  local cached = get_cached_discord_running()
  if cached ~= nil then return cached end
  -- Evita spawn repetido de tasklist/cmd.exe no Windows; o cliente IPC do backend
  -- ja falha imediatamente caso o Discord esteja fechado e entra em backoff.
  return true
end

local function invalidate_presence(reason)
  if get_last_presence_signature() ~= "" then
    set_last_presence("", reason, nil)
  end
end

local function get_search_param(page, key)
  if not is_object(page) then return nil end
  local search = safe_get_field(page, "search")
  if type(search) ~= "string" or search == "" then return nil end
  local s = search:gsub("^%?", "")
  for pair in s:gmatch("[^&]+") do
    local k, v = pair:match("^(.-)=(.*)$")
    if k == key and v and v ~= "" then
      return v:gsub("%%(%x%x)", function(h) return string.char(tonumber(h, 16)) end)
    end
  end
  return nil
end

local function get_page_text(page, anime)
  if type(page) == "table" and page.idle == true then
    return "Ausente", "Volto já."
  end

  local route = get_page_route(page) or ""
  if route == "/" then
    return "Na tela inicial"
  elseif route == "/library" then
    local tab = get_search_param(page, "tab")
    if tab == "history" then
      return "Na biblioteca"
    elseif tab == "favorites" then
      return "Na biblioteca", "Vendo meus favoritos."
    elseif tab == "planned" then
      return "Na biblioteca", "Planejando algo para assistir."
    end
    return "Na biblioteca"
  elseif route == "/plugins" then
    return "Gerenciando plugins."
  elseif route == "/catalog" then
    local genre = get_search_param(page, "q")
    if genre and genre ~= "" and genre ~= "all" then
      return "No catálogo", "Explorando o gênero " .. genre
    end
    return "No catálogo"
  elseif route == "/calendar" then
    local tab = get_search_param(page, "tab")
    if tab == "episodes" then
      return "No calendário"
    end
    return "No calendário"
  elseif route == "/settings" then
    return "Nas configurações"
  elseif route == "/sources" then
    return "Gerenciando providers"
  elseif route == "/torrents" then
    return "Em downloads"
  elseif route == "/profiles" then
    return "Personalizando perfil"
  elseif starts_with(route, "/info/") then
    local title = get_title(anime)
    if title and title ~= "" then
      return tostring(title), "Vale a pena?"
    end
    return "Detalhes", "Vale a pena?"
  elseif is_watch_route(route) then
    return "Assistindo", "Esperando o player carregar..."
  end

  return "Anime, sem estresse."
end

local function build_page_activity(page)
  local config = get_config()
  local anime = get_current_anime()
  local route = get_page_route(page) or ""
  local title = get_title(anime)
  local cover_url = get_cover_url(anime)
  local anilist_id = get_anilist_id(anime)
  local trailer_url = get_trailer_url(anime)
  local details, state_text = get_page_text(page, anime)

  if config.privacyMode and not (type(page) == "table" and page.idle == true) then
    details = "Waluna"
    state_text = "Modo privado."
  end

  local large_image = config.fallbackLargeImageKey or "waluna"
  if starts_with(route, "/info/") and cover_url and not config.privacyMode then
    large_image = cover_url
  end

  local small_image = nil
  if type(page) == "table" and page.idle == true then
    small_image = "paused"
  elseif large_image ~= "waluna" then
    small_image = "waluna"
  end

  local is_info_route = starts_with(route, "/info/")
  local media_url = nil
  if is_info_route and anilist_id and not config.privacyMode then
    media_url = anilist_url(anilist_id)
  end

  local activity = {
    name = "Waluna",
    activityType = "playing",
    statusDisplayType = "details",
    details = details,
    detailsUrl = media_url,
    state = state_text,
    stateUrl = media_url,
    largeImageKey = large_image,
    largeImageUrl = media_url,
    smallImageKey = small_image,
  }

  return attach_buttons(activity, build_buttons(config, {
    anilistId = is_info_route and anilist_id or nil,
    trailerUrl = is_info_route and trailer_url or nil,
    includeWaluna = config.privacyMode or not is_info_route,
  }))
end

local function compute_watch_timestamps(playback, status, config)
  if config.showProgress ~= false and status == "playing" and playback.duration > 0 then
    local duration = math.floor(playback.duration)
    local current_time = math.max(0, math.min(math.floor(playback.currentTime), duration))
    local remaining = math.max(0, duration - current_time)
    if remaining > 0 then
      local now = now_sec()
      local start_ts = now - current_time
      local end_ts = start_ts + duration
      return start_ts, end_ts
    end
  end
  return nil, nil
end

local function build_watch_activity(status_override)
  local config = get_config()
  local anime = get_current_anime()
  local episode = get_current_episode()
  local playback = get_playback_info()

  local status = status_override or playback.status
  local title = clean_text(get_title(anime), nil)
  local ep_num = get_episode_number(episode)
  local ep_title = clean_text(get_episode_title(episode), nil)
  if is_redundant_episode_title(ep_title, ep_num) then
    ep_title = nil
  end
  local cover_url = get_cover_url(anime)
  local episode_image = get_episode_image_url(episode)
  local anilist_id = get_anilist_id(anime)
  local trailer_url = get_trailer_url(anime)
  local media_url = nil
  if anilist_id and not config.privacyMode then
    media_url = anilist_url(anilist_id)
  end
  local details, state_text
  if config.privacyMode then
    details = "Assistindo no Waluna"
    state_text = "Modo privado."
  else
    details = title or "Assistindo anime"

    local parts = {}
    if ep_num then
      parts[#parts + 1] = "Ep. " .. tostring(ep_num)
    end
    if config.showEpisodeTitle ~= false and ep_title and ep_title ~= "" then
      if #parts > 0 then
        parts[#parts] = parts[#parts] .. " - " .. tostring(ep_title)
      else
        parts[#parts + 1] = tostring(ep_title)
      end
    end
    if #parts > 0 then
      state_text = table.concat(parts, " - ")
    else
      state_text = "Imerso."
    end
  end

  local large_image = config.fallbackLargeImageKey or "waluna"
  local large_text = nil
  if cover_url and not config.privacyMode then
    large_image = cover_url
    large_text = title
  elseif episode_image and not config.privacyMode then
    large_image = episode_image
    large_text = title
  end

  local small_image
  local small_text = nil
  if episode_image and not config.privacyMode then
    small_image = episode_image
    if ep_num and ep_title and ep_title ~= "" then
      small_text = "Ep. " .. tostring(ep_num) .. " - " .. tostring(ep_title)
    elseif ep_num then
      small_text = "Episódio " .. tostring(ep_num)
    else
      small_text = ep_title
    end
  elseif status == "paused" then
    small_image = "paused"
    small_text = "Pausado"
  elseif status == "buffering" then
    small_image = "buffering"
    small_text = "Carregando"
  elseif status == "ended" then
    small_image = "anime"
  else
    small_image = "playing"
  end
  local start_ts, end_ts = compute_watch_timestamps(playback, status, config)

  local activity = {
    name = config.watchActivityName or DEFAULT_CONFIG.watchActivityName,
    activityType = "watching",
    statusDisplayType = "details",
    details = details,
    detailsUrl = media_url,
    state = state_text,
    stateUrl = media_url,
    largeImageKey = large_image,
    largeImageText = large_text,
    largeImageUrl = media_url,
    smallImageKey = small_image,
    smallImageText = small_text,
    smallImageUrl = episode_image and not config.privacyMode and media_url or nil,
    startTimestamp = start_ts,
    endTimestamp = end_ts,
  }

  return attach_buttons(activity, build_buttons(config, {
    anilistId = anilist_id,
    trailerUrl = trailer_url,
  })), status
end

local function apply_presence(activity, reason, meta)
  if not is_discord_running() then
    invalidate_presence("discord_closed")
    return
  end

  local signature = activity_signature(activity)
  if get_last_presence_signature() == signature then
    return
  end

  local ok, err = pcall(function()
    waluna.discord.set_activity(activity)
  end)

  if not ok then
    set_cached_discord_running(false)
    waluna.log.warn({
      message = "Failed to update Discord RPC",
      reason = reason,
      error = tostring(err)
    })
  else
    set_cached_discord_running(true)
    set_last_presence(signature, reason, meta)
  end
end

local function update_watch_presence(status_override)
  local activity, status = build_watch_activity(status_override)
  apply_presence(activity, status_override or "watch", {
    mode = "watch",
    status = status,
    startTs = activity.startTimestamp,
    endTs = activity.endTimestamp,
  })
end

local function update_page_presence(page)
  apply_presence(build_page_activity(page or get_page()), "page", {
    mode = "page",
  })
end

local function sync_from_page(page)
  local target_page = page or get_page()
  if target_page == nil then
    return
  end
  local route = get_page_route(target_page) or ""
  if is_watch_route(route) and get_current_anime() ~= nil then
    update_watch_presence(nil)
    return
  end
  update_page_presence(target_page)
end

local function clear_presence(reason)
  if not is_discord_running() then
    invalidate_presence(reason)
    return
  end

  local ok, err = pcall(function()
    waluna.discord.clear_activity()
  end)
  if not ok then
    set_cached_discord_running(false)
    waluna.log.warn({
      message = "Failed to clear Discord RPC",
      reason = reason,
      error = tostring(err)
    })
  else
    set_cached_discord_running(true)
    set_last_presence("", reason, nil)
  end
end

function on_app_start(ctx, payload)
  waluna.log.info({ message = "Discord RPC plugin loaded", version = waluna.plugin.version })
  get_config()
  invalidate_presence("app_start")
  sync_from_page(nil)
  return { ok = true }
end

function on_plugin_disabled(ctx, payload)
  clear_presence("plugin_disabled")
  return { ok = true }
end

function on_stream_started(ctx, payload)
  update_watch_presence("playing")
  return { ok = true }
end

function on_player_pause(ctx, payload)
  update_watch_presence("paused")
  return { ok = true }
end

function on_player_resume(ctx, payload)
  update_watch_presence("playing")
  return { ok = true }
end

function on_player_seek(ctx, payload)
  update_watch_presence(nil)
  return { ok = true }
end

function on_player_ended(ctx, payload)
  update_watch_presence("ended")
  return { ok = true }
end

function on_player_timeupdate(ctx, payload)
  local playback = get_playback_info()
  local config = get_config()
  local last = get_last_presence()

  if playback.status == "playing" then
    local start_ts, end_ts = compute_watch_timestamps(playback, "playing", config)
    local should_update = last == nil
      or last.mode ~= "watch"
      or last.status ~= "playing"
      or (
        config.showProgress ~= false
        and playback.duration > 0
        and start_ts ~= nil
        and end_ts ~= nil
        and (
          last.startTs == nil
          or last.endTs == nil
          or math.abs(start_ts - last.startTs) >= 3
          or math.abs(end_ts - last.endTs) >= 3
        )
      )
    if should_update then
      update_watch_presence("playing")
    end
  elseif playback.status == "paused" then
    if last == nil or last.mode ~= "watch" or last.status ~= "paused" then
      update_watch_presence("paused")
    end
  end

  return { ok = true }
end

function on_episode_change(ctx, payload)
  update_watch_presence("playing")
  return { ok = true }
end

function on_page_changed(ctx, payload)
  local page = nil
  if type(payload) == "table" and type(payload.page) == "table" then
    page = payload.page
  end
  sync_from_page(page)
  return { ok = true }
end
