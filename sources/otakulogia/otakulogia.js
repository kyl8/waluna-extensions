const SITE_URL = "https://otakulogia.com";
const ENDPOINT = "https://api.otakulogia.com/graphql";
const API_TIMEOUT_MS = 12000;
const MAX_SEARCH_VARIANTS = 4;

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36";

const GRAPHQL_HEADERS = {
  "content-type": "application/json",
  accept: "application/json, text/plain, */*",
  referer: `${SITE_URL}/`,
  origin: SITE_URL,
  "user-agent": USER_AGENT,
};

const ANIME_FIELDS = "id upstreamCid name slug nameEn year status synopsis posterUrl audioMix hasNewEpisode";
const SEARCH_QUERY = `query SearchAnimes($input: SearchAnimesInput) {
  searchAnimes(input: $input) {
    total offset limit
    items { ${ANIME_FIELDS} }
  }
}`;

const DETAIL_QUERY = `query AnimeCatalogDetail($upstreamCid: Int!, $upstreamTid: Int) {
  animeCatalogDetail(upstreamCid: $upstreamCid, upstreamTid: $upstreamTid) {
    anime { upstreamCid name slug synopsis posterUrl audioMix }
    seasons { upstreamTid name audioType }
    episodes { id upstreamId title slug episodeNumber upstreamTempId videoUrl videoUrlFhd videoUrlSd videoType audioType }
  }
}`;

const WATCH_GATE_QUERY = `query WatchPlayGate($upstreamEpisodeId: Int) {
  requiresVipToWatch(upstreamEpisodeId: $upstreamEpisodeId)
}`;

const SEASON_NUMBER_RE = /(?:temporada|season)\s*(\d+)/i;
const EPISODE_NUMBER_RE = /(?:\bT\s*\d+\s*)?(?:epis[oó]dio|episode|ep)\s*\.?\s*(\d+(?:\.\d+)?)/i;
const EPISODE_PREFIX_RE = /^\s*(?:T\s*\d+\s*)?(?:epis[oó]dio|episode|ep)\s*\.?\s*\d+(?:\.\d+)?\s*[-:–—.]?\s*/i;

async function graphql(operationName, query, variables) {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: GRAPHQL_HEADERS,
    body: JSON.stringify({ operationName, query, variables }),
    timeoutMs: API_TIMEOUT_MS,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Otakulogia HTTP ${response.status}: ${text.slice(0, 200)}`);
  }
  const payload = text ? JSON.parse(text) : {};
  if (Array.isArray(payload?.errors) && payload.errors.length > 0) {
    throw new Error(`Otakulogia GraphQL: ${payload.errors[0]?.message || "erro"}`);
  }
  return payload?.data || {};
}

function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function cleanQuery(value) {
  return String(value || "")
    .replace(/[×✕✖]/g, " x ")
    .replace(/\((?:19|20)\d{2}\)/g, " ")
    .replace(/\b(?:19|20)\d{2}\b/g, " ")
    .replace(/\b(?:tv|serie|série|legendado|dublado)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildSearchQueries(query, context = {}) {
  const seeds = [
    query,
    cleanQuery(query),
    ...(Array.isArray(context?.titles) ? context.titles : []),
    ...(Array.isArray(context?.aliases) ? context.aliases : []),
  ];
  const out = [];
  const seen = new Set();

  for (const seed of seeds) {
    const cleaned = String(seed || "").replace(/\s+/g, " ").trim();
    if (!cleaned) continue;
    const candidates = [cleaned];
    for (const sep of [":", " - ", " – ", " — "]) {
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

function seasonNumber(name) {
  const match = SEASON_NUMBER_RE.exec(String(name || ""));
  return match ? Number(match[1]) || 0 : 0;
}

function audioLabel(value) {
  const upper = String(value || "").trim().toUpperCase();
  if (upper === "DUB" || upper === "DUBLADO") return "dublado";
  if (upper === "LEG" || upper === "SUB" || upper === "LEGENDADO") return "legendado";
  return upper.toLowerCase();
}

function formatAudioLabel(audio) {
  const lower = String(audio || "").toLowerCase();
  if (lower.includes("dublado") && lower.includes("legendado")) return "Dublado & Legendado";
  if (lower.includes("dub")) return "Dublado";
  if (lower.includes("leg")) return "Legendado";
  return "Auto";
}

function validHttpUrl(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (!parsed.hostname) return "";
    return parsed.href;
  } catch {
    return "";
  }
}

function normalizeSearchItem(item) {
  const cid = Number(item?.upstreamCid || 0);
  const title = String(item?.name || "").trim();
  if (cid <= 0 || !title) return null;

  const aliases = [];
  const nameEn = String(item?.nameEn || "").trim();
  if (nameEn && normalizeText(nameEn) !== normalizeText(title)) {
    aliases.push(nameEn);
  }
  const slug = String(item?.slug || "").replace(/^\/+/, "");
  const url = `${SITE_URL}/${slug}`;
  const poster = validHttpUrl(item?.posterUrl) || undefined;
  const audioMix = String(item?.audioMix || "").trim();
  const hasDub = /\bdub/i.test(audioMix);
  const hasLeg = /\bleg|\bmisto/i.test(audioMix);

  return {
    id: String(cid),
    title,
    anime_title: title,
    url,
    href: url,
    poster,
    img_src: poster,
    year: Number(item?.year) > 0 ? Number(item.year) : undefined,
    dubbed: hasDub,
    matchType: hasDub && !hasLeg ? "dubbed" : "main",
    aliases,
    raw: {
      id: String(cid),
      animeId: String(cid),
      upstreamCid: cid,
      url,
      audio: audioMix,
      status: item?.status || undefined,
      description: String(item?.synopsis || "").trim() || undefined,
    },
  };
}

function extractCid(input) {
  if (!input) return 0;
  if (typeof input === "number") return input > 0 ? input : 0;
  if (typeof input === "string") {
    const direct = Number(input.trim());
    return Number.isInteger(direct) && direct > 0 ? direct : 0;
  }
  for (const val of [input.raw?.upstreamCid, input.raw?.animeId, input.raw?.id, input.animeId, input.id]) {
    const n = Number(String(val ?? "").trim());
    if (Number.isInteger(n) && n > 0) return n;
  }
  return 0;
}

function buildGroupedEpisodes(cid, catalog) {
  const seasonMap = new Map();
  for (const season of Array.isArray(catalog?.seasons) ? catalog.seasons : []) {
    seasonMap.set(Number(season?.upstreamTid || 0), seasonNumber(season?.name));
  }

  const groups = new Map();
  for (const item of Array.isArray(catalog?.episodes) ? catalog.episodes : []) {
    const upstreamId = Number(item?.upstreamId || 0);
    if (upstreamId <= 0) continue;

    let localNumber = Number(item?.episodeNumber || 0);
    const titleMatch = EPISODE_NUMBER_RE.exec(String(item?.title || ""));
    if (titleMatch) {
      const parsed = Number(titleMatch[1]);
      if (Number.isFinite(parsed)) localNumber = parsed;
    }

    const seasonNum = seasonMap.get(Number(item?.upstreamTempId || 0)) || 0;
    let cleanTitle = String(item?.title || "").replace(EPISODE_PREFIX_RE, "").trim();
    if (!cleanTitle) cleanTitle = String(item?.title || "").trim() || `Episódio ${localNumber}`;

    let groupKey = `${seasonNum}/${localNumber}`;
    if (localNumber <= 0) groupKey += `/${normalizeText(cleanTitle)}`;

    let group = groups.get(groupKey);
    if (!group) {
      group = {
        id: `${cid}:${seasonNum}:${localNumber}:${normalizeText(cleanTitle)}`,
        animeId: String(cid),
        number: localNumber,
        season: seasonNum,
        title: cleanTitle,
        variants: [],
      };
      groups.set(groupKey, group);
    }

    const candidates = [
      { raw: item.videoUrlFhd, quality: "1080p" },
      { raw: item.videoUrl, quality: "" },
      { raw: item.videoUrlSd, quality: "480p" },
    ];
    for (const candidate of candidates) {
      const mediaUrl = validHttpUrl(candidate.raw);
      if (!mediaUrl) continue;
      const parsed = new URL(mediaUrl);
      const streamType =
        parsed.pathname.toLowerCase().endsWith(".m3u8") ||
        String(item.videoType || "").trim().toLowerCase() === "hls"
          ? "hls"
          : "direct";
      const audio = audioLabel(item.audioType);
      const duplicate = group.variants.some(
        (existing) => existing.upstreamEpisodeId === upstreamId && existing.url === mediaUrl,
      );
      if (!duplicate) {
        group.variants.push({
          upstreamEpisodeId: upstreamId,
          url: mediaUrl,
          streamType,
          audio,
          quality: candidate.quality,
        });
      }
    }
  }

  const episodes = [];
  for (const group of groups.values()) {
    if (group.variants.length === 0) continue;
    const audios = [];
    const seenAudio = new Set();
    for (const variant of group.variants) {
      if (variant.audio && !seenAudio.has(variant.audio)) {
        seenAudio.add(variant.audio);
        audios.push(variant.audio);
      }
    }
    const audioStr = audios.join(" & ");
    const variantsJson = JSON.stringify(group.variants);

    episodes.push({
      id: group.id,
      number: group.number,
      season: group.season > 0 ? group.season : undefined,
      title: group.title,
      url: variantsJson,
      raw: {
        id: group.id,
        animeId: group.animeId,
        season: group.season > 0 ? group.season : undefined,
        number: group.number,
        audio: audioStr,
        variants: group.variants,
      },
    });
  }

  episodes.sort((a, b) => {
    const sa = a.season || 0;
    const sb = b.season || 0;
    if (sa !== sb) {
      if (sa === 0) return 1;
      if (sb === 0) return -1;
      return sa - sb;
    }
    if (a.number !== b.number) {
      if (a.number === 0) return 1;
      if (b.number === 0) return -1;
      return a.number - b.number;
    }
    return normalizeText(a.title).localeCompare(normalizeText(b.title));
  });

  if (episodes.length === 0) {
    throw new Error("Nenhum episódio reproduzível encontrado na Otakulogia.");
  }
  return episodes;
}

function qualityRank(quality) {
  const m = /(\d{3,4})p/i.exec(String(quality || ""));
  return m ? Number(m[1]) : 500;
}

function orderStreams(streams, audioPreference) {
  const pref = String(audioPreference || "auto").toLowerCase();
  const wantDub = pref === "dub" || pref === "dublado";
  return [...streams].sort((left, right) => {
    const leftDub = String(left?.audio || "").toLowerCase().includes("dub");
    const rightDub = String(right?.audio || "").toLowerCase().includes("dub");
    if (leftDub !== rightDub) {
      return wantDub ? (leftDub ? -1 : 1) : leftDub ? 1 : -1;
    }
    return qualityRank(right.quality) - qualityRank(left.quality);
  });
}

async function resolveVariants(episode) {
  if (Array.isArray(episode?.raw?.variants) && episode.raw.variants.length > 0) {
    return episode.raw.variants;
  }
  if (typeof episode?.url === "string" && episode.url.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(episode.url);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
    }
  }
  const idParts = String(episode?.id || "").split(":");
  const cid = Number(idParts[0] || 0);
  if (cid > 0) {
    const data = await graphql("AnimeCatalogDetail", DETAIL_QUERY, { upstreamCid: cid });
    const eps = buildGroupedEpisodes(cid, data?.animeCatalogDetail || {});
    const found = eps.find((item) => item.id === episode.id);
    if (found?.raw?.variants) return found.raw.variants;
  }
  throw new Error("Dados de reprodução Otakulogia inválidos.");
}

async function loadDetails(anime) {
  const cid = extractCid(anime);
  if (cid <= 0) {
    throw new Error("Identificador de anime Otakulogia inválido.");
  }
  const data = await graphql("AnimeCatalogDetail", DETAIL_QUERY, { upstreamCid: cid });
  const catalog = data?.animeCatalogDetail;
  if (!catalog) {
    throw new Error("Otakulogia: detalhes não retornados.");
  }
  const episodes = buildGroupedEpisodes(cid, catalog);
  const slug = String(catalog?.anime?.slug || "").replace(/^\/+/, "");
  return {
    ...(typeof anime === "object" && anime ? anime : {}),
    id: String(cid),
    title: catalog?.anime?.name || anime?.title || `Otakulogia #${cid}`,
    url: slug ? `${SITE_URL}/${slug}` : anime?.url || `${SITE_URL}/`,
    poster: validHttpUrl(catalog?.anime?.posterUrl) || anime?.poster || undefined,
    episodes,
  };
}

export default {
  id: "otakulogia",
  name: "Otakulogia",
  version: "1.0.0",
  hasImages: true,

  async search(query, context = {}) {
    const trimmed = String(query || "").trim();
    const queries = trimmed ? buildSearchQueries(trimmed, context) : [""];
    const out = [];
    const seen = new Set();

    for (const term of queries) {
      try {
        const data = await graphql("SearchAnimes", SEARCH_QUERY, {
          input: { query: term, limit: 20, offset: 0 },
        });
        const items = Array.isArray(data?.searchAnimes?.items) ? data.searchAnimes.items : [];
        for (const raw of items) {
          const item = normalizeSearchItem(raw);
          if (!item || seen.has(item.id)) continue;
          seen.add(item.id);
          out.push(item);
        }
        if (out.length > 0) break;
      } catch (error) {
        console.error(`[otakulogia] search failed for "${term}":`, error?.message || error);
      }
    }
    return out;
  },

  async getAnime(item) {
    return loadDetails(item);
  },

  async getEpisodes(anime) {
    const details = await loadDetails(anime);
    return details.episodes;
  },

  async getStreams(episode, context = {}) {
    const variants = await resolveVariants(episode);
    const available = [];
    const seenUrls = new Set();
    let lastError = null;

    for (const variant of variants) {
      const upstreamEpisodeId = Number(variant?.upstreamEpisodeId || 0);
      const mediaUrl = validHttpUrl(variant?.url);
      if (upstreamEpisodeId <= 0 || !mediaUrl || seenUrls.has(mediaUrl)) continue;

      try {
        const gateData = await graphql("WatchPlayGate", WATCH_GATE_QUERY, { upstreamEpisodeId });
        if (gateData?.requiresVipToWatch === true) {
          lastError = new Error("Este episódio exige acesso VIP na Otakulogia.");
          continue;
        }
      } catch (error) {
        lastError = error;
        continue;
      }

      seenUrls.add(mediaUrl);
      available.push({
        upstreamEpisodeId,
        url: mediaUrl,
        streamType: variant.streamType === "hls" ? "hls" : "direct",
        audio: String(variant.audio || "").trim(),
        quality: String(variant.quality || "").trim(),
      });
    }

    if (available.length === 0) {
      throw lastError || new Error("Otakulogia não oferece stream acessível para este episódio.");
    }

    const ordered = orderStreams(available, context?.audioPreference);
    return ordered.map((entry, idx) => {
      const audioName = formatAudioLabel(entry.audio);
      const resolution = entry.quality || "Auto";
      const qualityKey = idx > 0 && resolution === "Auto" ? `${audioName} (Alt)` : resolution;
      return {
        id: `${entry.upstreamEpisodeId}:${resolution}`,
        url: entry.url,
        quality: qualityKey,
        resolution,
        title: `Otakulogia · ${audioName}`,
        streamType: entry.streamType,
        subtitleMode: "hard",
        headers: {
          "user-agent": USER_AGENT,
          referer: `${SITE_URL}/`,
        },
        raw: {
          audio: entry.audio || audioName,
          contentType: entry.streamType === "hls" ? "application/vnd.apple.mpegurl" : "video/mp4",
        },
      };
    });
  },
};
