local SCHEDULE_ID = "refresh_cr_banners"
local REFRESH_HOOK = "on_cr_banners_refresh"
local SOURCE_MANIFEST = "original-banner.json"
local SOURCE_CONFIG = "source-config.json"
local OUTPUT_MANIFEST = "banners.json"
local BANNER_DIR = "banners"
local CR_BANNER_BASE = "https://static.crunchyroll.com/assets/wallpaper/1920x1080"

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
  return waluna.profiles.register_banner_manifest(OUTPUT_MANIFEST)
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
  return group and (group.assets or group.banners) or {}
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
      message = "CR Banners remote manifest failed; falling back to local manifest",
      url = url,
      status = response.status
    })
  end

  if waluna.assets.exists(SOURCE_MANIFEST) then
    return waluna.assets.read_json_file(SOURCE_MANIFEST), { source = "local", file = SOURCE_MANIFEST }
  end

  return nil, { source = "none" }
end

local function build_local_manifest(source)
  local groups = {}
  local total = 0

  for _, group in ipairs(source_groups(source)) do
    local banners = {}
    for _, asset in ipairs(source_assets(group)) do
      local file_name = basename(asset.id or asset.url)
      if file_name then
        local path = BANNER_DIR .. "/" .. file_name
        if waluna.assets.exists(path) then
          total = total + 1
          table.insert(banners, {
            id = path,
            name = asset.title or asset.name or file_name
          })
        end
      end
    end

    if #banners > 0 then
      table.insert(groups, {
        title = group.title or "Crunchyroll",
        banners = banners
      })
    end
  end

  waluna.assets.write_json(OUTPUT_MANIFEST, { groups = groups })
  return {
    groups = #groups,
    banners = total
  }
end

function on_app_start(ctx, payload)
  local count = 0
  if waluna.assets.exists(OUTPUT_MANIFEST) then
    count = register_pack()
  end
  local schedule = register_schedule()
  waluna.log.info({
    message = "CR Banners registered",
    banners = count,
    schedule = schedule
  })
  return { ok = true, banners = count, schedule = schedule }
end

function on_cr_banners_refresh(ctx, payload)
  local source, source_info = load_source_manifest()
  if not source then
    local count = register_pack()
    return { ok = true, skipped = true, banners = count }
  end

  local stats = build_local_manifest(source)
  local count = register_pack()
  waluna.log.info({
    message = "CR Banners manifest refreshed",
    source = source_info,
    stats = stats,
    registered = count,
    baseUrl = CR_BANNER_BASE
  })
  return { ok = true, source = source_info, stats = stats, registered = count }
end
