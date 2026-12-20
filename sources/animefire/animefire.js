// Waluna AnimeFire source v2.0.1
const SITE_URL = "https://animefire.one";
const API_BASE = "https://api.animefire.one";
const API_VERSION = "3";
const MAX_SEARCH_VARIANTS = 4;
const API_TIMEOUT_MS = 10000;
const STREAM_PROBE_TIMEOUT_MS = 4500;
const SEARCH_RETRY_DELAY_MS = 120;

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36";

const API_HEADERS = {
  "user-agent": USER_AGENT,
  accept: "application/json, text/plain, */*",
  "accept-language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
  origin: SITE_URL,
  referer: `${SITE_URL}/`,
};

const MEDIA_HEADERS = {
  "user-agent": USER_AGENT,
  accept: "*/*",
  "accept-language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
  origin: SITE_URL,
  referer: `${SITE_URL}/`,
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildApiUrl(path, queryParams = {}) {
  const params = [];
  for (const [key, value] of Object.entries(queryParams)) {
    if (value != null && String(value).trim() !== "") {
      params.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
    }
  }
  params.push(`v=${encodeURIComponent(API_VERSION)}`);
  const sep = path.includes("?") ? "&" : "?";
  return `${API_BASE}${path}${sep}${params.join("&")}`;
}

async function fetchApiJson(path, queryParams = {}, options = {}) {
  const url = buildApiUrl(path, queryParams);
  let lastError = null;

  for (let attempt = 0; attempt <= 1; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: API_HEADERS,
        timeoutMs: options.timeoutMs ?? API_TIMEOUT_MS,
      });
      const text = await response.text();
      if (!response.ok) {
        if (response.status >= 500 && attempt === 0) {
          await sleep(SEARCH_RETRY_DELAY_MS);
          continue;
        }
        throw new Error(`AnimeFire API HTTP ${response.status} for ${url}`);
      }
      return text ? JSON.parse(text) : {};
    } catch (error) {
      lastError = error;
      if (attempt === 0) await sleep(SEARCH_RETRY_DELAY_MS);
    }
  }

  throw lastError;
}

function cleanQueryForApi(value) {
  return String(value || "")
    .replace(/[Ã—âœ•âœ–]/g, " x ")
    .replace(/\((?:19|20)\d{2}\)/g, " ")
    .replace(/\b(?:19|20)\d{2}\b/g, " ")
    .replace(/\b(?:tv|serie|sÃ©rie|legendado|dublado)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildSearchQueries(query, context = {}) {
  const seeds = [
    query,
    cleanQueryForApi(query),
    ...(Array.isArray(context.titles) ? context.titles : []),
    ...(Array.isArray(context.aliases) ? context.aliases : []),
  ];

  const out = [];
  const seen = new Set();

  for (const rawSeed of seeds) {
    const cleaned = String(rawSeed || "").replace(/\s+/g, " ").trim();
    if (!cleaned) continue;

    const candidates = [cleaned];
    for (const sep of [":", " - ", " â€“ ", " â€” "]) {
      const idx = cleaned.indexOf(sep);
      if (idx > 2) candidates.push(cleaned.slice(0, idx).trim());
    }

    for (const candidate of candidates) {
      const key = candidate.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(candidate);
      if (out.length >= MAX_SEARCH_VARIANTS) return out;
    }
  }

  return out;
}

function normalizeAudioLabel(audio) {
  const value = String(audio || "").trim();
  return value || "";
}

function classifyCandidate(item) {
  const audio = String(item?.audio || "").toLowerCase();
  const title = pickPrimaryTitle(item?.titles, "");
  const lowerTitle = title.toLowerCase();

  if (audio.includes("dublado") && !audio.includes("legendado")) return "dubbed";
  if (/\b(movie|filme)\b/i.test(lowerTitle)) return "movie";
  if (/\b(ova|ona)\b/i.test(lowerTitle)) return "ova";
  if (/\b(special|especial|recap)\b/i.test(lowerTitle)) return "special";

  return "main";
}

function pickPrimaryTitle(titles, fallback = "") {
  if (!titles || typeof titles !== "object") return fallback;
  return (
    String(titles.BR || titles.PT || titles.EN || titles.JP || "").trim() ||
    fallback
  );
}

function yearFromDate(dateValue) {
  const match = /\b((?:19|20)\d{2})\b/.exec(String(dateValue || ""));
  return match ? Number(match[1]) : undefined;
}

function normalizeSearchItem(item) {
  const id = String(item?.id || "").trim();
  if (!id) return null;

  const title = pickPrimaryTitle(item.titles, id);
  const url = `${SITE_URL}/anime/${encodeURIComponent(id)}`;
  const audioLabel = normalizeAudioLabel(item.audio);
  const hasDub = /dublado/i.test(audioLabel);
  const year = yearFromDate(item.published_at);

  return {
    id,
    title,
    anime_title: title,
    url,
    href: url,
    poster: item.poster_src || undefined,
    img_src: item.poster_src || undefined,
    year,
    dubbed: hasDub,
    matchType: classifyCandidate(item),
    raw: {
      id,
      animeId: id,
      url,
      titles: item.titles || {},
      audio: audioLabel,
      status: item.status || undefined,
      published_at: item.published_at || undefined,
    },
  };
}

function extractAnimeIdFromInput(input) {
  if (!input) return "";
  if (typeof input === "string") return extractAnimeIdFromValue(input);

  const candidates = [
    input.raw?.animeId,
    input.raw?.id,
    input.animeId,
    input.id,
    input.url,
    input.href,
    input.path,
  ];

  for (const candidate of candidates) {
    const id = extractAnimeIdFromValue(candidate);
    if (id) return id;
  }

  return "";
}

function extractAnimeIdFromValue(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) return "";

  if (/^[A-Za-z0-9_-]{6,32}$/.test(trimmed)) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    const hostname = parsed.hostname.toLowerCase();
    if (!hostname.includes("animefire.")) return "";

    const directMatch = /^\/anime\/([A-Za-z0-9_-]+)\/?$/i.exec(parsed.pathname);
    if (directMatch) return directMatch[1];
  } catch {
  }

  return "";
}

function extractLegacySlugTitle(input) {
  const rawUrl =
    typeof input === "string"
      ? input
      : input?.url || input?.href || input?.id || input?.raw?.url || "";
  try {
    const parsed = new URL(String(rawUrl));
    const match = /^\/animes\/([^/]+?)(?:-todos-os-episodios)?\/?$/i.exec(parsed.pathname);
    if (match) {
      return match[1].replace(/-/g, " ").replace(/\s+/g, " ").trim();
    }
  } catch {
  }
  return "";
}

async function resolveAnimeId(item) {
  const direct = extractAnimeIdFromInput(item);
  if (direct) return direct;

  const legacyQuery = extractLegacySlugTitle(item);
  if (legacyQuery) {
    const payload = await fetchApiJson("/animes/pesquisar", { q: legacyQuery, page: 1 });
    const rows = Array.isArray(payload?.data) ? payload.data : [];
    const first = rows.find((entry) => entry?.id);
    if (first?.id) return String(first.id);
  }

  throw new Error("AnimeFire could not resolve anime id");
}

function normalizeEpisodesPayload(animeId, payload) {
  const data = payload?.data || payload || {};
  const list = Array.isArray(data.episodes) ? data.episodes : [];
  const seasons = Array.isArray(data.seasons) ? data.seasons : [];
  const seasonFirstMap = new Map();
  for (const s of seasons) {
    const num = Number(s?.number);
    const first = Number(s?.first_episode_number);
    if (Number.isFinite(num) && Number.isFinite(first) && first > 0) {
      seasonFirstMap.set(num, first);
    }
  }

  return list
    .map((ep) => {
      const epId = String(ep?.id || "").trim();
      const rawNum = Number(ep?.number);
      if (!epId || !Number.isFinite(rawNum)) return null;
      const season = Number(ep?.season);
      const cleanSeason = Number.isFinite(season) && season > 0 ? season : undefined;
      const firstEp = cleanSeason ? seasonFirstMap.get(cleanSeason) : undefined;
      const num = firstEp && firstEp > 1 ? firstEp + rawNum - 1 : rawNum;
      const title = String(ep?.title || "").trim() || `EpisÃ³dio ${rawNum}`;

      return {
        id: epId,
        number: num,
        season: cleanSeason,
        title,
        url: `${SITE_URL}/anime/${encodeURIComponent(animeId)}?ep=${encodeURIComponent(epId)}`,
        poster: ep?.still_src || undefined,
        description: ep?.synopsis || undefined,
        raw: {
          id: epId,
          animeId,
          season: cleanSeason,
          seasonNumber: rawNum,
          number: num,
          audio: ep?.audio || undefined,
        },
      };
    })
    .filter(Boolean)
    .sort((a, b) => (a.season || 1) - (b.season || 1) || a.number - b.number);
}

function extractEpisodeIdFromInput(episode) {
  if (!episode) return "";
  if (typeof episode === "string") return extractEpisodeIdValue(episode);

  for (const candidate of [episode.raw?.id, episode.id, episode.url, episode.href]) {
    const parsed = extractEpisodeIdValue(candidate);
    if (parsed) return parsed;
  }

  return "";
}

function extractEpisodeIdValue(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) return "";

  if (/^[A-Za-z0-9_-]{4,64}$/.test(trimmed)) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    const qp = parsed.searchParams.get("ep");
    if (qp && /^[A-Za-z0-9_-]{6,32}$/.test(qp)) {
      return qp;
    }
    const pathMatch = /^\/episodio\/([A-Za-z0-9_-]+)\/?$/i.exec(parsed.pathname);
    if (pathMatch) return pathMatch[1];
  } catch {
  }

  return "";
}

async function resolveEpisodeId(episode) {
  const direct = extractEpisodeIdFromInput(episode);
  if (direct) return direct;

  const rawUrl = String(episode?.url || episode?.href || episode?.raw?.url || "");
  try {
    const parsed = new URL(rawUrl);
    const legacyEp = /^\/animes\/([^/]+)\/(\d+)\/?$/i.exec(parsed.pathname);
    if (legacyEp) {
      const legacyTitle = legacyEp[1].replace(/-/g, " ").trim();
      const targetNum = Number(legacyEp[2]);
      const searchPayload = await fetchApiJson("/animes/pesquisar", { q: legacyTitle, page: 1 });
      const firstId = searchPayload?.data?.[0]?.id;
      if (firstId) {
        const animePayload = await fetchApiJson(`/anime/${encodeURIComponent(firstId)}`);
        const eps = normalizeEpisodesPayload(String(firstId), animePayload);
        const match = eps.find((item) => item.number === targetNum) || eps[0];
        if (match?.id) return match.id;
      }
    }
  } catch {
  }

  throw new Error("AnimeFire getStreams could not resolve episode id");
}

function pickBestQualityLabel(qualities, fallback = "Auto") {
  const list = Array.isArray(qualities) ? qualities.map((q) => String(q).trim()).filter(Boolean) : [];
  if (list.length === 0) return fallback;
  const rank = (label) => {
    const m = /(\d{3,4})p/i.exec(label);
    return m ? Number(m[1]) : 0;
  };
  return [...list].sort((a, b) => rank(b) - rank(a))[0] || fallback;
}

function formatAudioName(audio) {
  const lower = String(audio || "").toLowerCase();
  if (lower.includes("dub")) return "Dublado";
  if (lower.includes("leg")) return "Legendado";
  return "Auto";
}

function orderStreamsByPreference(streams, audioPreference) {
  const pref = String(audioPreference || "auto").toLowerCase();
  const wantDub = pref === "dub" || pref === "dublado";

  return [...streams].sort((left, right) => {
    const leftDub = String(left?.audio || "").toLowerCase().includes("dub");
    const rightDub = String(right?.audio || "").toLowerCase().includes("dub");
    if (leftDub !== rightDub) {
      if (wantDub) return leftDub ? -1 : 1;
      return leftDub ? 1 : -1;
    }
    return 0;
  });
}

async function probeHlsManifest(url) {
  try {
    const response = await fetch(url, {
      headers: MEDIA_HEADERS,
      timeoutMs: STREAM_PROBE_TIMEOUT_MS,
    });
    if (!response.ok) {
      return {
        alive: false,
        definitelyDead: response.status === 404 || response.status === 410,
        status: response.status,
      };
    }
    const text = String(await response.text() || "");
    const valid = text.includes("#EXTM3U");
    return { alive: valid, definitelyDead: false, status: response.status };
  } catch {
    return { alive: false, definitelyDead: false, status: 0 };
  }
}

function buildStreamObject(episodeId, stream, isSecondary) {
  const url = String(stream?.url || "").trim();
  if (!url) return null;

  const audioName = formatAudioName(stream.audio);
  const bestResolution = pickBestQualityLabel(stream.qualities, "Auto");
  // Keep secondary audio stream distinct and free of 1080/720 tokens so the
  // backend quality selector deterministically prefers the requested audio.
  const qualityKey = isSecondary ? `${audioName} (Alt)` : bestResolution;

  return {
    id: `${episodeId}:${String(stream.audio || audioName).toLowerCase()}`,
    url,
    quality: qualityKey,
    resolution: bestResolution,
    title: `AnimeFire Â· ${audioName}`,
    streamType: "hls",
    subtitleMode: "hard",
    headers: MEDIA_HEADERS,
    raw: {
      audio: stream.audio || audioName,
      qualities: Array.isArray(stream.qualities) ? stream.qualities : [],
      chapters: Array.isArray(stream.chapters) ? stream.chapters : [],
      thumbnails: stream.thumbnails || null,
      isMtl: Boolean(stream.is_mtl),
      contentType: "application/vnd.apple.mpegurl",
    },
  };
}

export default {
  id: "animefire",
  name: "AnimeFire",
  version: "2.0.0",
  hasImages: true,

  async search(query, context = {}) {
    const queries = buildSearchQueries(query, context);
    const out = [];
    const seenIds = new Set();

    for (const term of queries) {
      try {
        const payload = await fetchApiJson("/animes/pesquisar", { q: term, page: 1 });
        const rows = Array.isArray(payload?.data) ? payload.data : [];
        for (const row of rows) {
          const item = normalizeSearchItem(row);
          if (!item || seenIds.has(item.id)) continue;
          seenIds.add(item.id);
          out.push(item);
        }
        if (out.length > 0) break;
      } catch (error) {
        console.error(`[animefire] search failed for "${term}":`, error?.message || error);
      }
    }

    return out;
  },

  async getAnime(item) {
    const animeId = await resolveAnimeId(item);
    const payload = await fetchApiJson(`/anime/${encodeURIComponent(animeId)}`);
    const episodes = normalizeEpisodesPayload(animeId, payload);

    return {
      ...(typeof item === "object" && item ? item : {}),
      id: animeId,
      url: `${SITE_URL}/anime/${encodeURIComponent(animeId)}`,
      episodes,
    };
  },

  async getEpisodes(anime) {
    const animeId = await resolveAnimeId(anime);
    const payload = await fetchApiJson(`/anime/${encodeURIComponent(animeId)}`);
    return normalizeEpisodesPayload(animeId, payload);
  },

  async getStreams(episode, context = {}) {
    const episodeId = await resolveEpisodeId(episode);
    const payload = await fetchApiJson(`/episode/${encodeURIComponent(episodeId)}`);
    const data = payload?.data || payload || {};
    const rawStreams = Array.isArray(data.streams) ? data.streams : [];
    const candidates = rawStreams.filter((entry) => entry && !entry.is_offline && entry.url);
    if (candidates.length === 0) {
      throw new Error(
        "EpisÃ³dio offline ou sem streams ativos na AnimeFire no momento. Tente outra fonte.",
      );
    }

    const ordered = orderStreamsByPreference(candidates, context?.audioPreference);

    const verified = [];
    const fallback = [];
    const deadStatuses = [];

    for (const candidate of ordered) {
      const probe = await probeHlsManifest(candidate.url);
      if (probe.alive) {
        verified.push(candidate);
      } else if (!probe.definitelyDead) {
        fallback.push(candidate);
      } else if (probe.status) {
        deadStatuses.push(probe.status);
      }
    }

    const chosen = verified.length > 0 ? verified : fallback;
    if (chosen.length === 0) {
      const statusDetail = deadStatuses.length > 0 ? ` (HTTP ${deadStatuses[0]})` : "";
      throw new Error(
        `Este episÃ³dio estÃ¡ indisponÃ­vel no servidor de vÃ­deo da AnimeFire${statusDetail}. Tente outra fonte ou outro episÃ³dio.`,
      );
    }

    return chosen
      .map((entry, idx) => buildStreamObject(episodeId, entry, idx > 0))
      .filter(Boolean);
  },
};
