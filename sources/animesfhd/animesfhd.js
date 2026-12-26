const SITE_URL = "https://animesfhd.net";
const MAX_SEARCH_VARIANTS = 4;
const API_TIMEOUT_MS = 12000;
const PROBE_TIMEOUT_MS = 6000;

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36";

const BASE_HEADERS = {
  "user-agent": USER_AGENT,
  referer: `${SITE_URL}/`,
  origin: SITE_URL,
};

const API_HEADERS = {
  ...BASE_HEADERS,
  accept: "application/json, text/plain, */*",
  "accept-language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
};

const MEDIA_HEADERS = {
  ...BASE_HEADERS,
  accept: "*/*",
};

const AD_HOSTS = [
  "t.dtscout.com",
  "crwdcntrl.net",
  "doubleclick.net",
  "googlesyndication.com",
  "googleadservices.com",
  "googletagmanager.com",
  "google-analytics.com",
  "adnxs.com",
  "adsrvr.org",
  "taboola.com",
  "outbrain.com",
  "popads.net",
  "popcash.net",
  "waust.at",
  "21wiz.com",
];

function isAdvertisingUrl(raw) {
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
    if (!host) return true;
    return AD_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`));
  } catch {
    return true;
  }
}

function absoluteUrl(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  try {
    const parsed = new URL(value, `${SITE_URL}/`);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (!parsed.hostname || isAdvertisingUrl(parsed.href)) return "";
    return parsed.href;
  } catch {
    return "";
  }
}

function validPositiveId(raw) {
  const value = String(raw ?? "").trim();
  return /^[1-9]\d*$/.test(value);
}

function parseJsonPreservingLargeIds(text) {
  if (!text) return {};
  const safe = String(text).replace(/(:\s*)([1-9]\d{15,})(?=\s*[,}\]])/g, '$1"$2"');
  return JSON.parse(safe);
}

function formatHttpError(status, url) {
  const err = new Error(`AnimesFHD HTTP ${status} for ${url}`);
  err.status = status;
  return err;
}

async function fetchJson(pathOrUrl) {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${SITE_URL}${pathOrUrl}`;
  const response = await fetch(url, {
    headers: API_HEADERS,
    timeoutMs: API_TIMEOUT_MS,
  });
  const text = await response.text();
  if (!response.ok) {
    throw formatHttpError(response.status, url);
  }
  return parseJsonPreservingLargeIds(text);
}

function normalizeAudio(...values) {
  const out = [];
  const seen = new Set();
  for (const raw of values) {
    const clean = String(raw || "").trim().toLowerCase();
    if ((clean === "legendado" || clean === "dublado") && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out.join(" & ");
}

function formatAudioLabel(audio) {
  const lower = String(audio || "").toLowerCase();
  if (lower.includes("dublado") && lower.includes("legendado")) return "Dublado & Legendado";
  if (lower.includes("dub")) return "Dublado";
  if (lower.includes("leg")) return "Legendado";
  return "Auto";
}

function classifyCandidate(series) {
  const audio = normalizeAudio(...(Array.isArray(series?.audios) ? series.audios : []), series?.category);
  const title = String(series?.title || "").toLowerCase();
  if (audio === "dublado") return "dubbed";
  if (series?.category === "filme" || /\b(movie|filme)\b/i.test(title)) return "movie";
  if (/\b(ova|ona)\b/i.test(title)) return "ova";
  if (/\b(special|especial|recap)\b/i.test(title)) return "special";
  return "main";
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

function normalizeSeriesItem(series) {
  const id = String(series?.id ?? "").trim();
  const title = String(series?.title || "").trim();
  if (!validPositiveId(id) || !title) return null;

  const aliases = [];
  const seenTitles = new Set([title]);
  for (const alt of String(series?.alt_titles || "").split(/\r?\n/)) {
    const trimmed = alt.trim();
    if (trimmed && !seenTitles.has(trimmed)) {
      seenTitles.add(trimmed);
      aliases.push(trimmed);
    }
  }

  const audio = normalizeAudio(...(Array.isArray(series?.audios) ? series.audios : []), series?.category);
  const url = `${SITE_URL}/serie/${id}`;
  const poster = absoluteUrl(series?.cover_image) || undefined;
  const banner = absoluteUrl(series?.backdrop_image) || undefined;
  const year = Number(series?.year) > 0 ? Number(series.year) : undefined;

  return {
    id,
    title,
    anime_title: title,
    url,
    href: url,
    poster,
    img_src: poster,
    banner,
    year,
    dubbed: audio.includes("dublado"),
    matchType: classifyCandidate(series),
    aliases,
    raw: {
      id,
      animeId: id,
      url,
      audio,
      status: series?.status || undefined,
      description: series?.description || undefined,
      episodeCount: Number(series?.episode_count) || undefined,
    },
  };
}

function extractSeriesId(input) {
  if (!input) return "";
  if (typeof input === "string") return extractSeriesIdValue(input);
  for (const candidate of [input.raw?.animeId, input.raw?.id, input.animeId, input.id, input.url, input.href]) {
    const parsed = extractSeriesIdValue(candidate);
    if (parsed) return parsed;
  }
  return "";
}

function extractSeriesIdValue(value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  if (validPositiveId(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const m = /^\/serie\/(\d+)\/?$/i.exec(parsed.pathname);
    if (m && validPositiveId(m[1])) return m[1];
  } catch {
  }
  return "";
}

function versionContains(version, targetId) {
  if (String(version?.series_id ?? "").trim() === targetId) return true;
  if (!Array.isArray(version?.series_ids)) return false;
  return version.series_ids.some((copyId) => String(copyId ?? "").trim() === targetId);
}

function planVersions(selectedId, declared) {
  const ids = [selectedId];
  const versions = new Map();
  const ambiguous = new Set();

  for (const version of Array.isArray(declared) ? declared : []) {
    let id = String(version?.series_id ?? "").trim();
    if (!validPositiveId(id)) continue;
    if (versionContains(version, selectedId)) id = selectedId;

    const prev = versions.get(id);
    if (!prev) {
      versions.set(id, version);
      if (id !== selectedId) ids.push(id);
      continue;
    }
    if (
      Number(prev.season || 0) !== Number(version.season || 0) ||
      Number(prev.part || 0) !== Number(version.part || 0) ||
      String(prev.audio || "") !== String(version.audio || "")
    ) {
      ambiguous.add(id);
    }
  }

  const kept = [];
  for (const id of ids) {
    if (ambiguous.has(id)) {
      versions.delete(id);
      if (id !== selectedId) continue;
    }
    kept.push(id);
  }
  return { ids: kept, versions };
}

async function fetchSeriesPage(id, page) {
  const payload = await fetchJson(`/api/series/${encodeURIComponent(id)}?page=${page}&per_page=200`);
  if (String(payload?.series?.id ?? "").trim() !== id || !String(payload?.series?.title || "").trim()) {
    throw new Error("AnimesFHD: identidade da obra não confirmada");
  }
  return payload;
}

async function fetchVersionEpisodes(id, firstPage) {
  let page = firstPage;
  const episodes = [];
  const seen = new Set();
  for (let n = 1; ; n += 1) {
    let added = 0;
    for (const ep of Array.isArray(page?.episodes) ? page.episodes : []) {
      const epId = String(ep?.id ?? "").trim();
      if (validPositiveId(epId) && !seen.has(epId)) {
        seen.add(epId);
        episodes.push(ep);
        added += 1;
      }
    }
    if (!page?.has_more) return { head: firstPage, episodes, missing: false };
    if (added === 0 || n >= 20) {
      throw new Error("AnimesFHD: paginação de episódios incompleta");
    }
    page = await fetchSeriesPage(id, n + 1);
  }
}

function subtitleFormatFromUrl(rawUrl) {
  try {
    const pathname = new URL(rawUrl).pathname.toLowerCase();
    if (pathname.endsWith(".ass") || pathname.endsWith(".ssa")) return "ass";
    if (pathname.endsWith(".srt")) return "srt";
  } catch {
  }
  return "vtt";
}

async function resolveOptionalSubtitle(rawUrl) {
  const target = absoluteUrl(rawUrl);
  if (!target) return "";
  try {
    const response = await fetch(target, {
      headers: { ...MEDIA_HEADERS, Range: "bytes=0-127" },
      timeoutMs: PROBE_TIMEOUT_MS,
    });
    if (!response.ok) return "";
    const text = String(await response.text() || "")
      .replace(/^\uFEFF/, "")
      .trim();
    if (
      text.startsWith("WEBVTT") ||
      text.startsWith("[Script Info]") ||
      /^\d+\r?\n\d{2}:\d{2}:\d{2}[,.]\d{3} -->/.test(text)
    ) {
      return target;
    }
    return "";
  } catch {
    return "";
  }
}

async function detectMediaType(mediaUrl) {
  try {
    const parsed = new URL(mediaUrl);
    if (
      parsed.pathname.toLowerCase().endsWith(".m3u8") ||
      String(parsed.searchParams.get("playlist") || "").toLowerCase().endsWith(".m3u8")
    ) {
      return "hls";
    }
  } catch {
  }

  const response = await fetch(mediaUrl, {
    headers: { ...MEDIA_HEADERS, Range: "bytes=0-511" },
    timeoutMs: PROBE_TIMEOUT_MS,
  });
  if (!response.ok) {
    throw formatHttpError(response.status, mediaUrl);
  }
  const prefix = String(await response.text() || "").trim();
  return prefix.startsWith("#EXTM3U") ? "hls" : "direct";
}

function orderStreamsByPreference(streams, audioPreference) {
  const pref = String(audioPreference || "auto").toLowerCase();
  const wantDub = pref === "dub" || pref === "dublado";
  return [...streams].sort((left, right) => {
    const leftDub = String(left?.audio || "").toLowerCase().includes("dub");
    const rightDub = String(right?.audio || "").toLowerCase().includes("dub");
    if (leftDub !== rightDub) {
      return wantDub ? (leftDub ? -1 : 1) : leftDub ? 1 : -1;
    }
    return 0;
  });
}

function extractEpisodeId(episode) {
  if (!episode) return "";
  if (typeof episode === "string") return extractEpisodeIdValue(episode);
  for (const candidate of [episode.raw?.id, episode.id, episode.url, episode.href]) {
    const parsed = extractEpisodeIdValue(candidate);
    if (parsed) return parsed;
  }
  return "";
}

function extractEpisodeIdValue(value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  if (validPositiveId(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const m = /^\/episod\/(\d+)\/?$/i.exec(parsed.pathname);
    if (m && validPositiveId(m[1])) return m[1];
  } catch {
  }
  return "";
}

async function fetchEpisodePayload(epId) {
  const payload = await fetchJson(`/api/episodes/${encodeURIComponent(epId)}`);
  if (
    String(payload?.episode?.id ?? "").trim() !== epId ||
    !validPositiveId(payload?.episode?.series_id)
  ) {
    throw new Error("AnimesFHD: identidade do episódio não confirmada");
  }
  return payload;
}

async function loadDetails(anime) {
  const selectedId = extractSeriesId(anime);
  if (!validPositiveId(selectedId)) {
    throw new Error("AnimesFHD: identificador de obra inválido");
  }
  const firstPage = await fetchSeriesPage(selectedId, 1);
  const { ids, versions } = planVersions(selectedId, firstPage?.versions);
  if (ids.length > 100) {
    throw new Error("AnimesFHD: limite de versões excedido");
  }

  const versionData = [];
  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i];
    if (i === 0) {
      versionData.push(await fetchVersionEpisodes(id, firstPage));
      continue;
    }
    try {
      const page = await fetchSeriesPage(id, 1);
      versionData.push(await fetchVersionEpisodes(id, page));
    } catch (error) {
      if (error?.status === 404) {
        versionData.push({ missing: true, episodes: [] });
        continue;
      }
      throw error;
    }
  }

  const outEpisodes = [];
  const seenEpisodeIds = new Set();
  const slots = new Map();
  const slotKey = (season, number) => `${season}:${number}`;

  for (let i = 0; i < ids.length; i += 1) {
    const entry = versionData[i];
    if (!entry || entry.missing) continue;
    const id = ids[i];
    let season = Number(entry.head?.seo?.season || 0);
    let part = 0;
    let audio = normalizeAudio(entry.head?.series?.category);

    const version = versions.get(id);
    if (version) {
      if (Number(version.season || 0) > 0) season = Number(version.season);
      part = Number(version.part || 0);
      if (version.audio) audio = normalizeAudio(version.audio);
    }

    const overlapsPart =
      season > 0 &&
      entry.episodes.some((ep) => {
        const num = Number(ep?.episode_number || 0);
        const epId = String(ep?.id ?? "").trim();
        const prev = slots.get(slotKey(season, num));
        return num > 0 && !seenEpisodeIds.has(epId) && prev && prev.part !== part;
      });
    if (overlapsPart) continue;

    for (const ep of entry.episodes) {
      const episodeId = String(ep?.id ?? "").trim();
      if (!episodeId || seenEpisodeIds.has(episodeId)) continue;
      seenEpisodeIds.add(episodeId);

      const rawNumber = Number(ep?.episode_number || 0);
      if (season > 0 && rawNumber > 0) {
        const key = slotKey(season, rawNumber);
        const prev = slots.get(key);
        if (prev && prev.version !== id) {
          const target = outEpisodes[prev.index];
          const mergedAudio = normalizeAudio(...String(target.raw?.audio || "").split(" & "), audio);
          target.raw.audio = mergedAudio;
          continue;
        }
        if (!prev) {
          slots.set(key, { index: outEpisodes.length, part, version: id });
        }
      }

      const title = String(ep?.title || "").trim() || (rawNumber > 0 ? `Episódio ${rawNumber}` : "Episódio");
      outEpisodes.push({
        id: episodeId,
        number: rawNumber,
        season: season > 0 ? season : undefined,
        title,
        url: `${SITE_URL}/episod/${episodeId}`,
        raw: {
          id: episodeId,
          animeId: id,
          season: season > 0 ? season : undefined,
          number: rawNumber,
          remoteNumber: rawNumber,
          audio,
        },
      });
    }
  }

  outEpisodes.sort((a, b) => (a.season || 0) - (b.season || 0) || a.number - b.number);

  // When AnimesFHD splits a long series into multiple seasons that each restart at episode 1
  // (e.g. Hunter x Hunter 2011 with 9 arcs), assign continuous episode numbers so clients
  // never stack duplicate "EP 1" entries at the top while keeping raw.remoteNumber intact.
  const distinctSeasons = new Set(outEpisodes.map((ep) => ep.season || 0).filter((s) => s > 0));
  if (distinctSeasons.size > 1) {
    let seenDup = false;
    const seenNums = new Set();
    for (const ep of outEpisodes) {
      if (ep.number > 0) {
        if (seenNums.has(ep.number)) {
          seenDup = true;
          break;
        }
        seenNums.add(ep.number);
      }
    }
    if (seenDup) {
      let running = 0;
      for (const ep of outEpisodes) {
        running += 1;
        ep.number = running;
        if (ep.raw) ep.raw.number = running;
      }
    }
  }

  const model = normalizeSeriesItem(firstPage.series);
  return {
    ...(typeof anime === "object" && anime ? anime : {}),
    ...(model || {}),
    id: selectedId,
    url: `${SITE_URL}/serie/${selectedId}`,
    episodes: outEpisodes,
  };
}

export default {
  id: "animesfhd",
  name: "AnimesFHD",
  version: "1.0.1",
  hasImages: true,

  async search(query, context = {}) {
    const trimmed = String(query || "").trim();
    if (!trimmed) {
      const payload = await fetchJson("/api/series?pagination=1&page=1&per_page=24&sort=popular");
      const rows = Array.isArray(payload?.series) ? payload.series : [];
      return rows.map(normalizeSeriesItem).filter(Boolean);
    }

    const queries = buildSearchQueries(trimmed, context);
    const out = [];
    const seen = new Set();

    for (const term of queries) {
      try {
        const payload = await fetchJson(
          `/api/series?pagination=1&page=1&per_page=24&q=${encodeURIComponent(term)}`,
        );
        const rows = Array.isArray(payload?.series) ? payload.series : [];
        for (const row of rows) {
          const item = normalizeSeriesItem(row);
          if (!item || seen.has(item.id)) continue;
          seen.add(item.id);
          out.push(item);
        }
        if (out.length > 0) break;
      } catch (error) {
        console.error(`[animesfhd] search failed for "${term}":`, error?.message || error);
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
    const epId = extractEpisodeId(episode);
    if (!validPositiveId(epId)) {
      throw new Error("AnimesFHD: identificador de episódio inválido");
    }

    const mainPayload = await fetchEpisodePayload(epId);
    const owner = String(mainPayload.episode.series_id);
    const expectedAnimeId = extractSeriesId(episode?.animeId || episode?.raw?.animeId || "");
    const expectedNumber = Number(episode?.raw?.remoteNumber ?? episode?.number ?? 0);
    const expectedSeason = Number(episode?.season || episode?.raw?.season || 0);

    let validOwner = !expectedAnimeId || owner === expectedAnimeId;
    let own = null;
    let ownConflict = false;

    for (const version of Array.isArray(mainPayload?.versions) ? mainPayload.versions : []) {
      if (versionContains(version, owner)) {
        if (
          own &&
          (Number(own.season || 0) !== Number(version.season || 0) ||
            Number(own.part || 0) !== Number(version.part || 0) ||
            String(own.audio || "") !== String(version.audio || ""))
        ) {
          ownConflict = true;
        }
        own = version;
        if (expectedAnimeId && versionContains(version, expectedAnimeId)) validOwner = true;
      }
    }

    const remoteNumber =
      mainPayload.episode.episode_number != null ? Number(mainPayload.episode.episode_number) : null;
    if (!validOwner || (expectedNumber > 0 && remoteNumber != null && expectedNumber !== remoteNumber)) {
      throw new Error("AnimesFHD: identidade do episódio não confirmada");
    }

    if (ownConflict || (expectedSeason > 0 && Number(own?.season || 0) !== expectedSeason)) {
      own = null;
    }

    const pages = [{ payload: mainPayload, audio: normalizeAudio(own?.audio, episode?.raw?.audio) }];
    const visited = new Set([epId]);
    let lastError = null;

    if (own && Number(own.season || 0) > 0 && remoteNumber != null) {
      for (const version of Array.isArray(mainPayload?.versions) ? mainPayload.versions : []) {
        const altId = String(version?.episode_id ?? "").trim();
        if (
          Number(version?.season || 0) !== Number(own.season || 0) ||
          Number(version?.part || 0) !== Number(own.part || 0) ||
          !validPositiveId(altId) ||
          visited.has(altId)
        ) {
          continue;
        }
        visited.add(altId);
        try {
          const altPayload = await fetchEpisodePayload(altId);
          const altNum =
            altPayload.episode.episode_number != null ? Number(altPayload.episode.episode_number) : null;
          if (!versionContains(version, String(altPayload.episode.series_id)) || altNum !== remoteNumber) {
            continue;
          }
          pages.push({ payload: altPayload, audio: normalizeAudio(version.audio) });
        } catch (error) {
          lastError = error;
        }
      }
    }

    const rawCandidates = [];
    const seen = new Set();

    for (const page of pages) {
      for (const source of Array.isArray(page.payload?.sources) ? page.payload.sources : []) {
        if (!source?.native_video || String(source?.kind || "").trim().toLowerCase() === "embed") {
          continue;
        }
        const audio = normalizeAudio(source.audio) || page.audio;
        const streamUrl = absoluteUrl(source.url);
        const dedupKey = `${streamUrl}\n${audio}`;
        if (!streamUrl || seen.has(dedupKey)) continue;
        seen.add(dedupKey);

        const subtitleUrl =
          audio !== "dublado" && source.subtitle_url
            ? await resolveOptionalSubtitle(source.subtitle_url)
            : "";

        let streamType = "hls";
        if (source.media_kind !== "s6" && String(source.kind || "").toLowerCase() !== "hls") {
          try {
            streamType = await detectMediaType(streamUrl);
          } catch (error) {
            lastError = error;
            continue;
          }
        }

        rawCandidates.push({
          url: streamUrl,
          streamType,
          audio,
          mediaKind: source.media_kind || "",
          subtitleUrl,
        });
      }
    }

    if (rawCandidates.length === 0) {
      throw lastError || new Error("Este episódio está indisponível no AnimesFHD.");
    }

    return orderStreamsByPreference(rawCandidates, context?.audioPreference).map((entry, idx) => {
      const audioName = formatAudioLabel(entry.audio);
      return {
        id: `${epId}:${idx}:${entry.audio || "auto"}`,
        url: entry.url,
        quality: idx === 0 ? "Auto" : `${audioName} (Alt)`,
        resolution: "Auto",
        title: `AnimesFHD · ${audioName}`,
        streamType: entry.streamType,
        subtitleMode: entry.subtitleUrl ? "soft" : "hard",
        subtitles: entry.subtitleUrl
          ? [
              {
                url: entry.subtitleUrl,
                lang: "pt-BR",
                label: "Português (BR)",
                format: subtitleFormatFromUrl(entry.subtitleUrl),
              },
            ]
          : [],
        headers: { ...MEDIA_HEADERS },
        raw: {
          audio: entry.audio || audioName,
          mediaKind: entry.mediaKind,
          contentType: entry.streamType === "hls" ? "application/vnd.apple.mpegurl" : "video/mp4",
        },
      };
    });
  },
};
