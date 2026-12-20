const BASE_URL = "https://animezey16082023.animezey16082023.workers.dev/";
const ANIMES_PATH = "0:/Animes/";
const VIDEO_EXTENSIONS = /\.(mkv|mp4|avi|ts|webm|m4v|mov|flv|wmv)$/i;
const FOLDER_MIME = "application/vnd.google-apps.folder";
const MAX_SEARCH_RESULTS = 25;
const MAX_DEPTH = 1;
const MAX_DIRECTORIES = 24;
const MAX_VIDEOS = 150;
const REQUEST_DELAY_MS = 40;
const API_REQUEST_TIMEOUT_MS = 10000;

async function apiFetch(url, options) {
  options = options || {};
  return fetch(url, {
    ...options,
    timeoutMs: options.timeoutMs ?? API_REQUEST_TIMEOUT_MS,
  });
}

function delay() {
  // The QuickJS source runtime has no setTimeout/sleep. Yield a microtask so the
  // retry loop doesn't busy-spin; there's no real wall-clock delay available.
  return Promise.resolve();
}

async function apiPost(path, body) {
  const url = path.startsWith("http") ? path : `${BASE_URL}/${path}`;
  // The gdrive index worker intermittently returns 5xx when its upstream Drive
  // call yields null (rate-limit / transient). Retry a few times before failing.
  const maxAttempts = 2;
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let response;
    try {
      response = await apiFetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "*/*",
          // The gdindex worker treats listing as a same-origin request and many
          // forks require a `password` field in the body (empty when unset).
          // Without these, request_list_of_files reads null and 500s, even though
          // the same path works in the browser (which sends them).
          origin: BASE_URL,
          referer: url,
        },
        body: JSON.stringify({ password: "", ...(body || {}) }),
      });
    } catch (error) {
      lastError = error;
      if (attempt < maxAttempts) {
        await delay(REQUEST_DELAY_MS * attempt);
        continue;
      }
      throw error;
    }

    const text = await response.text();
    if (response.ok) {
      return text ? JSON.parse(text) : {};
    }

    lastError = new Error(`AnimeZeY HTTP ${response.status}: ${text.slice(0, 240)}`);
    // Only 5xx is worth retrying; 4xx is a hard failure (bad path/auth).
    if (response.status >= 500 && attempt < maxAttempts) {
      await delay(REQUEST_DELAY_MS * attempt);
      continue;
    }
    throw lastError;
  }

  throw lastError || new Error("AnimeZeY request failed");
}

async function listFolder(folderPath, pageToken, pageIndex) {
  // Worker lists folders by PATH. page_token must be "" (not null) and the
  // id/type/password fields must be present or request_list_of_files reads null
  // and 500s. (Confirmed against the working browser request body.)
  const body = {
    id: "",
    type: "folder",
    password: "",
    page_token: pageToken || "",
    page_index: pageIndex || 0,
  };
  const payload = await apiPost(folderPath, body);
  const files = payload?.data?.files || [];
  return {
    files,
    nextPageToken: payload?.nextPageToken || null,
    curPageIndex: payload?.curPageIndex || 0,
  };
}

async function listAllPages(folderPath, maxPages) {
  maxPages = maxPages || 5;
  const allFiles = [];
  let pageToken = null;
  let pageIndex = 0;

  for (let page = 0; page < maxPages; page += 1) {
    const result = await listFolder(folderPath, pageToken, pageIndex);
    allFiles.push(...result.files);
    if (!result.nextPageToken) break;
    pageToken = result.nextPageToken;
    pageIndex += 1;
  }

  return allFiles;
}

// Resolves a drive `id` (from search results) to its real index path via the
// worker's id2path endpoint. The search API returns ids but no path, and folders
// can live anywhere (not just 0:/Animes/), so this is the only reliable way to
// list the right folder.
async function id2path(id) {
  if (!id) return null;
  try {
    const res = await apiFetch(`${BASE_URL}/0:id2path`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "*/*",
        origin: BASE_URL,
        referer: `${BASE_URL}/`,
      },
      body: JSON.stringify({ id }),
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text) return null;
    let path = text.trim();
    try {
      const json = JSON.parse(text);
      path =
        (typeof json === "string" ? json : null) ??
        json?.path ??
        json?.data ??
        json?.id2path ??
        path;
    } catch {
      // plain-text path response
    }
    return typeof path === "string" && path ? path : null;
  } catch (error) {
    console.error("[animezey] id2path failed:", error?.message || error);
    return null;
  }
}

// Percent-encodes each path segment exactly once (idempotent), preserving the
// "0:" drive prefix and trailing slash. id2path may return a raw or partially
// encoded path; normalize so the listing request matches the browser's bytes.
function encodePathSegments(path) {
  return String(path || "")
    .split("/")
    .map((seg) => {
      if (!seg || seg === "0:") return seg;
      let decoded = seg;
      try {
        decoded = decodeURIComponent(seg);
      } catch {
        decoded = seg;
      }
      return encodeURIComponent(decoded);
    })
    .join("/");
}

async function searchApi(query) {
  const body = {
    q: query,
    page_token: null,
    page_index: 0,
  };
  const payload = await apiPost(`0:search`, body);
  const files = payload?.data?.files || [];
  return files;
}

// ---------------------------------------------------------------------------
// Normalizing
// ---------------------------------------------------------------------------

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

function searchTokens(query) {
  return normalizeLoose(query)
    .split(" ")
    .filter((t) => t.length > 1 && !["the", "and", "of", "de", "da", "do", "das", "dos", "a", "o", "x"].includes(t));
}

function hasTokenOverlap(title, query) {
  const normalizedTitle = normalizeLoose(title);
  const normalizedQuery = normalizeLoose(query);
  if (!normalizedTitle || !normalizedQuery) return false;
  if (normalizedTitle.includes(normalizedQuery)) return true;
  const tokens = searchTokens(query);
  if (tokens.length === 0) return false;
  const compactTitle = normalizedTitle.replace(/\s+/g, "");
  const compactQuery = normalizedQuery.replace(/\s+/g, "");
  if (compactQuery.length > 2 && compactTitle.includes(compactQuery)) return true;
  return tokens.every((t) => normalizedTitle.includes(t));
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
  const stripped = title
    .replace(/^\s*\[[^\]]+\]\s*/g, " ")
    .replace(/\[[^\]]+\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(?:19|20)\d{2}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (stripped && stripped !== title) {
    out.push(stripped);
    for (const sep of [":", " - ", " – ", " — ", "|"]) {
      if (stripped.includes(sep)) out.push(stripped.split(sep)[0].trim());
    }
  }
}

function isFolder(item) {
  return item?.mimeType === FOLDER_MIME;
}

function isVideoFile(item) {
  return VIDEO_EXTENSIONS.test(String(item?.name || ""));
}

function fileName(remotePath) {
  return String(remotePath || "").split("/").pop() || "";
}

function extname(remotePath) {
  const name = fileName(remotePath);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot) : "";
}

function titleFromPath(remotePath) {
  return fileName(remotePath)
    .replace(VIDEO_EXTENSIONS, "")
    .replace(/\b(todos\s+os\s+epis[oó]dios|legendado|dublado)\b/gi, "")
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildFolderPath(parentPath, folderName) {
  const parent = String(parentPath || "").replace(/\/+$/, "");
  return `${parent}/${encodeURIComponent(folderName)}/`;
}

function decodeName(name) {
  try {
    return decodeURIComponent(String(name || ""));
  } catch {
    return String(name || "");
  }
}

// ---------------------------------------------------------------------------
// search - primary: API search, fallback: directory walking
// ---------------------------------------------------------------------------

async function searchSingleQuery(query, context) {
  context = context || {};
  const results = [];

  // Primary: search API
  try {
    const files = await searchApi(query);
    const folders = files.filter(isFolder);
    for (const folder of folders) {
      if (hasTokenOverlap(folder.name, query)) {
        results.push({
          id: folder.name,
          title: folder.name,
          url: `${ANIMES_PATH}${encodeURIComponent(folder.name)}/`,
          path: `${ANIMES_PATH}${encodeURIComponent(folder.name)}/`,
          isDirectory: true,
          gdriveId: folder.id,
          raw: folder,
        });
      }
    }
  } catch (error) {
    console.error("[animezey] search API failed:", error?.message || error);
  }

  if (results.length > 0) {
    return dedupeByTitle(results).slice(0, MAX_SEARCH_RESULTS);
  }

  // Fallback: walk the /Animes/ directory
  try {
    const allFiles = await listAllPages(ANIMES_PATH, 1);
    const folders = allFiles.filter(isFolder);
    for (const folder of folders) {
      if (hasTokenOverlap(folder.name, query)) {
        results.push({
          id: folder.name,
          title: folder.name,
          url: `${ANIMES_PATH}${encodeURIComponent(folder.name)}/`,
          path: `${ANIMES_PATH}${encodeURIComponent(folder.name)}/`,
          isDirectory: true,
          raw: folder,
        });
      }
    }
  } catch (error) {
    console.error("[animezey] directory fallback search failed:", error?.message || error);
  }

  return dedupeByTitle(results)
    .sort((a, b) => a.title.localeCompare(b.title, "pt-BR", { numeric: true }))
    .slice(0, MAX_SEARCH_RESULTS);
}

async function search(query, context) {
  context = context || {};
  const variants = searchQueryVariants(query, context);
  const merged = [];
  const seen = new Set();

  for (const variant of variants) {
    const results = await searchSingleQuery(variant, context);
    for (const item of results) {
      const key = normalizeLoose(item.path || item.url || item.id || item.title);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
    if (merged.length >= MAX_SEARCH_RESULTS) break;
  }

  return dedupeByTitle(merged)
    .sort((a, b) => a.title.localeCompare(b.title, "pt-BR", { numeric: true }))
    .slice(0, MAX_SEARCH_RESULTS);
}

function dedupeByTitle(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = normalizeLoose(item.title);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ---------------------------------------------------------------------------
// getAnime
// ---------------------------------------------------------------------------

async function getAnime(item, context) {
  context = context || {};
  const pathValue = item?.path || item?.url || item?.id;
  if (pathValue) {
    return {
      ...item,
      id: pathValue,
      path: pathValue,
      title: item?.title || titleFromPath(pathValue),
      gdriveId:
        item?.gdriveId ?? item?.raw?.gdriveId ?? item?.raw?.raw?.id,
    };
  }

  const titlesToTry = item?.title ? [item.title] : (context.titles || []);
  if (titlesToTry.length === 0) throw new Error("AnimeZeY getAnime requires a title or path");

  for (const title of titlesToTry) {
    if (!title) continue;
    const [match] = await search(title, context);
    if (match) return match;
  }

  throw new Error(`AnimeZeY: anime not found for: ${titlesToTry.join(", ")}`);
}

// ---------------------------------------------------------------------------
// getEpisodes - lists the folder contents, shows subfolders and video files
// ---------------------------------------------------------------------------

async function getEpisodes(anime, context) {
  context = context || {};
  const resolved = await getAnime(anime, context);
  let folderPath = resolved.path || resolved.url;
  if (!folderPath) throw new Error("AnimeZeY getEpisodes requires anime.path");

  // The search API returns a drive id but no path, and our stored path may point
  // to the wrong root (0:/Animes/ vs where the release actually lives). Resolve
  // the real path from the id via the worker's id2path endpoint when we have one.
  const folderId =
    resolved.gdriveId || resolved?.raw?.gdriveId || resolved?.raw?.raw?.id;
  if (folderId) {
    const realPath = await id2path(folderId);
    if (realPath) {
      // id2path returns a leading-slash path ("/0:/..."); strip it so
      // `${BASE_URL}/${path}` doesn't produce a broken "//0:" double slash.
      const trimmed = realPath.replace(/^\/+/, "");
      const withSlash = trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
      folderPath = encodePathSegments(withSlash);
    }
  }
  const allFiles = await listAllPages(folderPath, 2);
  const directories = [];
  const videos = [];

  for (const item of allFiles) {
    if (isFolder(item)) {
      directories.push(item);
    } else if (isVideoFile(item)) {
      videos.push(item);
    }
  }

  const directoryEpisodes = directories
    .sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }))
    .map((item, index) => ({
      id: `dir:${buildFolderPath(folderPath, item.name)}`,
      number: index + 1,
      title: item.name,
      url: buildFolderPath(folderPath, item.name),
      path: buildFolderPath(folderPath, item.name),
      isDirectory: true,
      gdriveId: item.id,
      raw: { ...item, gdriveId: item.id, path: buildFolderPath(folderPath, item.name), isDirectory: true, type: "directory" },
    }));

  const videoEpisodes = videos.length > 0
    ? videos
      .sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }))
      .map((item, index) => {
        const tagged = seasonEpisodeFromName(item.name);
        const number = tagged ? Number(tagged[2]) : episodeNumberFromName(item.name, index + 1);
        return {
          id: item.id || item.name,
          number,
          season: tagged ? Number(tagged[1]) : undefined,
          title: titleFromPath(item.name) || `Episodio ${number}`,
          url: item.link ? `${BASE_URL}${item.link}` : buildFolderPath(folderPath, item.name),
          path: `${folderPath}${encodeURIComponent(item.name)}`,
          raw: { ...item, isDirectory: false, type: "file" },
        };
      })
      .sort((a, b) => a.number - b.number || a.title.localeCompare(b.title, undefined, { numeric: true }))
    : [];

  if (directoryEpisodes.length > 0 || videoEpisodes.length > 0) {
    return [...directoryEpisodes, ...renumberIfAbsolute(videoEpisodes)];
  }

  // Deep scan: walk into subdirectories
  const nestedVideos = await gatherVideos(folderPath, 0, { dirs: 0, videos: [] });
  if (nestedVideos.length === 0) throw new Error(`No AnimeZeY videos found under '${folderPath}'`);

  const episodes = nestedVideos
    .sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }))
    .map((item, index) => {
      const tagged = seasonEpisodeFromName(item.name);
      const number = tagged ? Number(tagged[2]) : episodeNumberFromName(item.name, index + 1);
      return {
        id: item.id || item.name,
        number,
        season: tagged ? Number(tagged[1]) : undefined,
        title: titleFromPath(item.name) || `Episodio ${number}`,
        url: item.downloadUrl || item.path,
        path: item.path,
        raw: { ...item, isDirectory: false, type: "file" },
      };
    })
    .sort((a, b) => a.number - b.number || a.title.localeCompare(b.title, undefined, { numeric: true }));

  return renumberIfAbsolute(episodes);
}

async function gatherVideos(folderPath, depth, state) {
  if (depth > MAX_DEPTH || state.dirs > MAX_DIRECTORIES || state.videos.length >= MAX_VIDEOS) return state.videos;
  state.dirs += 1;

  const allFiles = await listAllPages(folderPath, 1);

  for (const item of allFiles) {
    if (isFolder(item)) {
      const childFolder = buildFolderPath(folderPath, item.name);
      await gatherVideos(childFolder, depth + 1, state);
      if (state.videos.length > 0) return state.videos;
    } else if (isVideoFile(item)) {
      state.videos.push({
        ...item,
        path: `${folderPath}${encodeURIComponent(item.name)}`,
        downloadUrl: item.link ? `${BASE_URL}${item.link}` : null,
      });
      if (state.videos.length >= MAX_VIDEOS) return state.videos;
    }
  }

  return state.videos;
}

function seasonEpisodeFromName(name) {
  return String(name || "").match(/\bs(\d{1,3})[ ._-]*e(\d{1,4}(?:\.\d+)?)(?!\d)/i);
}

function episodeNumberFromName(name, fallback) {
  const clean = String(name || "")
    .replace(VIDEO_EXTENSIONS, "")
    .replace(/\[[^\]]*]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b\d{3,4}x\d{3,4}\b/gi, " ")
    .replace(/\b(?:h\.?264|h\.?265|x264|x265|aac|hevc|avc|web-dl|bluray|bdrip|uncut)\b/gi, " ")
    .replace(/\b(?:season|temporada|s)\s*\d+\b/gi, " ")
    .replace(/(?<!\d)\.|\.(?!\d)|[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const explicit = clean.match(/(?:^|\s)(?:ep|epis[oó]dio|episode)\s*0*(\d{1,4}(?:\.\d+)?)(?=\s|$)/i);
  if (explicit) return Number(explicit[1]);

  const numbers = [...clean.matchAll(/(?:^|\s)0*(\d{1,4}(?:\.\d+)?)(?=\s|$)/g)]
    .map((m) => Number(m[1]))
    .filter((v) => v > 0 && v < 2000);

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

// ---------------------------------------------------------------------------
// getStreams - builds the download URL for a video file
// ---------------------------------------------------------------------------

async function getStreams(episode, context) {
  context = context || {};

  // If it's a directory, reject
  if (episode?.isDirectory === true || episode?.raw?.isDirectory === true || episode?.raw?.type === "directory") {
    throw new Error("AnimeZeY getStreams received a directory. Open it with getEpisodes() first.");
  }

  // Check if the url is already a direct download link
  const url = episode?.url || "";
  if (url.includes("/download.aspx?")) {
    const fullUrl = url.startsWith("http") ? url : `${BASE_URL}${url}`;
    const name = episode?.raw?.name || episode?.title || "";
    return [buildStream(fullUrl, name)];
  }

  // If raw.link exists, use it
  if (episode?.raw?.link) {
    const downloadUrl = episode.raw.link.startsWith("http") ? episode.raw.link : `${BASE_URL}${episode.raw.link}`;
    const name = episode?.raw?.name || episode?.title || "";
    return [buildStream(downloadUrl, name)];
  }

  // Fallback: re-list the parent folder to get a fresh download link
  const folderPath = episode?.raw?.folderPath || episode?.path || "";
  if (folderPath && !folderPath.includes("/download.aspx")) {
    const parent = folderPath.replace(/[^/]+$/, "");
    const targetName = decodeName(folderPath.split("/").pop() || "");
    if (parent && targetName) {
      try {
        const files = await listAllPages(parent, 1);
        const match = files.find((f) => f.name === targetName || decodeName(f.name) === targetName);
        if (match?.link) {
          return [buildStream(`${BASE_URL}${match.link}`, match.name)];
        }
      } catch (error) {
        console.error("[animezey] failed to resolve stream from folder:", error?.message || error);
      }
    }
  }

  throw new Error(`AnimeZeY: could not find download link for episode '${episode?.title || url}'`);
}

function buildStream(downloadUrl, name) {
  const ext = extname(name).replace(".", "").toUpperCase() || "Auto";
  const subtitleMode = subtitleModeFor(name);
  return {
    id: name || downloadUrl,
    url: downloadUrl,
    quality: ext,
    resolution: ext,
    title: decodeName(name) || decodeName(fileName(downloadUrl)),
    streamType: "proxy",
    headers: {
      accept: "*/*",
      origin: BASE_URL,
      referer: `${BASE_URL}/`,
    },
    raw: {
      contentType: contentTypeFor(name || downloadUrl),
      subtitleMode,
    },
  };
}

function subtitleModeFor(name) {
  const lower = String(name || "").toLowerCase();
  if (/\b(hardsub|hard-sub|hardcoded)\b/i.test(lower)) return "hard";
  if (/\b(softsub|soft-sub|soft\s+subs?|multi-sub|multisub)\b/i.test(lower)) return "soft";
  // When the filename gives no hint (common for opaque download URLs), let the
  // backend probe the container instead of assuming hardsubs.
  return "auto";
}

function contentTypeFor(name) {
  const ext = extname(name).toLowerCase();
  if (ext === ".mp4" || ext === ".m4v") return "video/mp4";
  if (ext === ".webm") return "video/webm";
  if (ext === ".mkv") return "video/x-matroska";
  return "application/octet-stream";
}

export default {
  id: "animezey",
  name: "AnimeZeY",
  version: "1.0.1",
  hasImages: false,
  hasAuth: false,
  search,
  getAnime,
  getEpisodes,
  getStreams,
};
