const API_BASE = "https://nuvem.twicestans.moe";
const SUPABASE_URL = "https://auth.twicestans.moe";
const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiIsImlzcyI6InN1cGFiYXNlIiwiaWF0IjoxNzkxNzMwNDI5LCJleHAiOjE5NDk0MTA0Mjl9.vVKdnGvA4q4lZyZlLzQeO7qjc3J8kUlfnEke495fgjU";
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36";
const VIDEO_EXTENSIONS = /\.(mkv|mp4|avi|ts|webm|m4v|mov|flv|wmv)$/i;
const SEARCH_MAX_RESULTS = 25;
const MAX_DEPTH = 1;
const MAX_DIRECTORIES = 24;
const MAX_VIDEOS = 150;
const REQUEST_DELAY_MS = 40;
const API_REQUEST_TIMEOUT_MS = 10000;
const API_CACHE_TTL_MS = 30 * 60 * 1000;

let lastRequestAt = 0;
const memoryCache = {};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sessionCookie(context) {
  if (context.auth && context.auth.hasAuth) {
    return context.auth.getCookieHeader();
  }
  return "";
}

function authHeaders(context) {
  const cookie = sessionCookie(context);
  const bearer = context.auth && context.auth.hasAuth ? context.auth.getBearerToken() : "";
  const headers = {
    accept: "*/*",
    "user-agent": DEFAULT_USER_AGENT,
  };
  if (cookie) headers.cookie = cookie;
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  return headers;
}

async function limitedFetch(url, options = {}) {
  const elapsed = Date.now() - lastRequestAt;
  if (elapsed < REQUEST_DELAY_MS) await sleep(REQUEST_DELAY_MS - elapsed);
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    lastRequestAt = Date.now();
    try {
      const response = await fetch(url, {
        ...options,
        timeoutMs: options.timeoutMs ?? API_REQUEST_TIMEOUT_MS,
      });
      if (response.status < 500 || attempt === 2) return response;
    } catch (error) {
      lastError = error;
      if (attempt === 2) throw error;
    }
    await sleep(REQUEST_DELAY_MS * attempt);
  }
  throw lastError || new Error("Twicestans request failed");
}

function cacheKeyFor(key, context) {
  const profile = (context && context.profileId) || "default";
  return `${profile}:${key}`;
}

function readApiCache(key, context) {
  const cacheKey = cacheKeyFor(key, context);
  const cached = memoryCache[cacheKey];
  if (!cached) return null;
  if (Date.now() - Number(cached.createdAt || 0) > API_CACHE_TTL_MS) {
    delete memoryCache[cacheKey];
    return null;
  }
  return cached.data;
}

function writeApiCache(key, data, context) {
  const cacheKey = cacheKeyFor(key, context);
  memoryCache[cacheKey] = { createdAt: Date.now(), data };
}

async function apiJson(apiPath, context, retryAuth = true) {
  const cacheKey = `${(context && context.profileId) || "default"}:${apiPath}`;
  const cacheable = !apiPath.startsWith("/api/files?");
  if (cacheable) {
    const cached = readApiCache(apiPath, context);
    if (cached) {
      logSource(context, "anitsu-api-cache-hit", {
        path: apiPath,
        itemCount: payloadItems(cached).length,
      });
      return cached;
    }
  }

  const url = apiPath.startsWith("http") ? apiPath : `${API_BASE}${apiPath}`;
  const headers = authHeaders(context);
  if (context?.auth?.hasAuth && !headers.cookie && !headers.authorization) {
    throw new Error("AUTH_REQUIRED: Conecte sua conta Twicestans via Discord.");
  }
  let response = await limitedFetch(url, { headers });

  if ((response.status === 401 || response.status === 403) && retryAuth) {
    const refreshed =
      typeof context?.auth?.refreshSession === "function"
        ? Boolean(context.auth.refreshSession())
        : false;
    if (refreshed) {
      response = await limitedFetch(url, { headers: authHeaders(context) });
    }
  }

  const text = await response.text();
  if (response.status === 401 || response.status === 403) {
    throw new Error(`AUTH_REQUIRED: Sessão Twicestans expirada ou recusada (HTTP ${response.status}).`);
  }
  if (!response.ok) throw new Error(`Twicestans HTTP ${response.status}: ${text.slice(0, 240)}`);
  const payload = text ? JSON.parse(text) : {};
  logSource(context, "anitsu-api-json-body", {
    path: apiPath,
    keys: payload && typeof payload === "object" ? Object.keys(payload).slice(0, 12) : [],
    itemCount: payloadItems(payload).length,
  });
  if (cacheable) writeApiCache(apiPath, payload, context);
  return payload;
}

function logSource(context, action, data) {
  if (!context?.extra?.debugSources) return;
  const payload = JSON.stringify({
    level: "info",
    sourceId: "anitsu",
    profileId: (context && context.profileId) || "default",
    action,
    ...(data || {}),
  });
  if (typeof context?.log === "function") {
    context.log(payload);
  } else {
    console.info(payload);
  }
}

function payloadItems(payload) {
  if (Array.isArray(payload)) return payload;
  for (const key of ["results", "data", "files", "items"]) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }
  return [];
}

function firstString(object, keys) {
  for (const key of keys) {
    const value = object?.[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
  }
  return "";
}

function normalizeRemotePath(value) {
  return String(value || "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
}

function fileName(remotePath) {
  return normalizeRemotePath(remotePath).split("/").pop() || "";
}

function decodedFileName(remotePath) {
  const name = fileName(remotePath);
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

function parentPath(remotePath) {
  const parts = normalizeRemotePath(remotePath).split("/");
  parts.pop();
  return parts.join("/");
}

function extname(remotePath) {
  const name = fileName(remotePath);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot) : "";
}

function titleFromPath(remotePath) {
  return decodedFileName(remotePath)
    .replace(VIDEO_EXTENSIONS, "")
    .replace(/\b(todos\s+os\s+epis[oó]dios|legendado|dublado)\b/gi, "")
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeLoose(value) {
  return String(value || "")
    .replace(/[×✕✖]/g, " x ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function searchQueryVariants(query, context) {
  const seeds = [query, ...(context?.titles || []), ...(context?.aliases || [])];
  const variants = [];
  for (const seed of seeds) {
    pushSearchVariant(variants, seed);
  }
  const seen = new Set();
  return variants
    .map((item) => String(item || "").trim())
    .filter((item) => {
      const key = normalizeLoose(item);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 12);
}

function pushSearchVariant(out, value) {
  const title = String(value || "").trim();
  if (!title) return;
  out.push(title);
  for (const sep of [":", " - ", " – ", " — ", "|"]) {
    if (title.includes(sep)) out.push(title.split(sep)[0].trim());
  }
  const stripped = stripDecorations(title);
  if (stripped && stripped !== title) {
    out.push(stripped);
    for (const sep of [":", " - ", " – ", " — ", "|"]) {
      if (stripped.includes(sep)) out.push(stripped.split(sep)[0].trim());
    }
  }
}

async function search(query, context) {
  context = context || {};
  const variants = searchQueryVariants(query, context);
  const merged = [];
  const seen = new Set();
  let lastError = null;

  for (const variant of variants) {
    try {
      const results = await searchByWalkingFiles(variant, context);
      for (const item of results) {
        const key = normalizeLoose(item.path || item.url || item.id || item.title);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        merged.push(item);
      }
      if (merged.length >= SEARCH_MAX_RESULTS) break;
    } catch (error) {
      lastError = error;
      logSource(context, "anitsu-search-variant-error", {
        query,
        variant,
        error: error?.message || String(error),
      });
    }
  }

  if (merged.length > 0) return merged.slice(0, SEARCH_MAX_RESULTS);
  if (lastError) throw lastError;
  return [];
}

function firstSearchLetter(query) {
  const normalized = normalizeLoose(query)
    .replace(/^(the|a|an|o|os|as|um|uma)\s+/i, "")
    .trim();
  return normalized[0] || "";
}

function candidateLetterFolders(query) {
  const letter = firstSearchLetter(query);
  if (!letter) return [];
  const upper = letter.toUpperCase();
  return [`Letra ${upper}`];
}

async function searchByWalkingFiles(query, context) {
  context = context || {};
  const letterFolders = candidateLetterFolders(query);
  if (letterFolders.length === 0) return [];

  logSource(context, "anitsu-search-start", { query, letterFolders });
  const letterPath = normalizeRemotePath(`Animes/${letterFolders[0]}`);
  const results = await searchInsideLetterFolder(letterPath, query, context);
  logSource(context, "anitsu-search-results", {
    query,
    letterFolders,
    resultCount: results.length,
    results: results.slice(0, 10).map((item) => ({ title: item.title, path: item.path })),
  });

  const seen = new Set();
  return results
    .filter((item) => {
      const key = normalizeRemotePath(item.path).toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      const loose = normalizeLoose(key);
      return !/\b(manga|manga|light novel)\b/.test(loose) && !key.includes("mangá");
    })
    .sort((a, b) => folderSortTitle(a.title).localeCompare(folderSortTitle(b.title), "pt-BR", { numeric: true }))
    .slice(0, SEARCH_MAX_RESULTS);
}

async function searchInsideLetterFolder(letterPath, query, context) {
  context = context || {};
  let items;
  try {
    items = await listFiles(letterPath, context);
  } catch (error) {
    logSource(context, "anitsu-search-letter-error", {
      query,
      letterPath,
      error: error?.message || String(error),
    });
    throw error;
  }

  const directories = items.filter(isDirectory);
  const matches = directories
    .map((item) => normalizeFolderResult(childPath(letterPath, item), item))
    .filter(Boolean)
    .filter((candidate) => matchesFolderCandidate(candidate, query))
    .slice(0, SEARCH_MAX_RESULTS);

  logSource(context, "anitsu-search-letter", {
    query,
    letterPath,
    itemCount: items.length,
    directoryCount: directories.length,
    matchCount: matches.length,
    matches: matches.slice(0, 10).map((item) => ({ title: item.title, path: item.path })),
    sample: directories.slice(0, 8).map((item) => firstString(item, ["name", "basename", "title", "path"])),
  });

  return matches;
}

function matchesFolderCandidate(candidate, query) {
  const candidateText = normalizeLoose(`${candidate.title} ${candidate.path}`);
  const candidateTitle = normalizeLoose(stripDecorations(candidate.title));
  if (!candidateText || /\b(manga|manga|light novel)\b/.test(candidateText) || candidateText.includes("manga")) return false;

  const tokens = searchTokens(query);
  if (tokens.length === 0) return false;

  const compactTitle = candidateTitle.replace(/\s+/g, "");
  const compactQuery = normalizeLoose(stripDecorations(query)).replace(/\s+/g, "");
  if (compactQuery.length > 2 && compactTitle.includes(compactQuery)) return true;
  if (candidateTitle.includes(tokens.join(" "))) return true;
  return hasTokenCounts(candidateTitle, tokens);
}

function stripDecorations(value) {
  return String(value || "")
    .replace(/^\s*\[[^\]]+\]\s*/g, " ")
    .replace(/\[[^\]]+\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(?:19|20)\d{2}\b/g, " ")
    .replace(/\b(?:tv|serie|série|season|temporada)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function searchTokens(query) {
  return normalizeLoose(stripDecorations(query))
    .split(" ")
    .filter((token) => token.length > 1 && !["the", "and", "of", "de", "da", "do", "das", "dos", "a", "o", "x"].includes(token));
}

function hasTokenCounts(value, tokens) {
  const valueTokens = normalizeLoose(value).split(" ");
  const counts = new Map();
  for (const token of valueTokens) counts.set(token, (counts.get(token) || 0) + 1);
  const required = new Map();
  for (const token of tokens) required.set(token, (required.get(token) || 0) + 1);
  return [...required.entries()].every(([token, count]) => (counts.get(token) || 0) >= count);
}

function folderSortTitle(title) {
  return normalizeLoose(stripDecorations(title));
}

function normalizeFolderResult(remotePath, raw) {
  const pathValue = normalizeRemotePath(remotePath);
  if (!pathValue) return null;
  const title = firstString(raw, ["name", "basename", "title"]) || titleFromPath(pathValue);
  return {
    id: pathValue,
    title,
    url: pathValue,
    path: pathValue,
    isDirectory: true,
    raw: { ...raw, path: pathValue, isDirectory: true, type: "directory" },
  };
}

async function getAnime(item, context) {
  context = context || {};
  const pathValue = normalizeRemotePath(item?.path || item?.url || item?.id || item?.raw?.path);
  if (pathValue) return { ...item, id: pathValue, path: pathValue, title: item?.title || titleFromPath(pathValue) };

  const titlesToTry = item?.title ? [item.title] : (context.titles || []);
  if (titlesToTry.length === 0) throw new Error("Twicestans getAnime requires a title");

  for (const title of titlesToTry) {
    if (!title) continue;
    const [match] = await search(title, context);
    if (match) return match;
  }

  throw new Error(`Twicestans anime not found for any of the titles: ${titlesToTry.join(", ")}`);
}

async function listFiles(remotePath, context) {
  context = context || {};
  const startedAt = Date.now();
  const payload = await apiJson(`/api/files?path=${encodeURIComponent(remotePath)}`, context);
  const items = payloadItems(payload);
  logSource(context, "anitsu-list-files", {
    path: remotePath,
    itemCount: items.length,
    durationMs: Date.now() - startedAt,
    payloadKeys: payload && typeof payload === "object" ? Object.keys(payload).slice(0, 12) : [],
    firstItemKeys: items[0] && typeof items[0] === "object" ? Object.keys(items[0]).slice(0, 12) : [],
    sample: items.slice(0, 8).map((item) => firstString(item, ["name", "basename", "title", "path"])),
  });
  return items;
}

function isVideoPath(remotePath) {
  return VIDEO_EXTENSIONS.test(normalizeRemotePath(remotePath));
}

function isDirectory(item) {
  const type = String(item?.type || item?.kind || "").toLowerCase();
  return item?.is_directory === true || item?.isDirectory === true || type === "directory" || type === "folder";
}

function childPath(parent, item) {
  const existing = firstRawString(item, ["path", "filename", "file", "remotePath", "fullPath"]);
  if (existing) return normalizeRemotePath(existing);
  const name = firstRawString(item, ["name", "basename", "title"]);
  return normalizeRemotePath(`${parent}/${name}`);
}

// Keeps the server's exact bytes (trailing spaces, NFD accents) so nested listings never 404.
function firstRawString(object, keys) {
  for (const key of keys) {
    const value = object?.[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return "";
}

function isNotFoundError(error) {
  return /HTTP 404/.test(String(error?.message || error));
}

// When a folder path 404s, re-read the parent and match the folder by loose name to recover the exact path.
async function listFilesResilient(remotePath, context) {
  try {
    return { path: remotePath, items: await listFiles(remotePath, context) };
  } catch (error) {
    if (!isNotFoundError(error)) throw error;
    const parent = parentPath(remotePath);
    const wanted = normalizeLoose(fileName(remotePath));
    if (!wanted) throw error;
    const siblings = await listFiles(parent, context);
    const match = siblings.find((item) => {
      if (!isDirectory(item)) return false;
      const name = firstRawString(item, ["name", "basename", "title"]) || fileName(childPath(parent, item));
      return normalizeLoose(name) === wanted;
    });
    if (!match) throw error;
    const exact = childPath(parent, match);
    logSource(context, "anitsu-path-recovered", { requested: remotePath, exact });
    return { path: exact, items: await listFiles(exact, context) };
  }
}

async function gatherVideos(remotePath, context, state) {
  context = context || {};
  state = state || { depth: 0, dirs: 0, videos: [] };
  if (state.depth > MAX_DEPTH || state.dirs > MAX_DIRECTORIES || state.videos.length >= MAX_VIDEOS) return state.videos;
  state.dirs += 1;
  const depth = state.depth;
  const listed = await listFilesResilient(remotePath, context);
  for (const item of listed.items) {
    const nextPath = childPath(listed.path, item);
    if (!nextPath) continue;
    if (isDirectory(item)) {
      state.depth = depth + 1;
      await gatherVideos(nextPath, context, state);
      state.depth = depth;
      if (state.videos.length > 0) return state.videos;
    } else if (isVideoPath(nextPath)) {
      state.videos.push({ path: nextPath, name: fileName(nextPath), size: Number(item.size || 0), raw: item });
      if (state.videos.length >= MAX_VIDEOS) return state.videos;
    }
  }
  return state.videos;
}

function normalizeDirectoryEpisode(parent, item, index) {
  const remotePath = childPath(parent, item);
  const title = firstString(item, ["name", "basename", "title"]) || titleFromPath(remotePath) || `Pasta ${index + 1}`;
  return {
    id: `dir:${remotePath}`,
    number: index + 1,
    title,
    url: remotePath,
    path: remotePath,
    isDirectory: true,
    raw: { ...item, path: remotePath, isDirectory: true, type: "directory" },
  };
}

function normalizeVideoEpisode(video, index) {
  const tagged = decodedFileName(video.path).match(/\bs(\d{1,3})[ ._-]*e(\d{1,4}(?:\.\d+)?)(?!\d)/i);
  const number = tagged ? Number(tagged[2]) : episodeNumberFromPath(video.path, index + 1);
  return {
    id: video.path,
    number,
    season: tagged ? Number(tagged[1]) : undefined,
    title: titleFromPath(video.path) || `Episodio ${number}`,
    url: video.path,
    path: video.path,
    raw: { ...video, path: video.path, isDirectory: false, type: "file" },
  };
}

function episodeNumberFromPath(remotePath, fallback) {
  const name = decodedFileName(remotePath).replace(VIDEO_EXTENSIONS, "");
  const cleanName = name
    .replace(/\[[^\]]*]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b\d{3,4}x\d{3,4}\b/gi, " ")
    .replace(/\b(?:h\.?264|h\.?265|x264|x265|aac|hevc|avc|web-dl|bluray|bdrip|uncut)\b/gi, " ")
    .replace(/\b(?:season|temporada|s)\s*\d+\b/gi, " ")
    .replace(/(?<!\d)\.|\.(?!\d)|[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const explicit = cleanName.match(/(?:^|\s)(?:ep|epis[oó]dio|episode)\s*0*(\d{1,4}(?:\.\d+)?)(?=\s|$)/i);
  if (explicit) return Number(explicit[1]);
  const numbers = [...cleanName.matchAll(/(?:^|\s)0*(\d{1,4}(?:\.\d+)?)(?=\s|$)/g)]
    .map((match) => Number(match[1]))
    .filter((value) => value > 0 && value < 2000);
  return numbers.length > 0 ? numbers[numbers.length - 1] : fallback;
}

function renumberIfAbsolute(episodes) {
  if (episodes.length < 2 || episodes.some((episode) => episode.season !== undefined)) return episodes;
  const min = episodes[0].number;
  if (min <= 1) return episodes;
  const offset = min - 1;
  for (const ep of episodes) ep.number = ep.number - offset;
  return episodes;
}

async function getEpisodes(anime, context) {
  context = context || {};
  const resolved = await getAnime(anime, context);
  const listed = await listFilesResilient(resolved.path, context);
  const basePath = listed.path;
  const items = listed.items;
  const directories = [];
  const videos = [];

  for (const item of items) {
    const nextPath = childPath(basePath, item);
    if (!nextPath) continue;
    if (isDirectory(item)) directories.push(item);
    else if (isVideoPath(nextPath)) {
      videos.push({ path: nextPath, name: fileName(nextPath), size: Number(item.size || 0), raw: item });
    }
  }

  const directoryEpisodes = directories
    .sort((a, b) => childPath(basePath, a).localeCompare(childPath(basePath, b), undefined, { numeric: true }))
    .map((item, index) => normalizeDirectoryEpisode(basePath, item, index));

  const videoEpisodes = videos.length > 0
    ? videos
      .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }))
      .map(normalizeVideoEpisode)
      .sort((a, b) => a.number - b.number || a.title.localeCompare(b.title, undefined, { numeric: true }))
    : [];

  if (directoryEpisodes.length > 0 || videoEpisodes.length > 0) {
    return [...directoryEpisodes, ...renumberIfAbsolute(videoEpisodes)];
  }

  const nestedVideos = await gatherVideos(basePath, context);
  if (nestedVideos.length === 0) throw new Error(`No Twicestans videos found under '${basePath}'`);
  const episodes = nestedVideos
    .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }))
    .map(normalizeVideoEpisode)
    .sort((a, b) => a.number - b.number || a.title.localeCompare(b.title, undefined, { numeric: true }));
  return renumberIfAbsolute(episodes);
}

function contentTypeFor(remotePath) {
  const ext = extname(remotePath).toLowerCase();
  if (ext === ".mp4" || ext === ".m4v") return "video/mp4";
  if (ext === ".webm") return "video/webm";
  if (ext === ".mkv") return "video/x-matroska";
  return "application/octet-stream";
}

async function getStreams(episode, context) {
  context = context || {};
  const remotePath = normalizeRemotePath(episode?.url || episode?.path || episode?.id || episode?.raw?.path);
  if (!remotePath) throw new Error("Twicestans getStreams requires an episode path");
  if (episode?.isDirectory === true || episode?.raw?.isDirectory === true || episode?.raw?.type === "directory" || !isVideoPath(remotePath)) {
    throw new Error("Twicestans getStreams received a directory. Open it with getEpisodes() first.");
  }
  await apiJson("/api/files?path=", context, true);
  const ext = extname(remotePath).replace(".", "").toUpperCase() || "Auto";
  const subtitleMode = subtitleModeFor(remotePath);
  return [{
    id: remotePath,
    url: `${API_BASE}/api/download?path=${encodeURIComponent(remotePath)}`,
    quality: ext,
    resolution: ext,
    title: fileName(remotePath),
    streamType: "proxy",
    headers: authHeaders(context),
    raw: {
      remotePath,
      contentType: contentTypeFor(remotePath),
      subtitleMode,
    },
  }];
}

async function testAuth(context) {
  context = context || {};
  const payload = await apiJson("/api/files?path=", context, true);
  return {
    ok: true,
    count: payloadItems(payload).length,
  };
}

function subtitleModeFor(remotePath) {
  const name = decodedFileName(remotePath).toLowerCase();
  if (/\b(hardsub|hard-sub|hardcoded)\b/i.test(name)) return "hard";
  if (/\b(softsub|soft-sub|soft\s+subs?|multi-sub|multisub)\b/i.test(name)) return "soft";
  return extname(remotePath).toLowerCase() === ".mkv" ? "probe" : "hard";
}

export default {
  id: "anitsu",
  name: "Twicestans",
  iconUrl: "https://nuvem.twicestans.moe/favicon.ico",
  version: "1.2.9",
  hasImages: false,
  hasAuth: true,
  auth: {
    type: "browser",
    loginUrl: "https://twicestans.moe/login/",
    mobile: {
      startUrl: "https://twicestans.moe/login/",
      mode: "embedded_cookie",
      captureHosts: ["twicestans.moe", "nuvem.twicestans.moe", "auth.twicestans.moe"],
      cookieNamePrefixes: ["sb-auth-auth-token", "sb-qzrxxwizigfdcpmwkztq-auth-token"],
      accessTokenParam: "access_token",
      refreshTokenParam: "refresh_token",
    },
    renewUrl: `${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`,
    renewHeaders: {
      apikey: SUPABASE_ANON_KEY,
      authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "content-type": "application/json",
    },
    testUrl: `${API_BASE}/api/files?path=`,
  },
  search,
  getAnime,
  getEpisodes,
  getStreams,
  testAuth,
};
