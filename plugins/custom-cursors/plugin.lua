local STYLE_ID = "cursor-theme"
local STANDARD_INF_SLOTS = {
  "pointer",
  "help",
  "work",
  "busy",
  "cross",
  "text",
  "hand",
  "unavailable",
  "vert",
  "horz",
  "dgn1",
  "dgn2",
  "move",
  "alternate",
  "link",
}

local PREVIEW_ROLES = {
  { role = "pointer", label = "Normal" },
  { role = "link", label = "Link" },
  { role = "work", label = "Em segundo plano" },
  { role = "busy", label = "Ocupado" },
  { role = "text", label = "Texto" },
  { role = "unavailable", label = "Indisponivel" },
}

local PACK_ORDER = {
  classic = 1,
  cyber = 2,
  refined = 3,
  ["mini lains"] = 4,
}

local function trim(s)
  if type(s) ~= "string" then
    return ""
  end
  return (s:gsub("^%s+", ""):gsub("%s+$", ""))
end

local function slugify(s)
  local lower = trim(s):lower():gsub("[^%w]+", "-"):gsub("^%-+", ""):gsub("%-+$", "")
  if lower == "" then
    return "pack"
  end
  return lower
end

local function encode_url_path(path)
  local parts = {}
  for segment in path:gmatch("[^/]+") do
    local encoded = segment:gsub("([^%w%-%_%.%~])", function(ch)
      return string.format("%%%02X", string.byte(ch))
    end)
    parts[#parts + 1] = encoded
  end
  return table.concat(parts, "/")
end

local function strip_quotes_and_comment(raw)
  local val = trim(raw)
  if val == "" then
    return ""
  end
  local first = val:sub(1, 1)
  if first == '"' or first == "'" then
    local close_idx = val:find(first, 2, true)
    if close_idx then
      return trim(val:sub(2, close_idx - 1))
    end
  end
  local comment_idx = val:find(";", 1, true)
  if comment_idx then
    val = trim(val:sub(1, comment_idx - 1))
  end
  return val
end

local function split_csv(line)
  local out = {}
  local cur = {}
  local in_quote = false
  for i = 1, #line do
    local ch = line:sub(i, i)
    if ch == '"' then
      in_quote = not in_quote
      cur[#cur + 1] = ch
    elseif ch == "," and not in_quote then
      out[#out + 1] = trim(table.concat(cur))
      cur = {}
    else
      cur[#cur + 1] = ch
    end
  end
  out[#out + 1] = trim(table.concat(cur))
  return out
end

local function interpolate_vars(expr, strings)
  if type(expr) ~= "string" then
    return ""
  end
  return (expr:gsub("%%([^%%]+)%%", function(key)
    local direct = strings[key] or strings[key:lower()]
    if direct and direct ~= "" then
      return direct
    end
    return "%" .. key .. "%"
  end))
end

local function basename_from_path(value)
  local clean = trim(value):gsub("\\", "/")
  local last = clean:match("([^/]+)$")
  return last or clean
end

local function strip_ext(filename)
  return (filename:gsub("%.[^%.]+$", ""))
end

local function ext_lower(filename)
  local ext = filename:match("%.([^%.]+)$")
  if not ext then
    return ""
  end
  return ext:lower()
end

-- Parses Windows Install.inf cleanly:
-- * Display name comes from the first ';' comment line (e.g. "; Classic Navi"), falling back to SCHEME_NAME.
-- * Cursor role assignments come from [Scheme.Reg] CSV token order and/or [Strings] keys.
local function parse_install_inf(content, pack_dir)
  local header_name = nil
  local section = ""
  local strings = {}
  local strings_ci = {}
  local scheme_reg_value = nil

  for raw_line in content:gmatch("[^\r\n]+") do
    local line = trim(raw_line)
    if line ~= "" then
      local comment = line:match("^;%s*(.+)$")
      if comment then
        if not header_name and trim(comment) ~= "" then
          header_name = trim(comment)
        end
      else
        local sec = line:match("^%[([^%]]+)%]$")
        if sec then
          section = trim(sec):lower()
        elseif section == "strings" then
          local k, v = line:match("^([^=]+)=(.+)$")
          if k and v then
            local key = trim(k)
            local val = strip_quotes_and_comment(v)
            strings[key] = val
            strings_ci[key:lower()] = val
          end
        elseif section == "scheme.reg" and not scheme_reg_value then
          -- Format: HKCU,"Control Panel\Cursors\Schemes","%SCHEME_NAME%",,"<15 comma entries>"
          local fields = split_csv(line)
          if #fields >= 5 then
            local joined = {}
            for i = 5, #fields do
              joined[#joined + 1] = strip_quotes_and_comment(fields[i])
            end
            scheme_reg_value = table.concat(joined, ",")
          end
        end
      end
    end
  end

  local cursors = {}
  if scheme_reg_value and scheme_reg_value ~= "" then
    local entries = split_csv(scheme_reg_value)
    for idx, slot in ipairs(STANDARD_INF_SLOTS) do
      local entry = entries[idx]
      if entry and entry ~= "" then
        local resolved = interpolate_vars(strip_quotes_and_comment(entry), strings_ci)
        local file = basename_from_path(resolved)
        if file ~= "" and not file:match("^%%") then
          cursors[slot] = file
        end
      end
    end
  end

  for _, slot in ipairs(STANDARD_INF_SLOTS) do
    if not cursors[slot] and strings_ci[slot] and strings_ci[slot] ~= "" then
      cursors[slot] = basename_from_path(strings_ci[slot])
    end
  end

  local name = header_name
  if not name or name == "" then
    name = strings_ci["scheme_name"]
  end
  if not name or name == "" then
    name = pack_dir
  end

  return {
    id = pack_dir,
    slug = slugify(pack_dir),
    dir = pack_dir,
    name = name,
    schemeName = strings_ci["scheme_name"],
    description = strings_ci["scheme_name"] or ("Pacote Install.inf (" .. pack_dir .. ")"),
    sourceKind = "Install.inf",
    cursors = cursors,
  }
end

local function parse_inf_json(pack_dir)
  local ok, data = pcall(waluna.assets.read_json, "cursors/" .. pack_dir .. "/inf.json")
  if not ok or type(data) ~= "table" then
    return nil
  end
  local name = nil
  if type(data.header) == "string" and trim(data.header) ~= "" then
    name = trim((data.header:gsub("^%s*;%s*", "")))
  elseif type(data.name) == "string" and trim(data.name) ~= "" then
    name = trim(data.name)
  else
    name = pack_dir
  end

  local cursors = {}
  if type(data.cursors) == "table" then
    for role, filename in pairs(data.cursors) do
      if type(role) == "string" and type(filename) == "string" and trim(filename) ~= "" then
        cursors[role] = basename_from_path(filename)
      end
    end
  end

  return {
    id = pack_dir,
    slug = slugify(pack_dir),
    dir = pack_dir,
    name = name,
    description = type(data.description) == "string" and data.description or ("Pacote inf.json (" .. pack_dir .. ")"),
    previewAsset = type(data.preview) == "string" and trim(data.preview) ~= "" and basename_from_path(data.preview) or nil,
    sourceKind = "inf.json",
    cursors = cursors,
  }
end

-- Extracts the first embedded .cur frame inside a Windows RIFF ACON (.ani) binary
-- because Chromium / WebView2 does not render raw .ani files in CSS cursor: url(...).
local function extract_first_cur_from_ani(bytes)
  if type(bytes) ~= "string" or #bytes < 20 then
    return nil
  end
  if bytes:sub(1, 4) ~= "RIFF" or bytes:sub(9, 12) ~= "ACON" then
    return nil
  end
  local pos = 13
  local len = #bytes
  while pos + 7 <= len do
    local chunk_id, chunk_size = string.unpack("<c4I4", bytes, pos)
    local data_start = pos + 8
    local data_end = data_start + chunk_size - 1
    if data_end > len then
      data_end = len
    end
    if chunk_id == "LIST" and data_start + 3 <= data_end then
      local list_type = bytes:sub(data_start, data_start + 3)
      if list_type == "fram" then
        local subpos = data_start + 4
        while subpos + 7 <= data_end do
          local sid, ssize = string.unpack("<c4I4", bytes, subpos)
          local sdata_start = subpos + 8
          local sdata_end = sdata_start + ssize - 1
          if sid == "icon" and ssize >= 22 and sdata_end <= len then
            return bytes:sub(sdata_start, sdata_end)
          end
          subpos = sdata_start + ssize + (ssize % 2)
        end
      end
    end
    pos = data_start + chunk_size + (chunk_size % 2)
  end
  return nil
end

local function asset_url(asset_rel_path)
  return waluna.assets.url(encode_url_path(asset_rel_path))
end

local function resolve_role_cursor_url(pack, role, filename)
  if not filename or filename == "" then
    return nil
  end
  local ext = ext_lower(filename)
  local src_asset_rel = "cursors/" .. pack.dir .. "/" .. filename
  if ext == "cur" or ext == "png" or ext == "svg" or ext == "ico" then
    if waluna.assets.exists("assets/" .. src_asset_rel) then
      return asset_url(src_asset_rel)
    end
    return nil
  end

  if ext == "ani" then
    local cache_asset_rel = "cache/" .. pack.slug .. "/" .. role .. ".cur"
    local cache_plugin_rel = "assets/" .. cache_asset_rel
    if not waluna.assets.exists(cache_plugin_rel) then
      local ok_read, ani_bytes = pcall(waluna.assets.read_bytes, "assets/" .. src_asset_rel)
      if ok_read and type(ani_bytes) == "string" then
        local cur_bytes = extract_first_cur_from_ani(ani_bytes)
        if cur_bytes then
          waluna.assets.write_bytes(cache_plugin_rel, cur_bytes)
        end
      end
    end
    if waluna.assets.exists(cache_plugin_rel) then
      return asset_url(cache_asset_rel)
    end
  end

  return nil
end

local function index_png_sprites(pack_dir)
  local map = {}
  local ok, entries = pcall(waluna.assets.list, "cursors/" .. pack_dir .. "/png")
  if not ok or type(entries) ~= "table" then
    return map
  end
  for _, entry in ipairs(entries) do
    if type(entry) == "table" and not entry.isDirectory and type(entry.name) == "string" then
      map[strip_ext(entry.name):lower()] = entry.name
    end
  end
  return map
end

local function build_pack_urls_and_previews(pack)
  local resolved = {}
  local native_files = {}
  for role, filename in pairs(pack.cursors) do
    local rel_plugin_path = "assets/cursors/" .. pack.dir .. "/" .. filename
    if waluna.assets.exists(rel_plugin_path) then
      native_files[role] = rel_plugin_path
    end
    local url = resolve_role_cursor_url(pack, role, filename)
    if url then
      resolved[role] = url
    end
  end
  pack.resolvedUrls = resolved
  pack.nativeFiles = native_files

  local png_map = index_png_sprites(pack.dir)
  local images = {}
  if pack.previewAsset then
    local preview_rel = "cursors/" .. pack.dir .. "/" .. pack.previewAsset
    if waluna.assets.exists("assets/" .. preview_rel) then
      images[#images + 1] = {
        src = asset_url(preview_rel),
        label = pack.name .. " preview",
        cursor = resolved.pointer,
      }
    end
  end

  for _, item in ipairs(PREVIEW_ROLES) do
    local filename = pack.cursors[item.role]
    local cursor_url = resolved[item.role]
    if filename and cursor_url then
      local stem = strip_ext(filename):lower()
      local png_file = png_map[stem]
      local preview_src = nil
      if png_file then
        preview_src = asset_url("cursors/" .. pack.dir .. "/png/" .. png_file)
      else
        -- Chromium renders extracted .cur directly in <img> elements.
        preview_src = cursor_url
      end
      images[#images + 1] = {
        src = preview_src,
        label = item.label,
        cursor = cursor_url,
      }
    end
  end
  pack.previewImages = images
end

local function discover_packs()
  local ok, entries = pcall(waluna.assets.list, "cursors")
  if not ok or type(entries) ~= "table" then
    return {}
  end

  local packs = {}
  for _, entry in ipairs(entries) do
    if type(entry) == "table" and entry.isDirectory and type(entry.name) == "string" then
      local pack_dir = entry.name
      local inf_path = "assets/cursors/" .. pack_dir .. "/Install.inf"
      local pack = nil
      if waluna.assets.exists(inf_path) then
        local ok_read, content = pcall(waluna.assets.read_file, inf_path)
        if ok_read and type(content) == "string" then
          pack = parse_install_inf(content, pack_dir)
        end
      elseif waluna.assets.exists("assets/cursors/" .. pack_dir .. "/inf.json") then
        pack = parse_inf_json(pack_dir)
      end

      if pack then
        build_pack_urls_and_previews(pack)
        if pack.resolvedUrls.pointer then
          packs[#packs + 1] = pack
        end
      end
    end
  end

  table.sort(packs, function(a, b)
    local oa = PACK_ORDER[a.dir:lower()] or 99
    local ob = PACK_ORDER[b.dir:lower()] or 99
    if oa ~= ob then
      return oa < ob
    end
    return a.name:lower() < b.name:lower()
  end)

  return packs
end

local function register_cursor_settings(packs)
  local options = {}
  for _, pack in ipairs(packs) do
    options[#options + 1] = {
      value = pack.id,
      label = pack.name,
      preview = {
        images = pack.previewImages,
      },
    }
  end

  local default_pack = (#packs > 0 and packs[1].id) or "classic"
  waluna.ui.register_settings({
    title = "Custom Cursors",
    livePreview = true,
    fields = {
      {
        id = "enabled",
        type = "boolean",
        label = "Ativar cursores",
        default = true,
      },
      {
        id = "pack",
        type = "select",
        layout = "grid",
        label = "Tema",
        default = default_pack,
        options = options,
      },
      {
        id = "size",
        type = "range",
        label = "Tamanho",
        default = 32,
        min = 16,
        max = 64,
        step = 4,
      },
      {
        id = "applyTextCursor",
        type = "boolean",
        label = "Cursor em campos de texto",
        default = true,
      },
    },
  })
end

local function cursor_rule(url, fallback)
  if not url then
    return fallback
  end
  return string.format('url("%s") 0 0, %s', url, fallback)
end

local function normalize_cursor_size(raw)
  local num = tonumber(raw)
  if not num then
    return 32
  end
  num = math.floor(num + 0.5)
  if num < 16 then
    return 16
  elseif num > 64 then
    return 64
  end
  return num
end

local function build_native_role_map(pack, settings)
  local nf = pack.nativeFiles or {}
  local base = nf.pointer
  if not base then
    return nil
  end
  local text_file = (settings.applyTextCursor ~= false and (nf.text or base)) or base
  return {
    pointer = base,
    link = nf.link or base,
    help = nf.help or base,
    work = nf.work or nf.busy or base,
    busy = nf.busy or nf.work or base,
    cross = nf.cross or base,
    text = text_file,
    hand = nf.hand or nf.link or base,
    unavailable = nf.unavailable or base,
    vert = nf.vert or base,
    horz = nf.horz or base,
    dgn1 = nf.dgn1 or base,
    dgn2 = nf.dgn2 or base,
    move = nf.move or base,
    alternate = nf.alternate or base,
  }
end

local function build_native_pointer_css()
  return table.concat({
    "/* Custom Cursors - native interactive hints mapped to OS OCR_* cursors */",
    'button:not(:disabled), button:not(:disabled) *, [data-sonner-toast] button, [data-close-button], [role="button"]:not([aria-disabled="true"]), [role="button"]:not([aria-disabled="true"]) *, [role="menuitem"], [role="menuitem"] *, [role="option"], [role="option"] *, [role="tab"], [role="tab"] *, [role="switch"], [role="slider"], [role="combobox"], [data-radix-collection-item] { cursor: pointer !important; }',
    ".cursor-grab, .cursor-grab *, .cursor-grabbing, .cursor-grabbing *, .cursor-all-scroll, .cursor-all-scroll * { cursor: move !important; }",
    ".cursor-se-resize, .cursor-se-resize *, .cursor-nw-resize, .cursor-nw-resize * { cursor: nwse-resize !important; }",
    ".cursor-ne-resize, .cursor-ne-resize *, .cursor-sw-resize, .cursor-sw-resize * { cursor: nesw-resize !important; }",
    ".cursor-n-resize, .cursor-s-resize, .cursor-row-resize { cursor: ns-resize !important; }",
    ".cursor-e-resize, .cursor-w-resize, .cursor-col-resize { cursor: ew-resize !important; }",
    ".cursor-zoom-in, .cursor-zoom-out { cursor: crosshair !important; }",
    ".cursor-context-menu { cursor: pointer !important; }",
    ':disabled, :disabled *, [aria-disabled="true"], [aria-disabled="true"] *, .cursor-not-allowed, .cursor-not-allowed *, .cursor-no-drop, .cursor-no-drop * { cursor: not-allowed !important; }',
    ".cursor-none, .cursor-none * { cursor: none !important; }",
  }, "\n")
end

local function build_scoped_waluna_css(pack, settings)
  local u = pack.resolvedUrls
  local pointer_css = cursor_rule(u.pointer, "auto")
  local link_css = cursor_rule(u.link or u.pointer, "pointer")
  local help_css = cursor_rule(u.help or u.pointer, "help")
  local work_css = cursor_rule(u.work or u.busy or u.pointer, "progress")
  local busy_css = cursor_rule(u.busy or u.work or u.pointer, "wait")
  local cross_css = cursor_rule(u.cross or u.pointer, "crosshair")
  local text_css = cursor_rule(u.text or u.pointer, "text")
  local hand_css = cursor_rule(u.hand or u.link or u.pointer, "grab")
  local unavailable_css = cursor_rule(u.unavailable or u.pointer, "not-allowed")
  local vert_css = cursor_rule(u.vert or u.pointer, "ns-resize")
  local horz_css = cursor_rule(u.horz or u.pointer, "ew-resize")
  local dgn1_css = cursor_rule(u.dgn1 or u.pointer, "nwse-resize")
  local dgn2_css = cursor_rule(u.dgn2 or u.pointer, "nesw-resize")
  local move_css = cursor_rule(u.move or u.pointer, "move")
  local alternate_css = cursor_rule(u.alternate or u.pointer, "context-menu")

  local lines = {
    "/* Custom Cursors - scoped strictly to Waluna */",
    string.format("html, body, *, *::before, *::after { cursor: %s !important; }", pointer_css),
    string.format(
      'a, a *, button:not(:disabled), button:not(:disabled) *, [role="button"]:not([aria-disabled="true"]), [role="button"]:not([aria-disabled="true"]) *, [role="menuitem"], [role="menuitem"] *, [role="option"], [role="option"] *, [role="tab"], [role="tab"] *, [role="switch"], [role="slider"], [role="combobox"], summary, summary *, select, select *, label[for], label[for] *, input[type="checkbox"], input[type="radio"], input[type="range"], input[type="submit"], input[type="button"], [data-radix-collection-item], [tabindex]:not([tabindex="-1"]):not(input):not(textarea), .cursor-pointer, .cursor-pointer * { cursor: %s !important; }',
      link_css
    ),
    string.format(".cursor-help, [data-cursor-help] { cursor: %s !important; }", help_css),
    string.format(".cursor-progress { cursor: %s !important; }", work_css),
    string.format('[aria-busy="true"], .cursor-wait { cursor: %s !important; }', busy_css),
    string.format(".cursor-crosshair { cursor: %s !important; }", cross_css),
    string.format(".cursor-grab, .cursor-grabbing { cursor: %s !important; }", hand_css),
    string.format(':disabled, :disabled *, [aria-disabled="true"], [aria-disabled="true"] *, .cursor-not-allowed, .cursor-not-allowed * { cursor: %s !important; }', unavailable_css),
    string.format(".cursor-ns-resize, .cursor-row-resize { cursor: %s !important; }", vert_css),
    string.format(".cursor-ew-resize, .cursor-col-resize { cursor: %s !important; }", horz_css),
    string.format(".cursor-nwse-resize { cursor: %s !important; }", dgn1_css),
    string.format(".cursor-nesw-resize { cursor: %s !important; }", dgn2_css),
    string.format(".cursor-move, .cursor-all-scroll { cursor: %s !important; }", move_css),
    string.format(".cursor-context-menu { cursor: %s !important; }", alternate_css),
  }

  if settings.applyTextCursor ~= false then
    lines[#lines + 1] = string.format(
      'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"]):not([type="submit"]), textarea, [contenteditable="true"], .cursor-text, .cursor-text * { cursor: %s !important; }',
      text_css
    )
  end

  -- Always preserve idle fullscreen video cursor hiding.
  lines[#lines + 1] = ".cursor-none, .cursor-none * { cursor: none !important; }"
  return table.concat(lines, "\n")
end

local function find_pack(packs, wanted_id)
  if #packs == 0 then
    return nil
  end
  if type(wanted_id) == "string" and wanted_id ~= "" then
    for _, pack in ipairs(packs) do
      if pack.id == wanted_id then
        return pack
      end
    end
  end
  return packs[1]
end

local function apply_from_settings(packs, raw_settings, ctx)
  local settings = type(raw_settings) == "table" and raw_settings or {}
  if settings.enabled == false then
    pcall(waluna.ui.clear_native_cursors)
    waluna.ui.clear_style(STYLE_ID)
    return { enabled = false, pack = nil }
  end

  local pack = find_pack(packs, settings.pack)
  if not pack then
    pcall(waluna.ui.clear_native_cursors)
    waluna.ui.clear_style(STYLE_ID)
    return { enabled = false, pack = nil }
  end

  local size = normalize_cursor_size(settings.size)
  local is_desktop = type(ctx) == "table" and type(ctx.app) == "table" and ctx.app.desktop == true
  local native_roles = build_native_role_map(pack, settings)

  if is_desktop and native_roles and type(waluna.ui.set_native_cursors) == "function" then
    local ok_native = pcall(waluna.ui.set_native_cursors, {
      size = size,
      cursors = native_roles,
    })
    if ok_native then
      waluna.ui.set_style(STYLE_ID, build_native_pointer_css())
      return { enabled = true, pack = pack.id, name = pack.name, size = size, mode = "native" }
    end
  end

  pcall(waluna.ui.clear_native_cursors)
  local css = build_scoped_waluna_css(pack, settings)
  waluna.ui.set_style(STYLE_ID, css)
  return { enabled = true, pack = pack.id, name = pack.name, size = size, mode = "css" }
end

function on_app_start(ctx, payload)
  local packs = discover_packs()
  register_cursor_settings(packs)
  local current = waluna.ui.get_settings()
  local applied = apply_from_settings(packs, current, ctx)
  waluna.log.info({
    message = "Custom Cursors initialized",
    packCount = #packs,
    activePack = applied.pack,
    size = applied.size,
    mode = applied.mode,
    enabled = applied.enabled,
  })
  return { ok = true, packCount = #packs, applied = applied }
end

function on_settings_change(ctx, payload)
  local packs = discover_packs()
  register_cursor_settings(packs)
  local values = (type(payload) == "table" and type(payload.values) == "table" and payload.values)
    or waluna.ui.get_settings()
  local applied = apply_from_settings(packs, values, ctx)
  waluna.log.info({
    message = "Custom Cursors settings updated",
    activePack = applied.pack,
    size = applied.size,
    mode = applied.mode,
    enabled = applied.enabled,
  })
  return { ok = true, applied = applied }
end

function on_plugin_disabled(ctx, payload)
  pcall(waluna.ui.clear_native_cursors)
  waluna.ui.clear_style(STYLE_ID)
  return { ok = true, cleared = true }
end
