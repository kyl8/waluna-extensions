const API_BASE = "https://nuvem.twicestans.moe";
const SUPABASE_URL = "https://auth.twicestans.moe";
const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiIsImlzcyI6InN1cGFiYXNlIiwiaWF0IjoxNzkxNzMwNDI5LCJleHAiOjE5NDk0MTA0Mjl9.vVKdnGvA4q4lZyZlLzQeO7qjc3J8kUlfnEke495fgjU";
const ROOT_PATH = "Desenhos/Séries";
const VIDEO_RE = /\.(mkv|mp4|avi|ts|webm|m4v|mov|flv|wmv)$/i;
const MAX_RESULTS = 25;
const MAX_WALK_DIRECTORIES = 48;
const TMDB_API = "https://api.themoviedb.org/3";
const TMDB_IMAGE = "https://image.tmdb.org/t/p/original";

function authHeaders(context) {
  const headers = { accept: "*/*", "user-agent": "Mozilla/5.0 Waluna/1.0" };
  const cookie = context?.auth?.hasAuth ? context.auth.getCookieHeader() : "";
  const bearer = context?.auth?.hasAuth ? context.auth.getBearerToken() : "";
  if (cookie) headers.cookie = cookie;
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  return headers;
}

async function apiJson(path, context, retryAuth = true) {
  const headers = authHeaders(context);
  if (context?.auth?.hasAuth && !headers.cookie && !headers.authorization) {
    throw new Error("AUTH_REQUIRED: Conecte sua conta Twicestans via Discord.");
  }
  let response = await fetch(`${API_BASE}${path}`, { headers, timeoutMs: 12000 });
  if ((response.status === 401 || response.status === 403) && retryAuth) {
    const refreshed =
      typeof context?.auth?.refreshSession === "function"
        ? Boolean(context.auth.refreshSession())
        : false;
    if (refreshed) {
      response = await fetch(`${API_BASE}${path}`, {
        headers: authHeaders(context),
        timeoutMs: 12000,
      });
    }
  }
  const body = await response.text();
  if (response.status === 401 || response.status === 403) {
    throw new Error(`AUTH_REQUIRED: Sessão Twicestans expirada ou recusada (HTTP ${response.status}).`);
  }
  if (!response.ok) throw new Error(`Twicestans Cartoons HTTP ${response.status}: ${body.slice(0, 180)}`);
  return body ? JSON.parse(body) : {};
}

function items(payload) {
  if (Array.isArray(payload)) return payload;
  for (const key of ["results", "data", "files", "items"]) if (Array.isArray(payload?.[key])) return payload[key];
  return [];
}

function value(object, keys) {
  for (const key of keys) {
    const found = object?.[key];
    if (typeof found === "string" && found.trim()) return found.trim();
  }
  return "";
}

function pathOf(parent, item) {
  const existing = value(item, ["path", "filename", "file", "remotePath", "fullPath"]);
  if (existing) return normalizePath(existing);
  return normalizePath(`${parent}/${value(item, ["name", "basename", "title"])}`);
}

function normalizePath(input) {
  return String(input || "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
}

function isDirectory(item) {
  const type = String(item?.type || item?.kind || "").toLowerCase();
  return item?.is_directory === true || item?.isDirectory === true || type === "directory" || type === "folder";
}

function cleanTitle(input) {
  const name = normalizePath(input).split("/").pop() || "";
  return decodeURIComponent(name).replace(VIDEO_RE, "").replace(/\[[^\]]*]/g, " ").replace(/\([^)]*\)/g, " ").replace(/\b(?:19|20)\d{2}\b/g, " ").replace(/\b(?:temporada|season)\s*\d+\b/gi, " ").replace(/[._-]+/g, " ").replace(/\s+/g, " ").trim();
}

function loose(input) {
  return String(input || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function tmdbImage(path) {
  return path ? `${TMDB_IMAGE}${path}` : undefined;
}

function tmdbSeasonName(season) {
  const number = Number(season?.season_number);
  const name = String(season?.name || "").trim();
  if (/^(?:livro|book)\b/i.test(name)) return `Livro ${number}`;
  return name || `Temporada ${number}`;
}

async function tmdbJson(path, params, context) {
  const key = String(context?.extra?.tmdbApiKey || "").trim();
  if (!key) return null;
  const query = { ...(params || {}) };
  const headers = { accept: "application/json" };
  if (key.startsWith("eyJ")) headers.authorization = `Bearer ${key}`;
  else query.api_key = key;
  const queryString = Object.entries(query).map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`).join("&");
  const response = await fetch(`${TMDB_API}${path}?${queryString}`, { headers, timeoutMs: 45000 });
  if (!response.ok) throw new Error(`TMDB HTTP ${response.status}`);
  return response.json();
}

async function fanartJson(tvdbId, context) {
  const key = String(context?.extra?.fanartTvApiKey || "").trim();
  if (!key || !tvdbId) return null;
  const response = await fetch(`https://webservice.fanart.tv/v3/tv/${encodeURIComponent(String(tvdbId))}?api_key=${encodeURIComponent(key)}`, { headers: { accept: "application/json" }, timeoutMs: 25000 });
  if (!response.ok) throw new Error(`Fanart.tv HTTP ${response.status}`);
  return response.json();
}

function preferredFanart(items) {
  if (!Array.isArray(items)) return null;
  return items.find((item) => item.lang === "pt") || items.find((item) => item.lang === "en") || items[0] || null;
}

function tmdbScore(title, candidate) {
  const expected = new Set(loose(title).split(" ").filter(Boolean));
  return Math.max(...[candidate?.name, candidate?.original_name].filter(Boolean).map((name) => {
    const actual = new Set(loose(name).split(" ").filter(Boolean));
    const shared = [...expected].filter((token) => actual.has(token)).length;
    return shared / Math.max(expected.size, actual.size, 1);
  }), 0);
}

async function searchTmdb(query, context) {
  const payload = await tmdbJson("/search/tv", { query, language: "pt-BR", include_adult: "false" }, context);
  return Array.isArray(payload?.results) ? payload.results : [];
}

function bestTmdb(title, candidates) {
  const match = candidates.map((candidate) => ({ candidate, score: tmdbScore(title, candidate) })).sort((a, b) => b.score - a.score)[0];
  return match?.score >= 0.45 ? match.candidate : null;
}

function matches(title, query) {
  const candidate = loose(title);
  const tokens = loose(query).split(" ").filter((token) => token.length > 1);
  return tokens.length > 0 && tokens.every((token) => candidate.includes(token));
}

function isFranchise(title) {
  return /\bfranquia\b/i.test(loose(title));
}

async function listFiles(path, context) {
  return items(await apiJson(`/api/files?path=${encodeURIComponent(path)}`, context));
}

async function search(query, context) {
  const folders = (await listFiles(ROOT_PATH, context)).filter(isDirectory);
  const searchTerms = [query, ...(context?.titles || []), ...(context?.aliases || [])].filter(Boolean);
  let tmdbResults = [];
  try { tmdbResults = await searchTmdb(query, context); } catch (error) { console.warn("[anitsu-cartoons] TMDB search failed", error); }
  const rootMatches = folders.map((item) => {
    const path = pathOf(ROOT_PATH, item);
    const folderTitle = value(item, ["name", "basename", "title"]) || cleanTitle(path);
    return { item, path, folderTitle };
  }).filter((entry) => searchTerms.some((term) => matches(entry.folderTitle, term)));
  const expanded = [];
  for (const entry of rootMatches) {
    if (!isFranchise(entry.folderTitle)) {
      expanded.push(entry);
      continue;
    }
    const children = (await listFiles(entry.path, context)).filter(isDirectory);
    for (const child of children) {
      const path = pathOf(entry.path, child);
      const folderTitle = value(child, ["name", "basename", "title"]) || cleanTitle(path);
      if (searchTerms.some((term) => matches(folderTitle, term)) || matches(entry.folderTitle, query)) {
        expanded.push({ item: child, path, folderTitle, franchiseTitle: entry.folderTitle });
      }
    }
  }
  return expanded.map(({ item, path, folderTitle, franchiseTitle }) => {
    const tmdb = bestTmdb(folderTitle, tmdbResults);
    return { id: path, title: tmdb?.name || folderTitle, url: path, poster: tmdbImage(tmdb?.poster_path), year: Number(tmdb?.first_air_date?.slice(0, 4)) || undefined, aliases: [folderTitle, franchiseTitle, tmdb?.original_name].filter(Boolean), raw: { ...item, path, folderTitle, franchiseTitle, contentType: "cartoon", isDirectory: true, type: "directory", tmdbSearch: tmdb } };
  }).slice(0, MAX_RESULTS);
}

async function getInfo(result, context) {
  const wrappedRaw = result?.raw && typeof result.raw === "object" ? result.raw : result || {};
  const providerRaw = wrappedRaw?.raw && typeof wrappedRaw.raw === "object" ? wrappedRaw.raw : {};
  const raw = { ...wrappedRaw, ...providerRaw };
  const path = normalizePath(raw.path || result?.url || result?.id);
  const folderTitle = raw.folderTitle || result?.title || cleanTitle(path);
  const cleanFolderTitle = cleanTitle(folderTitle) || folderTitle;
  let tmdb = raw.tmdbSearch || null;
  try {
    if (!tmdb) tmdb = bestTmdb(cleanFolderTitle, await searchTmdb(cleanFolderTitle, context));
    if (tmdb?.id) tmdb = await tmdbJson(`/tv/${tmdb.id}`, { language: "pt-BR", append_to_response: "images,external_ids,content_ratings,credits", include_image_language: "pt,en,null" }, context) || tmdb;
  } catch (error) { console.warn("[anitsu-cartoons] TMDB details failed", error); }
  const logos = Array.isArray(tmdb?.images?.logos) ? tmdb.images.logos : [];
  const tmdbLogo = logos.find((item) => item.iso_639_1 === "pt") || logos.find((item) => item.iso_639_1 === "en") || logos[0];
  let fanart = null;
  try { fanart = await fanartJson(tmdb?.external_ids?.tvdb_id, context); } catch (error) { console.warn("[anitsu-cartoons] Fanart.tv fallback failed", error); }
  const fanartLogo = preferredFanart([...(fanart?.clearlogo || []), ...(fanart?.hdtvlogo || [])]);
  const fanartBackground = preferredFanart(fanart?.showbackground);
  const studios = [...new Set([...(tmdb?.production_companies || []).map((item) => item.name), ...(tmdb?.networks || []).map((item) => item.name)].filter(Boolean))];
  const cast = (tmdb?.credits?.cast || []).slice(0, 24).map((person) => ({ id: person.id, name: person.name, role: person.character || "Cast", image: tmdbImage(person.profile_path) }));
  const staff = [...(tmdb?.credits?.crew || []), ...(tmdb?.created_by || []).map((person) => ({ ...person, job: "Creator" }))]
    .filter((person) => ["Creator", "Director", "Series Director", "Executive Producer", "Producer", "Writer", "Screenplay"].includes(person.job))
    .filter((person, index, all) => all.findIndex((candidate) => candidate.id === person.id && candidate.job === person.job) === index)
    .slice(0, 20)
    .map((person) => ({ id: person.id, name: person.name, role: person.job || person.department || "Crew", image: tmdbImage(person.profile_path) }));
  const seasons = (tmdb?.seasons || [])
    .filter((season) => Number(season?.season_number) > 0)
    .map((season) => ({
      number: Number(season.season_number),
      name: tmdbSeasonName(season),
      episodesCount: Number(season.episode_count) || undefined,
      poster: tmdbImage(season.poster_path),
    }));
  return {
    id: `anitsu-cartoons:${encodeURIComponent(path)}`,
    externalId: path,
    title: tmdb?.name || cleanFolderTitle,
    originalTitle: tmdb?.original_name,
    type: "cartoon",
    poster: tmdbImage(tmdb?.poster_path) || result?.poster,
    banner: tmdbImage(tmdb?.backdrop_path) || fanartBackground?.url || result?.poster,
    logo: fanartLogo?.url || tmdbImage(tmdbLogo?.file_path),
    description: tmdb?.overview || "",
    year: Number(tmdb?.first_air_date?.slice(0, 4)) || result?.year,
    status: tmdb?.status,
    duration: tmdb?.episode_run_time?.[0] ? `${tmdb.episode_run_time[0]}m` : undefined,
    genres: Array.isArray(tmdb?.genres) ? tmdb.genres.map((genre) => genre.name) : [],
    episodesCount: tmdb?.number_of_episodes,
    studios,
    producers: (tmdb?.production_companies || []).map((item) => item.name).filter(Boolean),
    creators: (tmdb?.created_by || []).map((item) => item.name).filter(Boolean),
    networks: (tmdb?.networks || []).map((item) => item.name).filter(Boolean),
    cast,
    staff,
    seasons,
    country: tmdb?.origin_country?.[0] || tmdb?.production_countries?.[0]?.iso_3166_1,
    sourceId: "anitsu-cartoons",
    sourceName: "Twicestans Desenhos",
    isExternal: true,
    searchAliases: [...new Set([folderTitle, raw.franchiseTitle, tmdb?.name, tmdb?.original_name, ...(result?.aliases || [])].filter(Boolean))],
    raw: { ...raw, path, folderTitle, tmdb },
  };
}

async function getAnime(item, context) {
  const path = normalizePath(item?.path || item?.url || item?.id || item?.raw?.path);
  if (path.startsWith(`${ROOT_PATH}/`)) return { ...item, id: path, path, title: item?.title || cleanTitle(path) };
  const [found] = await search(item?.title || context?.titles?.[0] || "", context);
  if (!found) throw new Error("Desenho não encontrado na pasta da Twicestans");
  return found;
}

function seasonFromPath(path) {
  const match = String(path).match(/(?:temporada|season|s)\s*0*(\d{1,2})/i);
  return match ? Number(match[1]) : 1;
}

function episodeFromPath(path, fallback) {
  const name = normalizePath(path).split("/").pop().replace(VIDEO_RE, "");
  const explicit = name.match(/(?:^|[^a-z])(?:ep(?:is[oó]dio)?|episode|e)\s*0*(\d{1,4})/i);
  if (explicit) return Number(explicit[1]);
  const seasonEpisode = name.match(/s\s*\d{1,2}\s*e\s*0*(\d{1,4})/i);
  if (seasonEpisode) return Number(seasonEpisode[1]);
  const numbers = [...name.matchAll(/(?:^|[^\d])0*(\d{1,4})(?=[^\d]|$)/g)].map((match) => Number(match[1])).filter((number) => number > 0 && number < 2000);
  return numbers.at(-1) || fallback;
}

async function collectVideos(rootPath, context) {
  const output = [];
  const queue = [{ path: rootPath, depth: 0 }];
  let directories = 0;
  while (queue.length > 0 && directories < MAX_WALK_DIRECTORIES && output.length < 800) {
    const batch = queue.splice(0, 4);
    directories += batch.length;
    const listings = await Promise.all(batch.map(async (entry) => ({ entry, files: await listFiles(entry.path, context) })));
    for (const { entry, files } of listings) {
      for (const item of files) {
        const child = pathOf(entry.path, item);
        if (isDirectory(item) && entry.depth < 4) queue.push({ path: child, depth: entry.depth + 1 });
        else if (VIDEO_RE.test(child)) output.push({ path: child, raw: item });
      }
    }
  }
  return output;
}

function browseMetadata(anime) {
  const raw = anime?.raw && typeof anime.raw === "object" ? anime.raw : {};
  const nestedRaw = raw?.raw && typeof raw.raw === "object" ? raw.raw : {};
  const tmdb = anime?.tmdb || raw?.tmdb || nestedRaw?.tmdb || {};
  const tmdbId = Number(anime?.tmdbId || raw?.tmdbId || nestedRaw?.tmdbId || tmdb?.id) || undefined;
  return { tmdbId };
}

async function browseEpisodes(path, context, metadata = {}) {
  const entries = await listFiles(path, context);
  const currentSeason = seasonFromPath(path);
  const hasVideos = entries.some((item) => !isDirectory(item) && VIDEO_RE.test(pathOf(path, item)));
  const tmdbEpisodes = new Map();
  if (hasVideos && metadata.tmdbId) {
    try {
      const payload = await tmdbJson(`/tv/${metadata.tmdbId}/season/${currentSeason}`, { language: "pt-BR" }, context);
      for (const episode of payload?.episodes || []) tmdbEpisodes.set(Number(episode.episode_number), episode);
    } catch (error) { console.warn(`[anitsu-cartoons] TMDB browse season ${currentSeason} failed`, error); }
  }
  return entries.flatMap((item, index) => {
    const child = pathOf(path, item);
    const directory = isDirectory(item);
    if (!directory && !VIDEO_RE.test(child)) return [];
    const number = directory ? index + 1 : episodeFromPath(child, index + 1);
    const episodeMetadata = directory ? null : tmdbEpisodes.get(number);
    return [{
      id: child,
      externalId: child,
      number,
      season: directory ? seasonFromPath(child) : currentSeason,
      seasonNumber: directory ? seasonFromPath(child) : currentSeason,
      title: episodeMetadata?.name || value(item, ["name", "basename", "title"]) || cleanTitle(child),
      poster: tmdbImage(episodeMetadata?.still_path),
      description: episodeMetadata?.overview || "",
      airDate: episodeMetadata?.air_date,
      duration: episodeMetadata?.runtime ? `${episodeMetadata.runtime}m` : undefined,
      path: child,
      url: child,
      isDirectory: directory,
      tmdbId: metadata.tmdbId,
      raw: {
        ...item,
        path: child,
        tmdbId: metadata.tmdbId,
        seasonNumber: directory ? seasonFromPath(child) : currentSeason,
        poster: tmdbImage(episodeMetadata?.still_path),
        description: episodeMetadata?.overview || "",
        duration: episodeMetadata?.runtime ? `${episodeMetadata.runtime}m` : undefined,
        tmdb: episodeMetadata || undefined,
        isDirectory: directory,
        is_directory: directory,
        type: directory ? "directory" : "file",
      },
    }];
  });
}

async function getEpisodes(anime, context) {
  if (context?.extra?.browseMode === true) {
    const selected = anime?.walunaBrowseSelection === true || anime?.raw?.walunaBrowseSelection === true;
    const selectedPath = normalizePath(anime?.path || anime?.url || anime?.id || anime?.raw?.path);
    const initialPath = selectedPath.startsWith(`${ROOT_PATH}/`) ? selectedPath : ROOT_PATH;
    return browseEpisodes(selected && selectedPath ? selectedPath : initialPath, context, browseMetadata(anime));
  }

  const resolved = await getAnime(anime, context);
  const videos = await collectVideos(resolved.path, context);
  const episodes = videos.map((video, index) => {
    const season = seasonFromPath(video.path);
    const number = episodeFromPath(video.path, index + 1);
    return { id: video.path, externalId: video.path, number, season, seasonNumber: season, title: cleanTitle(video.path) || `Episódio ${number}`, path: video.path, url: video.path, raw: { ...video.raw, path: video.path, seasonNumber: season, isDirectory: false, type: "file" } };
  }).sort((a, b) => a.season - b.season || a.number - b.number || a.path.localeCompare(b.path, "pt-BR", { numeric: true }));
  const tmdb = anime?.tmdb || anime?.raw?.tmdb;
  if (!tmdb?.id || !context?.extra?.tmdbApiKey) return episodes;
  const metadata = new Map();
  for (const season of [...new Set(episodes.map((episode) => episode.season))]) {
    try {
      const payload = await tmdbJson(`/tv/${tmdb.id}/season/${season}`, { language: "pt-BR" }, context);
      for (const episode of payload?.episodes || []) metadata.set(`${season}:${episode.episode_number}`, episode);
    } catch (error) { console.warn(`[anitsu-cartoons] TMDB season ${season} failed`, error); }
  }
  return episodes.map((episode) => {
    const meta = metadata.get(`${episode.season}:${episode.number}`);
    if (!meta) return episode;
    return { ...episode, title: meta.name || episode.title, poster: tmdbImage(meta.still_path), airDate: meta.air_date, description: meta.overview, duration: meta.runtime ? `${meta.runtime}m` : undefined, raw: { ...episode.raw, tmdb: meta } };
  });
}

async function getStreams(episode, context) {
  const path = normalizePath(episode?.path || episode?.url || episode?.id || episode?.raw?.path);
  if (!VIDEO_RE.test(path)) throw new Error("O episódio selecionado não é um arquivo de vídeo");
  await apiJson(`/api/files?path=${encodeURIComponent(ROOT_PATH)}`, context, true);
  const extension = (path.match(/\.([^.]+)$/)?.[1] || "auto").toUpperCase();
  return [{ id: path, url: `${API_BASE}/api/download?path=${encodeURIComponent(path)}`, quality: extension, resolution: extension, title: normalizePath(path).split("/").pop(), streamType: "proxy", headers: authHeaders(context), raw: { remotePath: path, contentType: extension === "MP4" ? "video/mp4" : "application/octet-stream", subtitleMode: extension === "MKV" ? "probe" : "hard" } }];
}

async function testAuth(context) {
  const found = await listFiles(ROOT_PATH, context);
  return { ok: true, count: found.length };
}

export default {
  id: "anitsu-cartoons",
  name: "Twicestans Desenhos",
  iconUrl: "https://nuvem.twicestans.moe/favicon.ico",
  version: "1.0.9",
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
    testUrl: `${API_BASE}/api/files?path=${encodeURIComponent(ROOT_PATH)}`,
  },
  search,
  getInfo,
  getAnime,
  getEpisodes,
  getStreams,
  testAuth,
};
