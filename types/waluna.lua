---@meta
--- LuaLS / EmmyLua type definitions for Waluna Lua Plugins (mlua sandbox).
--- All public APIs live strictly under `waluna.*` (snake_case).
--- Dangerous globals (io, os, package, debug, dofile, loadfile, load) are removed.

---@class WalunaPluginMeta
---@field id string
---@field name string
---@field version string

---@class WalunaHttpRequest
---@field url string
---@field method? string
---@field headers? table<string, string>
---@field body? string
---@field timeoutMs? integer

---@class WalunaHttpResponse
---@field ok boolean
---@field status integer
---@field body? string
---@field json? table
---@field bodyBase64? string
---@field headers? table<string, string>

---@class WalunaSkipSegment
--- NOTE: `end` is a reserved keyword in Lua. Always write `["end"] = 180`!
---@field type "op"|"ed"|"recap"|"intro"|"outro"|string
---@field start number
---@field ["end"] number

---@class WalunaUiSlotOptions
---@field id string
---@field label string
---@field title? string
---@field icon? string
---@field route? string
---@field command? string
---@field event? string
---@field placement? string
---@field badge? string
---@field shortcut? string
---@field tooltip? string
---@field loading? boolean
---@field disabled? boolean
---@field visible? boolean
---@field variant? string
---@field on_run? string
---@field payload? table

---@class WalunaUiSlotPatch
---@field label? string
---@field loading? boolean
---@field disabled? boolean
---@field tooltip? string
---@field visible? boolean
---@field variant? string
---@field badge? string

---@class WalunaUiViewOptions
---@field id string
---@field title string
---@field entry string Relative asset path inside the plugin folder
---@field placement? string
---@field width? integer
---@field height? integer
---@field payload? table

---@class WalunaToastOptions
---@field title? string
---@field message string Supports inline formatting: `**bold**`, `*italic*`, `` `code` ``, `{emerald:text}`, `{red:text}`, `{amber:text}`, `{sky:text}`, `{violet:text}`, `{pink:text}`, `{muted:text}`
---@field kind? "info"|"success"|"warning"|"error"|"update"|"release"
---@field priority? "low"|"normal"|"high"|"critical" Higher priority uses larger cards, stronger entrance motion, and longer duration
---@field durationMs? integer
---@field duration_ms? integer
---@field route? string Safe internal route to redirect on click (e.g. `"/marketplace"`, `"/library"`, `"/info/5114"`, `"/settings"`)
---@field actionLabel? string
---@field action_label? string
---@field persist? boolean Keep in the top-bar Notification Center (defaults to `true` for `waluna.ui.notify`, `high`/`critical`, or when `route` is set)
---@field dedupeKey? string

---@class WalunaModalOptions
---@field id? string
---@field title string
---@field description? string
---@field fields? table[]
---@field buttons? table[]

---@class WalunaScheduleEveryOptions
---@field id string
---@field hook string
---@field every string|integer E.g. "30s", "5m", "1h", "1d", "1mo"
---@field runOnRegister? boolean

---@class WalunaScheduleCronOptions
---@field id string
---@field hook string
---@field expr string Standard 5-field or 6-field cron expression
---@field runOnRegister? boolean

---@class WalunaIdQuery
---@field anilistId? integer
---@field malId? integer
---@field tmdbId? integer
---@field anidbId? integer

---@class Waluna
---@field plugin WalunaPluginMeta
waluna = {}

waluna.log = {}
---@param data string|table
function waluna.log.info(data) end
---@param data string|table
function waluna.log.warn(data) end
---@param data string|table
function waluna.log.error(data) end
---@param data string|table
function waluna.log.debug(data) end

waluna.time = {}
---@return integer
function waluna.time.now() end

waluna.storage = {}
---@param key string
---@return any
function waluna.storage.get(key) end
---@param key string
---@param value any
function waluna.storage.set(key, value) end
---@param key string
function waluna.storage.delete(key) end

waluna.assets = {}
---@param rel_path string
---@return boolean
function waluna.assets.exists(rel_path) end
---@param rel_path string
---@return table
function waluna.assets.read_json_file(rel_path) end
---@param rel_path string
---@param data table
function waluna.assets.write_json(rel_path, data) end
---@param rel_path string
---@param base64 string
function waluna.assets.write_base64(rel_path, base64) end

waluna.http = {}
--- Requires `http:request` and host listed in `allow.domains` (or `unsafeFlags: ["http:unrestricted"]`).
---@param opts WalunaHttpRequest
---@return WalunaHttpResponse
function waluna.http.request(opts) end
---@param opts WalunaHttpRequest
---@return WalunaHttpResponse
function waluna.http.download(opts) end

waluna.skip = {}
--- Requires `skip:write` or `player:control`.
--- Remember to quote `["end"]` because `end` is a Lua keyword:
--- `waluna.skip.set_segments({ { type = "op", start = 90, ["end"] = 180 } })`
---@param segments WalunaSkipSegment[]
---@return WalunaSkipSegment[]
function waluna.skip.set_segments(segments) end
function waluna.skip.clear() end

waluna.db = {}
--- Opens an isolated SQLite DB (`plugin.db`) inside the plugin directory.
--- Requires `db:read`. Blocks ATTACH/DETACH/VACUUM INTO.
---@param sql string
---@param params? any[]
---@return table[]
function waluna.db.query(sql, params) end
--- Requires `db:write`.
---@param sql string
---@param params? any[]
---@return integer rows_affected
function waluna.db.exec(sql, params) end

waluna.fs = {}
--- Canonicalized and restricted strictly to `allow.readPaths` / `allow.writePaths`.
---@param path string
---@return string
function waluna.fs.read_text(path) end
---@param path string
---@param content string
function waluna.fs.write_text(path, content) end
---@param path string
---@return string[]
function waluna.fs.list_dir(path) end
---@param path string
---@return boolean
function waluna.fs.exists(path) end

waluna.ids = {}
--- Requires `ids:resolve`.
---@param query WalunaIdQuery
---@return table
function waluna.ids.resolve(query) end

waluna.schedule = {}
---@param opts WalunaScheduleEveryOptions
---@return table
function waluna.schedule.every(opts) end
---@param opts WalunaScheduleCronOptions
---@return table
function waluna.schedule.cron(opts) end

waluna.ui = {}
--- Shows a Waluna toast notification. Requires `ui:toast`.
---@param opts WalunaToastOptions
---@return { id: integer, createdAt: integer }
function waluna.ui.toast(opts) end
--- Shows a persistent notification in both the live toast and the top-bar bell center. Requires `ui:toast`.
---@param opts WalunaToastOptions
---@return { id: integer, createdAt: integer }
function waluna.ui.notify(opts) end
--- Clears the top-bar Notification Center. Requires `ui:toast`.
---@return boolean
function waluna.ui.clear_notifications() end
--- Redirects the Waluna UI to an internal page (e.g. `"/marketplace"`, `"/info/5114"`). Requires `navigation:control`.
---@param route string|{ route: string, search?: table }
---@return { id: integer, route: string }
function waluna.ui.navigate(route) end
---@param opts WalunaUiSlotOptions
---@return string handle_id
function waluna.ui.add_button(opts) end
---@param opts WalunaUiSlotOptions
---@return string handle_id
function waluna.ui.add_sidebar_item(opts) end
---@param opts WalunaUiSlotOptions
---@return string handle_id
function waluna.ui.add_player_button(opts) end
---@param opts WalunaUiSlotOptions
---@return string handle_id
function waluna.ui.add_anime_action(opts) end
---@param opts WalunaUiSlotOptions
---@return string handle_id
function waluna.ui.add_anime_tab(opts) end
---@param opts WalunaUiSlotOptions
---@return string handle_id
function waluna.ui.add_episode_tab(opts) end
---@param opts WalunaUiSlotOptions
---@return string handle_id
function waluna.ui.add_anime_context_item(opts) end
---@param opts WalunaUiSlotOptions
---@return string handle_id
function waluna.ui.add_episode_context_item(opts) end
---@param opts WalunaUiSlotOptions
---@return string handle_id
function waluna.ui.add_command(opts) end
---@param id string
---@param patch WalunaUiSlotPatch
function waluna.ui.update_slot(id, patch) end
---@param id string
function waluna.ui.remove_slot(id) end
---@param id string
---@param badge? string
function waluna.ui.set_badge(id, badge) end
---@param key string
---@param value any
function waluna.ui.set_state(key, value) end
---@param key string
---@return any
function waluna.ui.get_state(key) end
---@param opts WalunaModalOptions
---@return table
function waluna.ui.open_modal(opts) end
---@param id? string
function waluna.ui.close_modal(id) end
---@param id string
---@param css string
function waluna.ui.set_style(id, css) end
--- Requires `ui:view`. Assets are served under `/plugins/:id/view/...` in `<iframe sandbox="allow-scripts">`.
---@param opts WalunaUiViewOptions
---@return table
function waluna.ui.mount_view(opts) end
---@param id string
function waluna.ui.unmount_view(id) end

waluna.profiles = {}
---@param rel_path string
---@return integer
function waluna.profiles.register_avatar_manifest(rel_path) end
---@param rel_path? string Defaults to `"pack.json"`
---@return integer
function waluna.profiles.register_decoration_manifest(rel_path) end
---@param pack table Standard `pack.json` manifest table
---@return integer
function waluna.profiles.register_decoration_pack(pack) end
---@param url string Remote `pack.json` HTTPS URL
---@return integer
function waluna.profiles.register_decoration_url(url) end

waluna.discord = {}
---@param activity table
function waluna.discord.set_activity(activity) end
function waluna.discord.clear_activity() end

waluna.anime = {}
---@return table|nil
function waluna.anime.get_current() end

waluna.episode = {}
---@return table|nil
function waluna.episode.get_current() end

waluna.player = {}
---@return table|nil
function waluna.player.get_state() end

waluna.stream = {}
---@return table|nil
function waluna.stream.get_current() end

waluna.page = {}
---@return table|nil
function waluna.page.get_current() end

--- Passive broadcast hooks (`on_*`)
---@param ctx table
---@param payload table
function on_app_start(ctx, payload) end
---@param ctx table
---@param payload table
function on_plugin_disabled(ctx, payload) end
---@param ctx table
---@param payload table
function on_stream_started(ctx, payload) end
---@param ctx table
---@param payload table
function on_player_pause(ctx, payload) end
---@param ctx table
---@param payload table
function on_player_resume(ctx, payload) end
---@param ctx table
---@param payload table
function on_player_seek(ctx, payload) end
---@param ctx table
---@param payload table
function on_player_ended(ctx, payload) end
---@param ctx table
---@param payload table
function on_player_timeupdate(ctx, payload) end
---@param ctx table
---@param payload table
function on_episode_change(ctx, payload) end
---@param ctx table
---@param payload table
function on_page_changed(ctx, payload) end

--- Sequential interceptor hooks (`filter_*`, 400ms timeout per plugin).
--- Return a modified table to replace the payload, `nil` to pass through,
--- or `{ __cancel = true }` to cancel the remaining chain.
---@param ctx table
---@param payload table
---@return table|nil
function filter_metadata(ctx, payload) end
---@param ctx table
---@param payload table
---@return table|nil
function filter_episodes(ctx, payload) end
---@param ctx table
---@param payload table
---@return table|nil
function filter_streams(ctx, payload) end
---@param ctx table
---@param payload table
---@return table|nil
function filter_playback(ctx, payload) end
---@param ctx table
---@param payload table
---@return table|nil
function filter_presence(ctx, payload) end
