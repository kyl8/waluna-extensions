const SITE_URL = "https://animesonlinecc.to";
const REQUEST_TIMEOUT_MS = 12000;
const MAX_SEARCH_VARIANTS = 3;

const DEFAULT_UA = "Mozilla/5.0 AnimeCaos/3.0";
const ANIDRIVE_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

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
const PLAYER_MARKER_RE = /(?:^|[-_\s])(player|video|embed|stream|episode)(?:$|[-_\s])/i;
const AD_MARKER_RE = /(?:^|[-_\s])(ad|ads|advert|advertisement|sponsor|banner|popunder)(?:$|[-_\s])|mypopads/i;
const PLAYER_ROOT_RE =
  /id=["']video_player["']|class=["'][^"']*\b(player-container|video-player|video-container|playvideo|embed-responsive|video-player-wrapper)\b/i;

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

function isAdvertisingUrl(raw) {
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
    if (!host) return true;
    return AD_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`));
  } catch {
    return true;
  }
}

function isStaticAsset(raw) {
  try {
    return STATIC_EXT_RE.test(new URL(raw).pathname);
  } catch {
    return true;
  }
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

function isAnidriveUrl(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === "anidrive.click" || host.endsWith(".anidrive.click");
  } catch {
    return false;
  }
}

function playerReferer(parentUrl, candidateUrl, policy, fallback) {
  let parent;
  let child;
  try {
    parent = new URL(parentUrl);
    child = new URL(candidateUrl);
  } catch {
    return String(policy || "").trim().toLowerCase() === "no-referrer" ? "" : fallback;
  }

  const normalized = String(policy || "").trim().toLowerCase();
  const sameOrigin =
    parent.protocol.toLowerCase() === child.protocol.toLowerCase() &&
    parent.host.toLowerCase() === child.host.toLowerCase();
  const origin = `${parent.protocol}//${parent.host}/`;
  const downgrade = parent.protocol === "https:" && child.protocol === "http:";

  switch (normalized) {
    case "no-referrer":
      return "";
    case "same-origin":
      return sameOrigin ? parentUrl : "";
    case "origin":
      return origin;
    case "origin-when-cross-origin":
      return sameOrigin ? parentUrl : origin;
    case "strict-origin":
      return downgrade ? "" : origin;
    case "strict-origin-when-cross-origin":
      if (downgrade) return "";
      return sameOrigin ? parentUrl : origin;
    case "no-referrer-when-downgrade":
      return downgrade ? "" : parentUrl;
    case "unsafe-url":
      return parentUrl;
    default:
      return fallback;
  }
}

function playerRequestHeaders(rawUrl, referer) {
  const headers = { "user-agent": DEFAULT_UA };
  if (referer) headers.referer = referer;
  if (isAnidriveUrl(rawUrl)) {
    headers["user-agent"] = ANIDRIVE_UA;
    headers.accept = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
    headers["sec-fetch-dest"] = "iframe";
    headers["sec-fetch-mode"] = "navigate";
    headers["sec-fetch-site"] = "cross-site";
  }
  return headers;
}

function mediaHeadersFor(rawUrl, referer) {
  const headers = {
    "user-agent":
      isAnidriveUrl(rawUrl) || isAnidriveUrl(referer) ? ANIDRIVE_UA : DEFAULT_UA,
  };
  if (referer) headers.referer = referer;
  return headers;
}

async function fetchPage(url, headers = {}) {
  const response = await fetch(url, {
    headers: { "user-agent": DEFAULT_UA, ...headers },
    timeoutMs: REQUEST_TIMEOUT_MS,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`AnimesOnlineCC HTTP ${response.status} for ${url}`);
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

function parseSearchHtml(html, baseUrl) {
  const items = [];
  const seen = new Set();

  const cardRe =
    /<(?:article|div)\b[^>]*class=["'][^"']*\b(?:item|result-item)\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:article|div)>/gi;
  const articleRe = /<article\b[^>]*>([\s\S]*?)<\/article>/gi;

  const extractCardLink = (block) => {
    const linkRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    let preferred = null;
    let first = null;
    let match;
    while ((match = linkRe.exec(block)) !== null) {
      const attrs = match[1];
      const href = absoluteUrl(baseUrl, getAttr(attrs, "href"));
      if (!href) continue;
      const title = stripTags(match[2]);
      const cls = getAttr(attrs, "class");
      const entry = { href, title, cls };
      if (!first && title) first = entry;
      if (/\bseries\b/i.test(cls) && title) {
        preferred = entry;
        break;
      }
      if (title) {
        preferred = entry;
      }
    }
    const chosen = preferred || first;
    if (!chosen) return;
    if (seen.has(chosen.href)) return;
    seen.add(chosen.href);

    let cover = "";
    const imgMatch = /<img\b([^>]*)>/i.exec(block);
    if (imgMatch) {
      cover = absoluteUrl(baseUrl, getAttr(imgMatch[1], "data-src") || getAttr(imgMatch[1], "src"));
    }
    items.push({
      id: chosen.href,
      title: chosen.title,
      anime_title: chosen.title,
      url: chosen.href,
      href: chosen.href,
      poster: cover || undefined,
      img_src: cover || undefined,
      dubbed: /\bdublado\b/i.test(chosen.title),
      matchType: /\bdublado\b/i.test(chosen.title) ? "dubbed" : "main",
      raw: { id: chosen.href, url: chosen.href },
    });
  };

  for (const re of [articleRe, cardRe]) {
    let match;
    while ((match = re.exec(html)) !== null) {
      extractCardLink(match[1]);
    }
  }

  // Fallback for theme variants with .data h3 a or h3 a.series
  const headingLinkRe =
    /<h3\b[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>\s*<\/h3>/gi;
  let match;
  while ((match = headingLinkRe.exec(html)) !== null) {
    const href = absoluteUrl(baseUrl, getAttr(match[1], "href"));
    const title = stripTags(match[2]);
    if (!href || !title || seen.has(href)) continue;
    seen.add(href);
    items.push({
      id: href,
      title,
      anime_title: title,
      url: href,
      href,
      dubbed: /\bdublado\b/i.test(title),
      matchType: /\bdublado\b/i.test(title) ? "dubbed" : "main",
      raw: { id: href, url: href },
    });
  }

  return items;
}

function parseDetailsHtml(html, anime) {
  const baseUrl = anime.url || SITE_URL;
  const h1Match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  const title = anime.title || (h1Match ? stripTags(h1Match[1]) : "");

  let cover = anime.poster || "";
  if (!cover) {
    const posterBlock = /class=["'][^"']*\bposter\b[^"']*["'][^>]*>[\s\S]*?<img\b([^>]*)>/i.exec(html);
    if (posterBlock) {
      cover = absoluteUrl(baseUrl, getAttr(posterBlock[1], "src") || getAttr(posterBlock[1], "data-src"));
    }
  }

  const descBlock = /class=["'][^"']*\bwp-content\b[^"']*["'][^>]*>[\s\S]*?<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(html);
  const description = descBlock ? stripTags(descBlock[1]) : "";

  const episodes = [];
  const seenUrls = new Set();
  const seenSeasonEpisodes = new Set();
  const ulRe = /<ul\b[^>]*class=["'][^"']*\bepisodios\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/gi;
  const epNumRe = /(?:epis[oó]dio|episode|ep)[\s-]*(\d+(?:\.\d+)?)/i;
  const plainNumRe = /\d+(?:\.\d+)?/;

  const canonicalUrlKey = (rawUrl) => {
    try {
      const u = new URL(rawUrl);
      u.hash = "";
      return `${u.origin}${u.pathname.replace(/\/+$/, "")}${u.search}`.toLowerCase();
    } catch {
      return String(rawUrl || "").trim().replace(/\/+$/, "").toLowerCase();
    }
  };

  const seasonMarkerRe = /<span\b[^>]*class=["'][^"']*\bse-t\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi;
  const seasonTitleRe = /(?:temporada|season)\s*(\d+)/gi;
  const findPrecedingSeason = (index) => {
    const prefix = html.slice(0, index);
    let season = 0;
    let match;
    seasonMarkerRe.lastIndex = 0;
    while ((match = seasonMarkerRe.exec(prefix)) !== null) {
      const parsed = Number.parseInt(stripTags(match[1]), 10);
      if (Number.isInteger(parsed) && parsed > 0) season = parsed;
    }
    if (season > 0) return season;
    seasonTitleRe.lastIndex = 0;
    while ((match = seasonTitleRe.exec(prefix)) !== null) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isInteger(parsed) && parsed > 0) season = parsed;
    }
    return season;
  };

  let ulIndex = 0;
  let ulMatch;
  while ((ulMatch = ulRe.exec(html)) !== null) {
    ulIndex += 1;
    let season = findPrecedingSeason(ulMatch.index);
    if (season <= 0) season = ulIndex;

    const liRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
    let liMatch;
    while ((liMatch = liRe.exec(ulMatch[1])) !== null) {
      const liHtml = liMatch[1];
      const epLinkMatch =
        /class=["'][^"']*\bepisodiotitle\b[^"']*["'][^>]*>[\s\S]*?<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(liHtml) ||
        /<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(liHtml);
      if (!epLinkMatch) continue;

      const href = absoluteUrl(baseUrl, getAttr(epLinkMatch[1], "href"));
      if (!href) continue;
      const urlKey = canonicalUrlKey(href);
      if (seenUrls.has(urlKey)) continue;

      const epTitle = stripTags(epLinkMatch[2]);
      const numMatch = /class=["'][^"']*\bnumerando\b[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i.exec(liHtml);
      const numberText = numMatch ? stripTags(numMatch[1]) : "";

      let num = 0;
      const combinedMatch = epNumRe.exec(`${numberText} ${epTitle}`);
      if (combinedMatch) {
        num = Number.parseFloat(combinedMatch[1]);
      } else {
        const plainMatch = plainNumRe.exec(numberText);
        if (plainMatch) {
          num = Number.parseFloat(plainMatch[0]);
        } else {
          const titleNum = epNumRe.exec(epTitle);
          if (titleNum) num = Number.parseFloat(titleNum[1]);
        }
      }

      const safeNum = Number.isFinite(num) ? num : 0;
      const epSeasonKey = `${season}:${safeNum}`;
      if (safeNum > 0 && seenSeasonEpisodes.has(epSeasonKey)) continue;
      seenUrls.add(urlKey);
      if (safeNum > 0) seenSeasonEpisodes.add(epSeasonKey);

      episodes.push({
        id: href,
        number: safeNum,
        season: season > 0 ? season : undefined,
        title: epTitle || (safeNum > 0 ? `Episódio ${safeNum}` : "Episódio"),
        url: href,
        raw: {
          id: href,
          animeId: anime.id || baseUrl,
          season: season > 0 ? season : undefined,
          number: safeNum,
        },
      });
    }
  }

  if (episodes.length === 0) {
    const hasPlayer =
      extractOptionPlayers(html, baseUrl).length > 0 ||
      /<iframe\b[^>]*src=["'][^"']*(?:blogger|anidrive|player|embed)/i.test(html);
    if (hasPlayer || /\/(?:filme|episodio)\//i.test(baseUrl)) {
      episodes.push({
        id: baseUrl,
        number: 1,
        season: 1,
        title: title || "Episódio 1",
        url: baseUrl,
        href: baseUrl,
        raw: { id: baseUrl, url: baseUrl, season: 1 },
      });
    } else {
      throw new Error("Nenhum episódio encontrado no AnimesOnlineCC.");
    }
  }

  return {
    ...(typeof anime === "object" && anime ? anime : {}),
    id: anime.id || baseUrl,
    title,
    url: baseUrl,
    poster: cover || undefined,
    description: description || undefined,
    episodes,
  };
}

function parseBloggerPayload(bodyText, referer) {
  const heights = { 7: 240, 18: 360, 22: 720, 37: 1080 };
  for (const rawLine of String(bodyText || "").split("\n")) {
    const line = rawLine.trim();
    if (!line.startsWith("[[")) continue;
    let rows;
    try {
      rows = JSON.parse(line);
    } catch {
      continue;
    }
    if (!Array.isArray(rows)) continue;

    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 3 || row[1] !== "WcwnYd") continue;
      if (typeof row[2] !== "string") continue;
      let fields;
      try {
        fields = JSON.parse(row[2]);
      } catch {
        continue;
      }
      if (!Array.isArray(fields) || fields.length < 3) continue;
      if (Number(fields[0]) === 2) {
        throw new Error("Vídeo indisponível no Blogger.");
      }
      const formats = Array.isArray(fields[2]) ? fields[2] : [];
      const candidates = [];
      for (const fmt of formats) {
        if (!Array.isArray(fmt) || fmt.length < 2) continue;
        const streamUrl = absoluteUrl("https://www.blogger.com/", fmt[0]);
        const tags = Array.isArray(fmt[1]) ? fmt[1] : [];
        if (!streamUrl || tags.length === 0) continue;
        candidates.push({ url: streamUrl, height: heights[Number(tags[0])] || 0 });
      }
      candidates.sort((a, b) => b.height - a.height);
      if (candidates.length > 0) {
        return candidates.map((entry) => ({
          url: entry.url,
          streamType: "direct",
          quality: entry.height > 0 ? `${entry.height}p` : "Auto",
          headers: { referer, "user-agent": ANIDRIVE_UA },
        }));
      }
    }
  }
  return [];
}

async function resolveBlogger(embedUrl) {
  const parsed = new URL(embedUrl);
  const token = parsed.searchParams.get("token");
  if (!token) throw new Error("Player Blogger sem identificador de vídeo.");

  const requestArg = JSON.stringify([token, null, false]);
  const batch = JSON.stringify([[["WcwnYd", requestArg, null, "generic"]]]);
  const endpoint = `${parsed.protocol}//${parsed.host}/_/BloggerVideoPlayerUi/data/batchexecute?rpcids=WcwnYd`;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "user-agent": ANIDRIVE_UA,
        "content-type": "application/x-www-form-urlencoded",
        referer: embedUrl,
      },
      body: `f.req=${encodeURIComponent(batch)}`,
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
    const text = await response.text();
    if (response.ok) {
      const streams = parseBloggerPayload(text, embedUrl);
      if (streams.length > 0) return streams;
    }
  } catch {
  }

  // Fallback: extract googlevideo playback URLs directly from the Blogger embed HTML
  const { text: html } = await fetchPage(embedUrl, { "user-agent": ANIDRIVE_UA });
  const directMatches = [
    ...html.matchAll(/https?:\\?\/\\?\/[^"'\s\\]+googlevideo\.com[^"'\s\\]*(?:\\u0026|&)[^"'\s]*/gi),
  ];
  const seen = new Set();
  const fallbackStreams = [];
  for (const m of directMatches) {
    const url = absoluteUrl(embedUrl, m[0]);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    fallbackStreams.push({
      url,
      streamType: "direct",
      quality: "Auto",
      headers: { referer: embedUrl, "user-agent": ANIDRIVE_UA },
    });
  }
  if (fallbackStreams.length > 0) return fallbackStreams;
  throw new Error("Blogger não retornou streams válidos.");
}

function extractPlayerCandidates(html, pageUrl) {
  const hasRoot = PLAYER_ROOT_RE.test(html);
  const candidates = [];
  const fallbackSemantic = [];
  const seen = new Set();

  const tagRe = /<(iframe|video|source)\b([^>]*)>/gi;
  let match;
  while ((match = tagRe.exec(html)) !== null) {
    const attrs = match[2];
    const surrounding = html.slice(Math.max(0, match.index - 220), match.index);
    if (AD_MARKER_RE.test(surrounding)) continue;

    const raw = getAttr(attrs, "src") || getAttr(attrs, "data-src");
    const resolved = absoluteUrl(pageUrl, raw);
    if (!resolved || isAdvertisingUrl(resolved) || seen.has(resolved)) continue;
    seen.add(resolved);

    const entry = { url: resolved, referrerPolicy: getAttr(attrs, "referrerpolicy") };
    candidates.push(entry);

    const marker = [
      getAttr(attrs, "id"),
      getAttr(attrs, "class"),
      getAttr(attrs, "name"),
      getAttr(attrs, "title"),
      getAttr(attrs, "data-player"),
      getAttr(attrs, "data-role"),
    ]
      .filter(Boolean)
      .join(" ");
    if (PLAYER_MARKER_RE.test(marker)) fallbackSemantic.push(entry);
  }

  let selected =
    !hasRoot && candidates.length > 1 && fallbackSemantic.length > 0 ? fallbackSemantic : candidates;

  const metaVideoRe = /<meta\b([^>]*property=["']og:video(?::url)?["'][^>]*)>/gi;
  let metaMatch;
  while ((metaMatch = metaVideoRe.exec(html)) !== null) {
    const metaUrl = absoluteUrl(pageUrl, getAttr(metaMatch[1], "content"));
    if (metaUrl && !isAdvertisingUrl(metaUrl) && !isStaticAsset(metaUrl) && !seen.has(metaUrl)) {
      seen.add(metaUrl);
      selected = [...selected, { url: metaUrl, referrerPolicy: "" }];
    }
  }

  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  const jsMediaRe = /(?:file|src|source)["']?\s*[:=]\s*["']((?:https?:|\\u0068ttps?:|\\x68ttps?:)[^"']+)["']/gi;
  const atobMediaRe = /\batob\(\s*["']([A-Za-z0-9+/=]{12,})["']\s*\)/gi;
  const scanScriptText = (body) => {
    let mediaMatch;
    while ((mediaMatch = jsMediaRe.exec(body)) !== null) {
      const candidate = absoluteUrl(pageUrl, mediaMatch[1]);
      if (!candidate || isAdvertisingUrl(candidate) || isStaticAsset(candidate) || seen.has(candidate)) {
        continue;
      }
      seen.add(candidate);
      selected = [...selected, { url: candidate, referrerPolicy: "" }];
    }
    let atobMatch;
    while ((atobMatch = atobMediaRe.exec(body)) !== null) {
      try {
        const candidate = absoluteUrl(pageUrl, atob(atobMatch[1]));
        if (candidate && !isAdvertisingUrl(candidate) && !isStaticAsset(candidate) && !seen.has(candidate)) {
          seen.add(candidate);
          selected = [...selected, { url: candidate, referrerPolicy: "" }];
        }
      } catch {
      }
    }
  };

  let scriptMatch;
  while ((scriptMatch = scriptRe.exec(html)) !== null) {
    const rawScript = scriptMatch[1];
    scanScriptText(rawScript);
    const unpacked = unpackPackedScripts(rawScript);
    if (unpacked) scanScriptText(unpacked);
  }
  return selected;
}

function unpackPackedScripts(scriptText) {
  const packerRe =
    /eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]*?\}\(\s*'((?:\\'|[^'])*)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*'((?:\\'|[^'])*)'\.split\(['"]\|['"]\)/g;
  const parts = [];
  let match;
  while ((match = packerRe.exec(String(scriptText || ""))) !== null) {
    const payload = match[1].replace(/\\'/g, "'").replace(/\\\\/g, "\\");
    const radix = Number.parseInt(match[2], 10);
    let count = Number.parseInt(match[3], 10);
    const words = match[4].replace(/\\'/g, "'").split("|");
    if (!Number.isFinite(radix) || radix < 2 || radix > 62) continue;
    const encodeToken = (c) => {
      const head = c < radix ? "" : encodeToken(Math.floor(c / radix));
      const rem = c % radix;
      const tail =
        rem > 35
          ? String.fromCharCode(rem + 29)
          : rem.toString(Math.min(radix, 36));
      return head + tail;
    };
    const dict = Object.create(null);
    while (count--) {
      const key = encodeToken(count);
      dict[key] = words[count] || key;
    }
    parts.push(payload.replace(/\b\w+\b/g, (word) => (word in dict ? dict[word] : word)));
  }
  return parts.join("\n");
}

function isSecurityChallenge(html) {
  return /performing security verification|cf-browser-verification|just a moment\.\.\./i.test(html);
}

async function resolvePage(targetUrl, referer, depth, attempted = new Set(), context = {}) {
  if (depth > 3) throw new Error("Player externo não reconhecido.");
  if (isAdvertisingUrl(targetUrl)) throw new Error("URL de anúncio ignorada.");

  try {
    const parsed = new URL(targetUrl);
    if (
      (parsed.hostname === "blogger.com" || parsed.hostname.endsWith(".blogger.com")) &&
      parsed.pathname === "/video.g"
    ) {
      return await resolveBlogger(targetUrl);
    }
  } catch {
  }

  let text = "";
  let response = null;
  let fetchError = null;
  try {
    const fetched = await fetchPage(targetUrl, playerRequestHeaders(targetUrl, referer));
    response = fetched.response;
    text = fetched.text;
  } catch (error) {
    fetchError = error;
  }

  if (text && !isSecurityChallenge(text)) {
    const headers = mediaHeadersFor(targetUrl, referer);
    if (text.trimStart().startsWith("#EXTM3U")) {
      return [{ url: targetUrl, streamType: "hls", quality: "Auto", headers }];
    }
    const contentType = String(response?.headers?.get("content-type") || "").toLowerCase();
    if (contentType.startsWith("video/")) {
      return [{ url: targetUrl, streamType: "direct", quality: "Auto", headers }];
    }

    const candidates = extractPlayerCandidates(text, targetUrl);
    let lastError = null;
    for (const candidate of candidates) {
      if (candidate.url === targetUrl || attempted.has(candidate.url)) continue;
      attempted.add(candidate.url);
      const nextReferer = playerReferer(targetUrl, candidate.url, candidate.referrerPolicy, targetUrl);
      try {
        const streams = await resolvePage(candidate.url, nextReferer, depth + 1, attempted, context);
        if (streams.length > 0) return streams;
      } catch (error) {
        lastError = error;
      }
    }

    const rendered = tryBrowserInspect(targetUrl, referer, attempted, context);
    for (const candidate of rendered.candidates) {
      attempted.add(candidate.url);
      const nextReferer = playerReferer(targetUrl, candidate.url, candidate.referrerPolicy, targetUrl);
      try {
        const streams = await resolvePage(candidate.url, nextReferer, depth + 1, attempted, context);
        if (streams.length > 0) return streams;
      } catch (error) {
        lastError = error;
      }
    }

    throw lastError || rendered.error || new Error("AnimesOnlineCC não encontrou stream reproduzível para este episódio.");
  }

  if (text && isSecurityChallenge(text)) {
    throw new Error("Player bloqueado por verificação de segurança.");
  }

  const rendered = tryBrowserInspect(targetUrl, referer, attempted, context);
  for (const candidate of rendered.candidates) {
    attempted.add(candidate.url);
    const nextReferer = playerReferer(targetUrl, candidate.url, candidate.referrerPolicy, targetUrl);
    const streams = await resolvePage(candidate.url, nextReferer, depth + 1, attempted, context);
    if (streams.length > 0) return streams;
  }
  throw fetchError || rendered.error || new Error("Falha ao carregar player.");
}

function tryBrowserInspect(pageUrl, referer, attempted, context) {
  if (typeof context?.browser?.inspect !== "function") {
    return { candidates: [], error: null };
  }
  try {
    const res = context.browser.inspect(pageUrl, { referer, timeoutMs: 10000 });
    if (!res?.available) return { candidates: [], error: null };
    if (res.blocked) {
      return { candidates: [], error: new Error("Player bloqueado por verificação de segurança.") };
    }
    const candidates = [];
    for (const entry of Array.isArray(res.urls) ? res.urls : []) {
      const nextUrl = absoluteUrl(pageUrl, entry?.url);
      if (!nextUrl || nextUrl === pageUrl || attempted.has(nextUrl) || isAdvertisingUrl(nextUrl)) {
        continue;
      }
      candidates.push({ url: nextUrl, referrerPolicy: String(entry?.referrerPolicy || "") });
    }
    return {
      candidates,
      error: res.error ? new Error(res.error) : null,
    };
  } catch (error) {
    return { candidates: [], error };
  }
}

function formatAudioLabel(audio) {
  const lower = String(audio || "").toLowerCase();
  if (lower.includes("dub")) return "Dublado";
  if (lower.includes("leg")) return "Legendado";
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

function extractOptionPlayers(html, episodeUrl) {
  const options = [];
  const navMatch =
    /(?:class=["'][^"']*\b(?:sourceslist|options)\b[^"']*["'][\s\S]*?<\/(?:ul|div|nav)>)/i.exec(html);
  const scope = navMatch ? navMatch[0] : html;
  const linkRe = /<a\b([^>]*href=["']#([^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = linkRe.exec(scope)) !== null) {
    const optionId = match[2];
    const audio = stripTags(match[3]).toLowerCase();
    const idRe = new RegExp(`id=["']${optionId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*>`, "i");
    const idMatch = idRe.exec(html);
    if (!idMatch) continue;
    const rest = html.slice(idMatch.index + idMatch[0].length, idMatch.index + idMatch[0].length + 6000);
    const nextOption = /\bid=["']option-\d+["']/i.exec(rest);
    const block = nextOption ? rest.slice(0, nextOption.index) : rest;
    const frameMatch = /<(?:iframe|video|source)\b([^>]*)>/i.exec(block);
    if (!frameMatch) continue;
    const frameUrl = absoluteUrl(episodeUrl, getAttr(frameMatch[1], "src") || getAttr(frameMatch[1], "data-src"));
    if (!frameUrl) continue;
    options.push({
      frameUrl,
      referrerPolicy: getAttr(frameMatch[1], "referrerpolicy"),
      audio,
    });
  }
  return options;
}

async function resolveAnimeUrl(input) {
  if (typeof input === "string") return absoluteUrl(SITE_URL, input) || "";
  for (const val of [input?.url, input?.href, input?.id, input?.raw?.url]) {
    const u = absoluteUrl(SITE_URL, val);
    if (u) return u;
  }
  throw new Error("AnimesOnlineCC: URL do anime inválida.");
}

export default {
  id: "onlinecc",
  name: "AnimesOnlineCC",
  version: "1.0.1",
  hasImages: true,

  async search(query, context = {}) {
    const queries = buildSearchQueries(query, context);
    const out = [];
    const seen = new Set();

    for (const term of queries) {
      const searchUrl = `${SITE_URL}/search/${encodeURIComponent(term).replace(/%20/g, "+")}`;
      try {
        const { text } = await fetchPage(searchUrl);
        for (const item of parseSearchHtml(text, SITE_URL)) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          out.push(item);
        }
        if (out.length > 0) break;
      } catch (error) {
        console.error(`[onlinecc] search failed for "${term}":`, error?.message || error);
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
    if (!episodeUrl) throw new Error("AnimesOnlineCC: URL do episódio inválida.");

    const { text } = await fetchPage(episodeUrl);
    const options = extractOptionPlayers(text, episodeUrl);
    let resolved = [];
    let lastError = null;

    if (options.length > 0) {
      for (const option of options) {
        try {
          const referer = playerReferer(episodeUrl, option.frameUrl, option.referrerPolicy, episodeUrl);
          const streams = await resolvePage(option.frameUrl, referer, 0, new Set([option.frameUrl]), context);
          for (const stream of streams) {
            resolved.push({ ...stream, audio: option.audio });
          }
        } catch (error) {
          lastError = error;
        }
      }
    }

    if (resolved.length === 0) {
      try {
        resolved = await resolvePage(episodeUrl, episodeUrl, 0, new Set([episodeUrl]), context);
      } catch (error) {
        throw lastError || error;
      }
    }

    const ordered = orderStreams(resolved, context?.audioPreference);
    const seen = new Set();
    const out = [];
    for (let idx = 0; idx < ordered.length; idx += 1) {
      const entry = ordered[idx];
      if (!entry.url || seen.has(entry.url)) continue;
      seen.add(entry.url);
      const audioName = formatAudioLabel(entry.audio);
      const resolution = entry.quality || "Auto";
      const qualityKey = out.length > 0 && resolution === "Auto" ? `${audioName} (Alt)` : resolution;
      out.push({
        id: `${episodeUrl}:${idx}`,
        url: entry.url,
        quality: qualityKey,
        resolution,
        title: `AnimesOnlineCC · ${audioName}`,
        streamType: entry.streamType === "hls" ? "hls" : "direct",
        subtitleMode: "hard",
        headers: entry.headers || {},
        raw: {
          audio: entry.audio || audioName,
          contentType: entry.streamType === "hls" ? "application/vnd.apple.mpegurl" : "video/mp4",
        },
      });
    }
    if (out.length === 0) {
      throw lastError || new Error("AnimesOnlineCC não encontrou stream para este episódio.");
    }
    return out;
  },
};
