local SCHEDULE_ID = "refresh_cr_avatars"
local REFRESH_HOOK = "on_cr_avatars_refresh"
local SOURCE_MANIFEST = "original-avatar.json"
local SOURCE_CONFIG = "source-config.json"
local OUTPUT_MANIFEST = "avatars.json"
local AVATAR_DIR = "avatars"
local CR_AVATAR_BASE = "https://static.crunchyroll.com/assets/avatar/170x170"

local ACCENTS = {
  "oklch(0.74 0.13 32)",
  "oklch(0.75 0.11 145)",
  "oklch(0.72 0.13 255)",
  "oklch(0.78 0.1 82)",
  "oklch(0.71 0.14 330)",
  "oklch(0.75 0.1 205)",
  "oklch(0.72 0.12 18)"
}

local function basename(value)
  if type(value) ~= "string" then
    return nil
  end
  local clean = value:gsub("\\", "/"):gsub("[%?#].*$", ""):match("([^/]+)$")
  if not clean or clean == "" then
    return nil
  end
  return clean:gsub("[^%w%._%-]", "_")
end

local function register_pack()
  return waluna.profiles.register_avatar_manifest(OUTPUT_MANIFEST)
end

local function register_schedule()
  return waluna.schedule.every({
    id = SCHEDULE_ID,
    hook = REFRESH_HOOK,
    every = "1mo",
    runOnRegister = false
  })
end

local function source_groups(source)
  return source and (source.items or source.groups) or {}
end

local function source_assets(group)
  return group and (group.assets or group.avatars) or {}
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

local function load_source_manifest()
  local config = read_source_config()
  local url = config.manifestUrl or config.url
  if type(url) == "string" and url:match("^https?://") then
    local response = waluna.http.request({
      url = url,
      timeoutMs = config.timeoutMs or 30000,
      headers = config.headers or {
        ["user-agent"] = "Mozilla/5.0",
        ["accept"] = "application/json"
      }
    })
    if response.ok and type(response.json) == "table" then
      waluna.assets.write_json(SOURCE_MANIFEST, response.json)
      return response.json, { source = "remote", url = url }
    end

    waluna.log.warn({
      message = "CR Avatars remote manifest failed; falling back to local manifest",
      url = url,
      status = response.status
    })
  end

  if waluna.assets.exists(SOURCE_MANIFEST) then
    return waluna.assets.read_json_file(SOURCE_MANIFEST), { source = "local", file = SOURCE_MANIFEST }
  end

  return nil, { source = "none" }
end

local function download_avatar(file_name)
  local response = waluna.http.download({
    url = CR_AVATAR_BASE .. "/" .. file_name,
    timeoutMs = 30000,
    headers = {
      ["user-agent"] = "Mozilla/5.0",
      ["referer"] = "https://www.crunchyroll.com/"
    }
  })
  if not response.ok then
    return false, "HTTP " .. tostring(response.status)
  end
  waluna.assets.write_base64(AVATAR_DIR .. "/" .. file_name, response.bodyBase64)
  return true, nil
end

local function build_manifest(source)
  local groups = {}
  local downloaded = 0
  local missing = {}
  local total = 0
  local accent_index = 1

  for _, group in ipairs(source_groups(source)) do
    local avatars = {}
    for _, asset in ipairs(source_assets(group)) do
      local file_name = basename(asset.id or asset.url)
      if file_name then
        local path = AVATAR_DIR .. "/" .. file_name
        if not waluna.assets.exists(path) then
          local ok, err = download_avatar(file_name)
          if ok then
            downloaded = downloaded + 1
          else
            table.insert(missing, {
              id = asset.id,
              title = asset.title,
              file = file_name,
              error = err
            })
          end
        end

        if waluna.assets.exists(path) then
          total = total + 1
          table.insert(avatars, {
            id = path,
            name = asset.title or asset.name or file_name,
            accent = ACCENTS[accent_index]
          })
          accent_index = accent_index + 1
          if accent_index > #ACCENTS then
            accent_index = 1
          end
        end
      end
    end

    if #avatars > 0 then
      table.insert(groups, {
        title = group.title or "Crunchyroll",
        avatars = avatars
      })
    end
  end

  waluna.assets.write_json(OUTPUT_MANIFEST, { groups = groups })
  waluna.assets.write_json("refresh-missing.json", { missing = missing })
  return {
    groups = #groups,
    avatars = total,
    downloaded = downloaded,
    missing = #missing
  }
end

function on_app_start(ctx, payload)
  local count = register_pack()
  local schedule = register_schedule()
  waluna.log.info({
    message = "CR Avatars registered",
    avatars = count,
    schedule = schedule
  })
  return { ok = true, avatars = count, schedule = schedule }
end

function on_cr_avatars_refresh(ctx, payload)
  local source, source_info = load_source_manifest()
  if not source then
    local count = register_pack()
    waluna.log.warn({
      message = "CR Avatars source manifest unavailable; keeping current manifest",
      source = source_info,
      avatars = count
    })
    return { ok = true, skipped = true, avatars = count }
  end

  local stats = build_manifest(source)
  local count = register_pack()
  waluna.log.info({
    message = "CR Avatars refreshed",
    source = source_info,
    stats = stats,
    registered = count
  })
  return { ok = true, source = source_info, stats = stats, registered = count }
end
