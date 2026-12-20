const SITE_URL = "https://sushianimes.com.br";
const REQUEST_TIMEOUT_MS = 12000;
const MAX_SEARCH_VARIANTS = 3;

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36";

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

const STATIC_EXT_RE = /\.(js|css|gif|jpg|jpeg|png|webp|svg|ico|woff2?|ttf|eot)$/i;
const AUDIO_SUFFIX_RE = /\s*[\[(]\s*(dublado|legendado|dub|sub)\s*[\])]\s*$/i;
const EPISODE_PATH_RE = /-(\d+)-season-(\d+(?:\.\d+)?)-episode\/?$/i;
const SEASON_LABEL_RE = /(?:temporada|season)\s*(\d+)|(\d+)\s*(?:[º°]\s*)?(?:temporada|season)/i;
const EPISODE_LABEL_CLEAN_RE = /continuar\s*|\d+\s*[º°.]?\s*epis[oó]dio\s*/gi;
const EMBED_URL_RE = /playerEmbed\s*=\s*["']((?:https?:)?\/\/[^"']+|https?:\/\/[^"']+)["']/i;

function decodeHtmlEntities(input) {
  return String(input || "").replace(
    /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|#039);/gi,
    (_, entity) => {
      const lower = entity.toLowerCase();
      if (lower === "amp") return "&";
      if (lower === "lt") return "<";
      if (lower === "gt") return ">";
      if (lower === "quot") return '"';
      if (lower === "apos" || lower === "#039") return "'";
      if (lower === "nbsp") return " ";
      if (lower.startsWith("#x")) {
        const code = Number.parseInt(lower.slice(2), 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : _;
      }
      if (lower.startsWith("#")) {
        const code = Number.parseInt(lower.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : _;
      }
      return _;
    },
  );
}

function stripTags(html) {
  return decodeHtmlEntities(String(html || "").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function getAttr(tagText, attrName) {
  const re = new RegExp(
    `\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + "`" + `]+))`,
    "i",
  );
  const match = re.exec(tagText);
  if (!match) return "";
  return decodeHtmlEntities(match[1] ?? match[2] ?? match[3] ?? "").trim();
}

function decodeScrapedUrl(raw) {
  let text = decodeHtmlEntities(String(raw || "").trim())
    .replace(/\\\//g, "/")
    .replace(/\\:/g, ":")
    .replace(/\\&/g, "&");
  text = text.replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
  text = text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
  return text.trim();
}

function isAdvertisingUrl(raw) {
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
    if (!host) return true;
    return AD_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`));
  } catch {
    return true;
  }
}

function absoluteUrl(base, ref) {
  const value = decodeScrapedUrl(ref);
  if (!value) return "";
  try {
    const parsed = new URL(value, base);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (!parsed.hostname) return "";
    return parsed.href;
  } catch {
    return "";
  }
}

function sameSiteHost(urlStr) {
  try {
    return new URL(urlStr).hostname.toLowerCase() === new URL(SITE_URL).hostname.toLowerCase();
  } catch {
    return false;
  }
}

async function fetchPage(url, options = {}) {
  const response = await fetch(url, {
    method: options.method || "GET",
    headers: { "user-agent": USER_AGENT, ...(options.headers || {}) },
    body: options.body,
    timeoutMs: REQUEST_TIMEOUT_MS,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Sushi Animes HTTP ${response.status} for ${url}`);
  }
  return { response, text };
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

function parseCatalogTitle(rawTitle) {
  const raw = String(rawTitle || "").trim();
  const title = raw.replace(AUDIO_SUFFIX_RE, "").trim();
  if (title === raw) return { title, audio: "", aliases: [] };

  const match = AUDIO_SUFFIX_RE.exec(raw);
  let audio = "";
  if (match) {
    const token = match[1].toLowerCase();
    if (token === "dublado" || token === "dub") audio = "dublado";
    else if (token === "legendado" || token === "sub") audio = "legendado";
  }
  return { title, audio, aliases: [raw] };
}

function parseSeasonNumber(label) {
  const match = SEASON_LABEL_RE.exec(String(label || ""));
  if (!match) return 0;
  return Number.parseInt(match[1] || match[2] || "0", 10) || 0;
}

function findCardImageBlock(html, linkStart, linkEnd) {
  const lookbackStart = Math.max(0, linkStart - 900);
  const lookback = html.slice(lookbackStart, linkStart);
  const openMatches = [...lookback.matchAll(/<div\b[^>]*class=["'][^"']*\b(?:list-item|list-movie|item)\b[^"']*["'][^>]*>/gi)];
  const blockStart =
    openMatches.length > 0
      ? lookbackStart + openMatches[openMatches.length - 1].index
      : Math.max(0, linkStart - 250);
  const tail = html.slice(linkEnd, Math.min(html.length, linkEnd + 900));
  const nextCard = /<div\b[^>]*class=["'][^"']*\b(?:list-item|list-movie|item)\b[^"']*["']/i.exec(tail);
  const blockEnd = nextCard ? linkEnd + nextCard.index : Math.min(html.length, linkEnd + 500);
  return html.slice(blockStart, blockEnd);
}

function parseSearchHtml(html) {
  const items = [];
  const seen = new Set();

  const linkPatterns = [
    /<a\b([^>]*class=["'][^"']*\blist-title\b[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi,
    /class=["'][^"']*\blist-caption\b[^"']*["'][^>]*>[\s\S]*?<a\b([^>]*href=["'][^"']*\/anime\/[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi,
    /<a\b([^>]*href=["'][^"']*\/anime\/[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi,
  ];

  const appendLink = (attrs, innerHtml, surroundingHtml) => {
    const href = absoluteUrl(SITE_URL, getAttr(attrs, "href"));
    if (!href || !sameSiteHost(href) || seen.has(href)) return;
    const rawTitle = stripTags(innerHtml);
    const { title, audio, aliases } = parseCatalogTitle(rawTitle);
    if (!title) return;

    seen.add(href);
    let cover = "";
    const imgMatch = /<img\b([^>]*)>/i.exec(surroundingHtml || "");
    if (imgMatch) {
      cover = absoluteUrl(SITE_URL, getAttr(imgMatch[1], "data-src") || getAttr(imgMatch[1], "src"));
    }

    items.push({
      id: href,
      title,
      anime_title: title,
      url: href,
      href,
      poster: cover || undefined,
      img_src: cover || undefined,
      dubbed: audio === "dublado",
      matchType: audio === "dublado" ? "dubbed" : "main",
      aliases,
      raw: { id: href, url: href, audio },
    });
  };

  for (let pass = 0; pass < linkPatterns.length; pass += 1) {
    if (pass === 2 && items.length > 0) break;
    const linkRe = linkPatterns[pass];
    let match;
    while ((match = linkRe.exec(html)) !== null) {
      const cardBlock = findCardImageBlock(html, match.index, match.index + match[0].length);
      appendLink(match[1], match[2], cardBlock);
    }
  }
  return items;
}

function parseDetailsHtml(html, anime) {
  const animeUrl = anime.url || SITE_URL;
  const h1Match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  const rawTitle = h1Match ? stripTags(h1Match[1]) : anime.title || "";
  const parsedTitle = parseCatalogTitle(rawTitle);
  const title = parsedTitle.title || anime.title || "";
  const defaultAudio = anime.raw?.audio || parsedTitle.audio || "";

  let cover = anime.poster || "";
  if (!cover) {
    const posterBlock =
      /class=["'][^"']*\b(?:detail-poster|anime-poster|poster)\b[^"']*["'][^>]*>[\s\S]*?<img\b([^>]*)>/i.exec(
        html,
      );
    if (posterBlock) {
      cover = absoluteUrl(SITE_URL, getAttr(posterBlock[1], "src") || getAttr(posterBlock[1], "data-src"));
    }
  }

  const paneSeasonMap = new Map();
  const tabRe = /<(?:button|a)\b([^>]*)>([\s\S]*?)<\/(?:button|a)>/gi;
  let tabMatch;
  while ((tabMatch = tabRe.exec(html)) !== null) {
    const attrs = tabMatch[1];
    const target =
      getAttr(attrs, "data-bs-target") || getAttr(attrs, "data-target") || getAttr(attrs, "href");
    if (target.startsWith("#")) {
      const season = parseSeasonNumber(stripTags(tabMatch[2]));
      if (season > 0) paneSeasonMap.set(target.slice(1), season);
    }
  }

  const episodes = [];
  const seen = new Set();
  const seenSeasonEpisodes = new Set();
  const epCardRe = /<a\b([^>]*class=["'][^"']*\bepx-card\b[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi;
  let epMatch;
  while ((epMatch = epCardRe.exec(html)) !== null) {
    const href = absoluteUrl(animeUrl, getAttr(epMatch[1], "href"));
    if (!href || !sameSiteHost(href)) continue;

    let parsedUrl;
    try {
      parsedUrl = new URL(href);
    } catch {
      continue;
    }
    const pathMatch = EPISODE_PATH_RE.exec(parsedUrl.pathname);
    if (!pathMatch) continue;
    const epId = parsedUrl.pathname.replace(/\/+$/, "");
    if (seen.has(epId)) continue;

    const pathSeason = Number.parseInt(pathMatch[1], 10);
    const number = Number.parseFloat(pathMatch[2]);
    let season = Number.isInteger(pathSeason) && pathSeason > 0 ? pathSeason : 0;
    if (season <= 0) {
      const beforeHtml = html.slice(Math.max(0, epMatch.index - 4000), epMatch.index);
      const paneMatches = [
        ...beforeHtml.matchAll(/class=["'][^"']*\btab-pane\b[^"']*["'][^>]*\bid=["']([^"']+)["']/gi),
        ...beforeHtml.matchAll(/\bid=["']([^"']+)["'][^>]*class=["'][^"']*\btab-pane\b[^"']*["']/gi),
      ];
      if (paneMatches.length > 0) {
        const paneId = paneMatches[paneMatches.length - 1][1];
        season = paneSeasonMap.get(paneId) || 0;
      }
    }

    const safeNum = Number.isFinite(number) ? number : 0;
    const epSeasonKey = `${season}:${safeNum}`;
    if (safeNum > 0 && seenSeasonEpisodes.has(epSeasonKey)) continue;
    seen.add(epId);
    if (safeNum > 0) seenSeasonEpisodes.add(epSeasonKey);

    let epTitle = "";
    const descMatch = /class=["'][^"']*\bepx-desc\b[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i.exec(
      epMatch[2],
    );
    if (descMatch) {
      epTitle = stripTags(descMatch[1]);
    }
    if (!epTitle) {
      const titleNode = /class=["'][^"']*\b(?:epx-title|episode-title|title)\b[^"']*["'][^>]*>/i.exec(
        epMatch[2],
      );
      if (titleNode) {
        epTitle = getAttr(titleNode[0], "title");
      }
    }
    if (!epTitle) {
      epTitle = stripTags(epMatch[2]).replace(EPISODE_LABEL_CLEAN_RE, "").trim();
    }

    episodes.push({
      id: epId,
      number: safeNum,
      season: season > 0 ? season : undefined,
      title: epTitle || (safeNum > 0 ? `Episódio ${safeNum}` : "Episódio"),
      url: href,
      raw: {
        id: epId,
        animeId: anime.id || animeUrl,
        season: season > 0 ? season : undefined,
        number: safeNum,
        audio: defaultAudio,
      },
    });
  }

  if (episodes.length === 0) {
    throw new Error("Nenhum episódio encontrado no Sushi Animes.");
  }

  return {
    ...(typeof anime === "object" && anime ? anime : {}),
    id: anime.id || animeUrl,
    title,
    url: animeUrl,
    poster: cover || undefined,
    episodes,
  };
}

function formatAudioLabel(audio) {
  const lower = String(audio || "").toLowerCase();
  if (lower.includes("dub")) return "Dublado";
  if (lower.includes("leg") || lower === "sub") return "Legendado";
  return "Auto";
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
    return 0;
  });
}

async function resolveEmbeddedFallback(targetUrl, referer, depth = 0, visited = new Set(), context = {}) {
  if (depth > 3 || isAdvertisingUrl(targetUrl)) return [];
  const { response, text } = await fetchPage(targetUrl, {
    headers: referer ? { referer } : {},
  });
  if (text.trimStart().startsWith("#EXTM3U")) {
    return [{ url: targetUrl, streamType: "hls", audio: "" }];
  }
  if (String(response.headers.get("content-type") || "").toLowerCase().startsWith("video/")) {
    return [{ url: targetUrl, streamType: "direct", audio: "" }];
  }

  const candidates = [];
  const tagRe = /<(iframe|video|source)\b([^>]*)>/gi;
  let match;
  while ((match = tagRe.exec(text)) !== null) {
    const url = absoluteUrl(targetUrl, getAttr(match[2], "src") || getAttr(match[2], "data-src"));
    if (url && !isAdvertisingUrl(url)) candidates.push(url);
  }
  const jsMediaRe = /(?:file|src|source|playerEmbed)["']?\s*[:=]\s*["']((?:https?:|\\u0068ttps?:|\\x68ttps?:)[^"']+)["']/gi;
  while ((match = jsMediaRe.exec(text)) !== null) {
    const url = absoluteUrl(targetUrl, match[1]);
    if (url && !isAdvertisingUrl(url) && !STATIC_EXT_RE.test(new URL(url).pathname)) {
      candidates.push(url);
    }
  }

  for (const nextUrl of candidates) {
    if (visited.has(nextUrl)) continue;
    visited.add(nextUrl);
    try {
      const result = await resolveEmbeddedFallback(nextUrl, targetUrl, depth + 1, visited, context);
      if (result.length > 0) return result;
    } catch {
    }
  }

  if (typeof context?.browser?.inspect === "function") {
    try {
      const res = context.browser.inspect(targetUrl, { referer, timeoutMs: 10000 });
      if (res?.available && !res.blocked && Array.isArray(res.urls)) {
        for (const entry of res.urls) {
          const nextUrl = absoluteUrl(targetUrl, entry?.url);
          if (!nextUrl || visited.has(nextUrl) || isAdvertisingUrl(nextUrl)) continue;
          visited.add(nextUrl);
          const result = await resolveEmbeddedFallback(nextUrl, targetUrl, depth + 1, visited, context);
          if (result.length > 0) return result;
        }
      }
    } catch {
    }
  }
  return [];
}

async function resolveAnimeUrl(input) {
  if (typeof input === "string") return absoluteUrl(SITE_URL, input) || "";
  for (const val of [input?.url, input?.href, input?.id, input?.raw?.url]) {
    const u = absoluteUrl(SITE_URL, val);
    if (u) return u;
  }
  throw new Error("Sushi Animes: URL do anime inválida.");
}

export default {
  id: "sushi",
  name: "Sushi Animes",
  version: "1.0.1",
  hasImages: true,

  async search(query, context = {}) {
    const queries = buildSearchQueries(query, context);
    const out = [];
    const seen = new Set();

    for (const term of queries) {
      const searchUrl = `${SITE_URL}/search/${encodeURIComponent(term)}`;
      try {
        const { text } = await fetchPage(searchUrl);
        for (const item of parseSearchHtml(text)) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          out.push(item);
        }
        if (out.length > 0) break;
      } catch (error) {
        console.error(`[sushi] search failed for "${term}":`, error?.message || error);
      }
    }
    return out;
  },

  async getAnime(item) {
    const animeUrl = await resolveAnimeUrl(item);
    const { text } = await fetchPage(animeUrl);
    return parseDetailsHtml(text, { ...(typeof item === "object" && item ? item : {}), url: animeUrl });
  },

  async getEpisodes(anime) {
    const details = await this.getAnime(anime);
    return details.episodes;
  },

  async getStreams(episode, context = {}) {
    const episodeUrl = absoluteUrl(SITE_URL, episode?.url || episode?.href || episode?.id);
    if (!episodeUrl) throw new Error("Sushi Animes: URL do episódio inválida.");

    const { text } = await fetchPage(episodeUrl);
    const tokenMatch = /<input\b[^>]*name=["']_TOKEN["'][^>]*>/i.exec(text);
    const csrfToken = tokenMatch ? getAttr(tokenMatch[0], "value") : "";
    const defaultAudio = String(episode?.raw?.audio || "").toLowerCase();

    const buttons = [];
    const btnRe = /<(?:button|a)\b([^>]*class=["'][^"']*\b(?:btn-service|play-btn)\b[^"']*["'][^>]*)>/gi;
    let btnMatch;
    while ((btnMatch = btnRe.exec(text)) !== null) {
      const attrs = btnMatch[1];
      const embedId = getAttr(attrs, "data-embed") || getAttr(attrs, "data-id");
      if (!embedId) continue;
      const isSelected = /\bselected\b/i.test(attrs);
      const rawLabel = getAttr(attrs, "data-player-name").toLowerCase();
      const audio = ["dublado", "legendado", "dub", "sub"].includes(rawLabel)
        ? rawLabel
        : defaultAudio;
      const item = { embedId, audio };
      if (isSelected) buttons.unshift(item);
      else buttons.push(item);
    }

    const streams = [];
    const seen = new Set();
    let lastError = null;

    for (const button of buttons) {
      const formParts = [`id=${encodeURIComponent(button.embedId)}`];
      if (csrfToken) formParts.push(`_TOKEN=${encodeURIComponent(csrfToken)}`);
      try {
        const { text: ajaxHtml } = await fetchPage(`${SITE_URL}/ajax/embed`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
            "x-requested-with": "XMLHttpRequest",
            referer: episodeUrl,
            origin: SITE_URL,
          },
          body: formParts.join("&"),
        });
        const iframeMatch = /<iframe\b([^>]*)>/i.exec(ajaxHtml);
        const srcdoc = iframeMatch ? decodeHtmlEntities(getAttr(iframeMatch[1], "srcdoc")) : "";
        const embedMatch = EMBED_URL_RE.exec(srcdoc);
        if (!embedMatch) {
          lastError = new Error("Player Sushi não retornou URL de mídia.");
          continue;
        }
        const mediaUrl = absoluteUrl(episodeUrl, embedMatch[1]);
        if (!mediaUrl || seen.has(mediaUrl)) continue;
        seen.add(mediaUrl);

        let streamType = "direct";
        try {
          if (new URL(mediaUrl).pathname.toLowerCase().endsWith(".m3u8")) streamType = "hls";
        } catch {
        }

        streams.push({ url: mediaUrl, streamType, audio: button.audio });
      } catch (error) {
        lastError = error;
      }
    }

    if (streams.length === 0) {
      const fallback = await resolveEmbeddedFallback(episodeUrl, episodeUrl, 0, new Set([episodeUrl]), context);
      for (const item of fallback) {
        if (!seen.has(item.url)) {
          seen.add(item.url);
          streams.push({ ...item, audio: item.audio || defaultAudio });
        }
      }
    }

    if (streams.length === 0) {
      throw lastError || new Error("Sushi Animes não oferece stream acessível para este episódio.");
    }

    const ordered = orderStreams(streams, context?.audioPreference);
    return ordered.map((entry, idx) => {
      const audioName = formatAudioLabel(entry.audio);
      return {
        id: `${episodeUrl}:${idx}`,
        url: entry.url,
        quality: idx === 0 ? "Auto" : `${audioName} (Alt)`,
        resolution: "Auto",
        title: `Sushi Animes · ${audioName}`,
        streamType: entry.streamType,
        subtitleMode: "hard",
        headers: {
          "user-agent": USER_AGENT,
          referer: episodeUrl,
        },
        raw: {
          audio: entry.audio || audioName,
          contentType: entry.streamType === "hls" ? "application/vnd.apple.mpegurl" : "video/mp4",
        },
      };
    });
  },
};
