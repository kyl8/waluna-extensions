const SITE_URL = "https://anibunker.com";
const MAX_SEARCH_VARIANTS = 4;
const HTTP_TIMEOUT_MS = 14000;
const LOADER_TIMEOUT_MS = 10000;

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36";

const HTML_HEADERS = {
  "user-agent": USER_AGENT,
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
  referer: `${SITE_URL}/`,
};

const AJAX_HEADERS = {
  "user-agent": USER_AGENT,
  accept: "application/json, text/plain, */*",
  "accept-language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
  origin: SITE_URL,
  referer: `${SITE_URL}/`,
};

// Strictly prioritize HD direct servers first; skip iframe-only hosts (token, url_drive, url_mega)
const PLAYER_PRIORITY = [
  { id: "url_hd", label: "HD+", defaultRes: "1080p", rank: 100 },
  { id: "url_hd_2", label: "HD 2", defaultRes: "1080p", rank: 90 },
  { id: "url_hd_3", label: "HD 3", defaultRes: "720p", rank: 80 },
  { id: "native", label: "Nativo", defaultRes: "720p", rank: 70 },
];

const PLAYER_INFO_MAP = new Map(PLAYER_PRIORITY.map((p) => [p.id, p]));

const AD_HOSTS = [
  "doubleclick.net",
  "googlesyndication.com",
  "googleadservices.com",
  "googletagmanager.com",
  "google-analytics.com",
  "popads.net",
  "popcash.net",
  "adnxs.com",
  "taboola.com",
  "outbrain.com",
];

function decodeHtmlEntities(input) {
  return String(input || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

function stripTags(html) {
  return decodeHtmlEntities(String(html || "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function isAdUrl(raw) {
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
    if (!host) return true;
    return AD_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return true;
  }
}

function absoluteUrl(raw) {
  const value = decodeHtmlEntities(String(raw || "")).trim();
  if (!value) return "";
  try {
    const parsed = new URL(value, `${SITE_URL}/`);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (!parsed.hostname || isAdUrl(parsed.href)) return "";
    return parsed.href;
  } catch {
    return "";
  }
}

function extractSlugFromValue(value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  if (/^[a-z0-9][a-z0-9-]*$/i.test(trimmed) && !/-episodio-\d+/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  try {
    const parsed = new URL(trimmed, `${SITE_URL}/`);
    const m = /^\/anime\/([^/?#]+?)\/?$/i.exec(parsed.pathname);
    if (!m) return "";
    const slug = m[1].replace(/-episodio-\d+(?:-(?:legendado|dublado))?$/i, "").toLowerCase();
    return /^[a-z0-9][a-z0-9-]*$/i.test(slug) ? slug : "";
  } catch {
    return "";
  }
}

function extractSlug(input) {
  if (!input) return "";
  if (typeof input === "string") return extractSlugFromValue(input);
  for (const cand of [
    input.raw?.slug,
    input.raw?.animeId,
    input.slug,
    input.animeId,
    input.id,
    input.url,
    input.href,
  ]) {
    const parsed = extractSlugFromValue(cand);
    if (parsed) return parsed;
  }
  return "";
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

function classifyFormat(format, title) {
  const f = String(format || "").toLowerCase();
  const t = String(title || "").toLowerCase();
  if (f.includes("filme") || f.includes("movie") || /\b(movie|filme)\b/i.test(t)) {
    return "movie";
  }
  if (f.includes("ova") || f.includes("ona") || /\b(ova|ona)\b/i.test(t)) {
    return "ova";
  }
  if (f.includes("especial") || f.includes("special") || /\b(special|especial)\b/i.test(t)) {
    return "special";
  }
  return "main";
}

function formatAudioLabel(audio) {
  const lower = String(audio || "").toLowerCase();
  if (lower.includes("dub")) return "Dublado";
  if (lower.includes("leg")) return "Legendado";
  return "Auto";
}

async function fetchText(pathOrUrl, opts = {}) {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${SITE_URL}${pathOrUrl}`;
  const response = await fetch(url, {
    method: opts.method || "GET",
    headers: { ...HTML_HEADERS, ...(opts.headers || {}) },
    body: opts.body,
    timeoutMs: opts.timeoutMs || HTTP_TIMEOUT_MS,
  });
  const text = await response.text();
  if (!response.ok) {
    const err = new Error(`AniBunker HTTP ${response.status} for ${url}`);
    err.status = response.status;
    throw err;
  }
  return text;
}

async function fetchJson(pathOrUrl, opts = {}) {
  const text = await fetchText(pathOrUrl, {
    ...opts,
    headers: { ...AJAX_HEADERS, ...(opts.headers || {}) },
  });
  return JSON.parse(text);
}

function parseCatalogCards(html) {
  const items = [];
  const seen = new Set();
  const cardRe =
    /<a\s+[^>]*href="(\/anime\/[^"]+)"[^>]*>\s*<div\s+class="perfil--content"([^>]*)>([\s\S]*?)<\/a>/gi;

  let match;
  while ((match = cardRe.exec(html)) !== null) {
    const href = match[1];
    if (/-episodio-\d+/i.test(href)) continue;
    const slug = extractSlugFromValue(href);
    if (!slug || seen.has(slug)) continue;

    const attrs = match[2] || "";
    const body = match[3] || "";
    const titleAttr = /title="([^"]+)"/i.exec(attrs)?.[1];
    const h3Title = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(body)?.[1];
    const title = stripTags(h3Title || titleAttr || slug);
    if (!title) continue;

    const imgSrc = /<img[^>]+src="([^"]+)"/i.exec(body)?.[1];
    const formatText = /<div\s+class="content-format"[^>]*>([\s\S]*?)<\/div>/i.exec(body)?.[1];
    const poster = absoluteUrl(imgSrc) || undefined;
    const url = `${SITE_URL}/anime/${slug}`;

    seen.add(slug);
    items.push({
      id: slug,
      slug,
      title,
      anime_title: title,
      url,
      href: url,
      poster,
      img_src: poster,
      matchType: classifyFormat(formatText, title),
      raw: {
        id: slug,
        slug,
        url,
        format: stripTags(formatText || ""),
      },
    });
  }

  return items;
}

async function searchAjaxFallback(term) {
  try {
    const data = await fetchJson("/php/search.php", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
      },
      body: `query=${encodeURIComponent(term)}`,
    });
    if (!Array.isArray(data)) return [];
    const out = [];
    const seen = new Set();
    for (const row of data) {
      const slug = extractSlugFromValue(row?.url);
      const title = stripTags(row?.name || "");
      if (!slug || !title || seen.has(slug)) continue;
      seen.add(slug);
      const url = `${SITE_URL}/anime/${slug}`;
      out.push({
        id: slug,
        slug,
        title,
        anime_title: title,
        url,
        href: url,
        matchType: classifyFormat("", title),
        raw: { id: slug, slug, url },
      });
    }
    return out;
  } catch {
    return [];
  }
}

function parseAnimeMetadata(html, slug) {
  const title =
    stripTags(/<div\s+class="perfil--header"[^>]*>\s*<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] || "") ||
    stripTags(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] || "") ||
    slug;

  const banner = absoluteUrl(
    /<div\s+class="content-cover"[^>]*>[\s\S]*?<img[^>]+src="([^"]+)"/i.exec(html)?.[1],
  );
  const poster = absoluteUrl(
    /<span\s+class="content-img"[^>]*>[\s\S]*?<img[^>]+src="([^"]+)"/i.exec(html)?.[1],
  );
  const yearMatch = /<strong>\s*Ano:\s*<\/strong>\s*(\d{4})/i.exec(html);
  const year = yearMatch ? Number(yearMatch[1]) : undefined;
  const format = stripTags(
    /<strong>\s*Formato:\s*<\/strong>\s*<span[^>]*>([\s\S]*?)<\/span>/i.exec(html)?.[1] || "",
  );
  const idContent =
    /<input[^>]+id=['"]idContent['"][^>]+value=['"](\d+)['"]/i.exec(html)?.[1] ||
    /<input[^>]+value=['"](\d+)['"][^>]+id=['"]idContent['"]/i.exec(html)?.[1] ||
    "";

  const hasLegendado =
    /<option[^>]+value=['"]1['"][^>]*id=['"]legendado['"]/i.test(html) ||
    /id=['"]legendado['"]/i.test(html) ||
    /-episodio-\d+-legendado/i.test(html);
  const hasDublado =
    /<option[^>]+value=['"]0['"][^>]*id=['"]dublado['"]/i.test(html) ||
    /id=['"]dublado['"]/i.test(html) ||
    /-episodio-\d+-dublado/i.test(html);

  const audioModes = [];
  if (hasLegendado) audioModes.push({ code: "1", key: "legendado" });
  if (hasDublado) audioModes.push({ code: "0", key: "dublado" });
  if (audioModes.length === 0) {
    audioModes.push({ code: "1", key: "legendado" });
  }

  return {
    slug,
    idContent,
    title,
    poster: poster || undefined,
    banner: banner || undefined,
    year,
    format,
    audioModes,
  };
}

function parseEpisodesFromHtml(html, slug) {
  const eps = [];
  const epRe =
    /<a\s+[^>]*href="(\/anime\/[^"]*-episodio-(\d+)-(legendado|dublado))"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = epRe.exec(html)) !== null) {
    const path = match[1];
    const number = Number(match[2]);
    const audio = match[3].toLowerCase();
    const block = match[4] || "";
    const title =
      stripTags(/<div\s+class="title[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(block)?.[1] || "") ||
      `Episódio ${number}`;
    const durMatch = /(\d+)\s*min/i.exec(block);
    eps.push({
      number,
      title,
      duration: durMatch ? Number(durMatch[1]) : undefined,
      audio,
      url: `${SITE_URL}${path}`,
      slug,
    });
  }
  return eps;
}

async function fetchEpisodesViaApi(contentId, subtitledCode, slug) {
  const audio = subtitledCode === "0" ? "dublado" : "legendado";
  const pageSize = 500;
  const all = [];
  const seenNums = new Set();

  for (let page = 1; page <= 10; page += 1) {
    const rows = await fetchJson("/php/geteps.php", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        referer: `${SITE_URL}/anime/${slug}`,
      },
      body: JSON.stringify({
        id: String(contentId),
        subtitled: String(subtitledCode),
        currentPG: page,
        vpp: String(pageSize),
        order: "1",
      }),
    });
    if (!Array.isArray(rows) || rows.length === 0) break;

    let added = 0;
    for (const row of rows) {
      const num = Number(row?.number);
      if (!Number.isFinite(num) || num <= 0 || seenNums.has(num)) continue;
      seenNums.add(num);
      added += 1;
      const rawTitle = stripTags(row?.title || "");
      all.push({
        number: num,
        title: rawTitle || `Episódio ${num}`,
        duration: Number(row?.duration) > 0 ? Number(row.duration) : undefined,
        audio,
        url: `${SITE_URL}/anime/${slug}-episodio-${num}-${audio}`,
      });
    }
    if (rows.length < pageSize || added === 0) break;
  }

  return all;
}

async function loadAnimeDetails(anime) {
  const slug = extractSlug(anime);
  if (!slug) {
    throw new Error("AniBunker: identificador de anime inválido");
  }

  const pageUrl = `${SITE_URL}/anime/${slug}`;
  const html = await fetchText(pageUrl);
  const meta = parseAnimeMetadata(html, slug);

  // Merge legendado + dublado into a single unified episode list (each episode knows both URLs)
  const merged = new Map();

  const registerEpisode = (ep) => {
    let entry = merged.get(ep.number);
    if (!entry) {
      entry = {
        number: ep.number,
        title: ep.title,
        duration: ep.duration,
        urls: {},
        audios: [],
      };
      merged.set(ep.number, entry);
    }
    if (!entry.urls[ep.audio]) {
      entry.urls[ep.audio] = ep.url;
      entry.audios.push(ep.audio);
    }
    if (
      (!entry.title || /^Epis[oó]dio\s+\d+$/i.test(entry.title)) &&
      ep.title &&
      !/^Epis[oó]dio\s+\d+$/i.test(ep.title)
    ) {
      entry.title = ep.title;
    }
    if (!entry.duration && ep.duration) {
      entry.duration = ep.duration;
    }
  };

  if (meta.idContent) {
    const apiResults = await Promise.all(
      meta.audioModes.map((mode) =>
        fetchEpisodesViaApi(meta.idContent, mode.code, slug).catch(() => []),
      ),
    );
    for (const list of apiResults) {
      for (const ep of list) registerEpisode(ep);
    }
  }

  // Fallback to HTML episodes if API returned nothing
  if (merged.size === 0) {
    for (const ep of parseEpisodesFromHtml(html, slug)) {
      registerEpisode(ep);
    }
  }

  const episodes = Array.from(merged.values())
    .sort((a, b) => a.number - b.number)
    .map((ep) => {
      const primaryUrl = ep.urls.legendado || ep.urls.dublado;
      return {
        id: `${slug}:${ep.number}`,
        animeId: slug,
        number: ep.number,
        title: ep.title || `Episódio ${ep.number}`,
        url: primaryUrl,
        href: primaryUrl,
        duration: ep.duration,
        audio: ep.audios.join(" & "),
        raw: {
          slug,
          animeId: slug,
          contentId: meta.idContent || undefined,
          number: ep.number,
          urls: ep.urls,
          audios: ep.audios,
        },
      };
    });

  return {
    ...(typeof anime === "object" && anime ? anime : {}),
    id: slug,
    slug,
    title: meta.title,
    anime_title: meta.title,
    url: pageUrl,
    href: pageUrl,
    poster: meta.poster,
    img_src: meta.poster,
    banner: meta.banner,
    year: meta.year,
    dubbed: meta.audioModes.some((m) => m.key === "dublado"),
    matchType: classifyFormat(meta.format, meta.title),
    episodes,
  };
}

function classifyDirectStream(url, playerId, itag) {
  const lower = url.toLowerCase();
  const isM3u8 = /\.m3u8(?:$|\?)/i.test(lower);
  const isMp4 =
    /\.(?:mp4|bin)(?:$|\?)/i.test(lower) ||
    lower.includes("googlevideo.com/videoplayback");

  if (!isM3u8 && !isMp4) {
    // Reject iframe embeds like abyssplayer.com, sendvid.com/embed, drive.google.com, mega.nz
    return null;
  }

  const info = PLAYER_INFO_MAP.get(playerId) || {
    id: playerId,
    label: playerId,
    defaultRes: "HD",
    rank: 50,
  };

  let resolution = info.defaultRes;
  let rank = info.rank;

  if (playerId === "native") {
    const parsedItag = Number(itag || /[?&]itag=(\d+)/i.exec(url)?.[1] || 0);
    if (parsedItag === 22) {
      resolution = "720p";
      rank = 70;
    } else if (parsedItag === 37 || parsedItag === 137) {
      resolution = "1080p";
      rank = 85;
    } else if (parsedItag === 18) {
      resolution = "360p";
      rank = 40;
    } else {
      resolution = "720p";
      rank = 65;
    }
  }

  const streamType = isM3u8 ? "hls" : "mp4";
  let headers;
  if (lower.includes("googlevideo.com")) {
    headers = {
      "user-agent": USER_AGENT,
      accept: "*/*",
    };
  } else if (lower.includes("maximaimg")) {
    headers = {
      "user-agent": USER_AGENT,
      referer: "https://allappinc.com/",
      origin: "https://allappinc.com",
      accept: "*/*",
    };
  } else {
    headers = {
      "user-agent": USER_AGENT,
      referer: `${SITE_URL}/`,
      origin: SITE_URL,
      accept: "*/*",
    };
  }

  return {
    url,
    playerId,
    label: info.label,
    resolution,
    rank,
    streamType,
    headers,
  };
}

async function resolveEpisodeAudioStreams(episodeUrl, audioKey) {
  const html = await fetchText(episodeUrl, {
    headers: { referer: `${SITE_URL}/` },
  });

  const videoId = /data-video-id="(\d+)"/i.exec(html)?.[1] || "";
  if (!videoId) return [];

  const availableIds = new Set();
  const btnRe = /data-player-id="([^"]+)"/gi;
  let match;
  while ((match = btnRe.exec(html)) !== null) {
    availableIds.add(match[1].trim());
  }

  const playersToQuery = PLAYER_PRIORITY.filter((p) => availableIds.has(p.id));
  if (playersToQuery.length === 0) return [];

  const results = await Promise.all(
    playersToQuery.map(async (player) => {
      try {
        const payload = await fetchJson("/php/loader.php", {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            referer: episodeUrl,
            origin: SITE_URL,
          },
          body: `player_id=${encodeURIComponent(player.id)}&video_id=${encodeURIComponent(videoId)}&user_agent=${encodeURIComponent(USER_AGENT)}`,
          timeoutMs: LOADER_TIMEOUT_MS,
        });
        if (!payload?.success || !payload?.url) return null;
        const cleanUrl = absoluteUrl(payload.url);
        if (!cleanUrl) return null;
        const classified = classifyDirectStream(cleanUrl, player.id, payload.itag);
        if (!classified) return null;
        return {
          ...classified,
          audio: audioKey,
          videoId,
        };
      } catch {
        return null;
      }
    }),
  );

  return results.filter(Boolean);
}

function buildAudioTargets(episode, audioPreference) {
  const targets = [];
  const seenUrls = new Set();
  const pushTarget = (audio, url) => {
    const clean = absoluteUrl(url);
    if (!clean || seenUrls.has(clean)) return;
    seenUrls.add(clean);
    targets.push({ audio, url: clean });
  };

  const rawUrls = episode?.raw?.urls;
  if (rawUrls && typeof rawUrls === "object") {
    if (rawUrls.legendado) pushTarget("legendado", rawUrls.legendado);
    if (rawUrls.dublado) pushTarget("dublado", rawUrls.dublado);
  }

  if (targets.length === 0) {
    const directUrl = typeof episode === "string" ? episode : episode?.url || episode?.href || "";
    const epMatch = /\/anime\/([a-z0-9-]+)-episodio-(\d+)-(legendado|dublado)/i.exec(directUrl);
    if (epMatch) {
      const slug = epMatch[1].toLowerCase();
      const num = epMatch[2];
      pushTarget("legendado", `${SITE_URL}/anime/${slug}-episodio-${num}-legendado`);
      pushTarget("dublado", `${SITE_URL}/anime/${slug}-episodio-${num}-dublado`);
    } else if (directUrl && /-episodio-\d+/i.test(directUrl)) {
      const audio = /-dublado(?:$|\?)/i.test(directUrl) ? "dublado" : "legendado";
      pushTarget(audio, directUrl);
    } else {
      const slug = extractSlug(episode);
      const num = Number(episode?.number || episode?.raw?.number || 0);
      if (slug && num > 0) {
        pushTarget("legendado", `${SITE_URL}/anime/${slug}-episodio-${num}-legendado`);
        pushTarget("dublado", `${SITE_URL}/anime/${slug}-episodio-${num}-dublado`);
      }
    }
  }

  const pref = String(audioPreference || "").toLowerCase();
  const preferDub = pref.includes("dub");
  targets.sort((a, b) => {
    const aPref = preferDub ? a.audio === "dublado" : a.audio === "legendado";
    const bPref = preferDub ? b.audio === "dublado" : b.audio === "legendado";
    return Number(bPref) - Number(aPref);
  });

  return targets;
}

export default {
  id: "anibunker",
  name: "AniBunker",
  version: "1.0.0",
  hasImages: true,

  async search(query, context = {}) {
    const trimmed = String(query || "").trim();
    if (!trimmed) {
      const html = await fetchText("/animes");
      return parseCatalogCards(html);
    }

    const queries = buildSearchQueries(trimmed, context);
    const out = [];
    const seen = new Set();

    for (const term of queries) {
      try {
        const html = await fetchText(`/search?q=${encodeURIComponent(term)}`);
        let cards = parseCatalogCards(html);
        if (cards.length === 0) {
          cards = await searchAjaxFallback(term);
        }
        for (const item of cards) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          out.push(item);
        }
        if (out.length > 0) break;
      } catch (err) {
        console.error(`[anibunker] search failed for "${term}":`, err?.message || err);
      }
    }

    return out;
  },

  async getAnime(item) {
    return loadAnimeDetails(item);
  },

  async getEpisodes(anime) {
    const details = await loadAnimeDetails(anime);
    return details.episodes;
  },

  async getStreams(episode, context = {}) {
    const targets = buildAudioTargets(episode, context?.audioPreference);
    if (targets.length === 0) {
      throw new Error("AniBunker: identificador de episódio inválido");
    }

    const perTarget = await Promise.all(
      targets.map((target) =>
        resolveEpisodeAudioStreams(target.url, target.audio).catch(() => []),
      ),
    );

    const preferDub = String(context?.audioPreference || "").toLowerCase().includes("dub");
    const dedup = new Set();
    const candidates = [];

    for (const list of perTarget) {
      for (const stream of list) {
        const key = `${stream.url}\n${stream.audio}`;
        if (dedup.has(key)) continue;
        dedup.add(key);
        candidates.push(stream);
      }
    }

    if (candidates.length === 0) {
      throw new Error("Este episódio não possui stream direto disponível no AniBunker.");
    }

    // Order strictly by: preferred audio first, then HD priority (HD+ > HD 2 > HD 3 > Nativo 720p > Nativo 360p)
    candidates.sort((a, b) => {
      const aPref = preferDub ? a.audio === "dublado" : a.audio === "legendado";
      const bPref = preferDub ? b.audio === "dublado" : b.audio === "legendado";
      if (aPref !== bPref) return Number(bPref) - Number(aPref);
      return b.rank - a.rank;
    });

    return candidates.map((entry, idx) => {
      const audioLabel = formatAudioLabel(entry.audio);
      return {
        id: `anibunker:${entry.videoId}:${entry.playerId}:${entry.audio}:${idx}`,
        url: entry.url,
        quality: `${entry.label} · ${entry.resolution}`,
        resolution: entry.resolution,
        title: `AniBunker · ${entry.label} (${audioLabel})`,
        streamType: entry.streamType,
        subtitleMode: "hard",
        subtitles: [],
        headers: entry.headers,
        raw: {
          audio: entry.audio,
          playerId: entry.playerId,
          videoId: entry.videoId,
          contentType:
            entry.streamType === "hls" ? "application/vnd.apple.mpegurl" : "video/mp4",
        },
      };
    });
  },
};
