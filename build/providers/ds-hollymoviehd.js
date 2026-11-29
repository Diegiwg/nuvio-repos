var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __hasOwnProp = Object.prototype.hasOwnProperty;
function __accessProp(key) {
  return this[key];
}
var __toCommonJS = (from) => {
  var entry = (__moduleCache ??= new WeakMap).get(from), desc;
  if (entry)
    return entry;
  entry = __defProp({}, "__esModule", { value: true });
  if (from && typeof from === "object" || typeof from === "function") {
    for (var key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(entry, key))
        __defProp(entry, key, {
          get: __accessProp.bind(from, key),
          enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
        });
  }
  __moduleCache.set(from, entry);
  return entry;
};
var __moduleCache;
var __returnValue = (v) => v;
function __exportSetter(name, newValue) {
  this[name] = __returnValue.bind(null, newValue);
}
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true,
      set: __exportSetter.bind(all, name)
    });
};

// src/providers/ds-hollymoviehd.ts
var exports_ds_hollymoviehd = {};
__export(exports_ds_hollymoviehd, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_ds_hollymoviehd);

// src/lib/http.ts
function request(url, options, baseHeaders) {
  const opts = options || {};
  if (typeof fetch !== "function")
    return Promise.reject(new Error("fetch unavailable"));
  const headers = {};
  const names = Object.keys(baseHeaders || {});
  for (let i = 0;i < names.length; i++)
    headers[names[i]] = baseHeaders[names[i]];
  const extra = Object.keys(opts.headers || {});
  for (let i = 0;i < extra.length; i++)
    headers[extra[i]] = (opts.headers || {})[extra[i]];
  return fetch(url, {
    method: opts.method || "GET",
    headers,
    body: opts.body
  }).then(function(res) {
    if (res.ok === false || res.status && res.status >= 400) {
      throw new Error("HTTP " + res.status);
    }
    if (typeof res.text !== "function")
      return "";
    return res.text();
  });
}
function requestJson(url, options, baseHeaders) {
  return request(url, options, baseHeaders).then(function(text) {
    if (typeof text === "string")
      return JSON.parse(text);
    return text;
  });
}

// src/lib/matching.ts
function normalizeTitle(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\b(the|season|movie|part)\b/g, " ").replace(/\s+/g, " ").trim();
}
function normalizeQuality(value) {
  const match = String(value || "").match(/(\d{3,4})/);
  const pixels = match ? parseInt(match[1], 10) : 0;
  if (pixels >= 2160)
    return "4k";
  if (pixels >= 1080)
    return "1080p";
  if (pixels >= 720)
    return "720p";
  if (pixels >= 480)
    return "480p";
  if (pixels >= 360)
    return "360p";
  return "1080p";
}
function pickByTitle(rows, wanted, getName) {
  const target = normalizeTitle(wanted);
  let best = null;
  let bestScore = 0;
  for (let i = 0;i < rows.length; i++) {
    const row = rows[i];
    const name = normalizeTitle(getName ? getName(row) : row && (row.title || row.name));
    if (!name)
      continue;
    const score = name === target ? 100 : name.indexOf(target) === 0 || target.indexOf(name) === 0 ? 75 : name.indexOf(target) !== -1 || target.indexOf(name) !== -1 ? 55 : 0;
    if (score > bestScore) {
      bestScore = score;
      best = row;
    }
  }
  return bestScore >= 50 ? best : null;
}

// src/lib/tmdb.ts
var TMDB_KEYS = [
  "439c478a771f35c05022f9feabcca01c",
  "d64117f26031a428449f102ced3aba73"
];
var TMDB = "https://api.tmdb.org/3";
function typePath(mediaType) {
  return String(mediaType).toLowerCase().indexOf("movie") !== -1 ? "movie" : "tv";
}
function resolveTitle(tmdbId, mediaType, keys, baseHeaders) {
  const id = String(tmdbId || "");
  if (id.indexOf("tt") === 0) {
    return requestJson("https://v3-cinemeta.strem.io/meta/" + (typePath(mediaType) === "movie" ? "movie" : "series") + "/" + id + ".json", {}, baseHeaders).then(function(data) {
      return data && data.meta && data.meta.name || "";
    }).catch(function() {
      return "";
    });
  }
  if (!/^\d+$/.test(id))
    return Promise.resolve(id);
  let index = 0;
  function next() {
    if (index >= keys.length)
      return Promise.resolve("");
    const url = TMDB + "/" + typePath(mediaType) + "/" + id + "?api_key=" + keys[index++] + "&language=en-US";
    return requestJson(url, {}, baseHeaders).then(function(data) {
      if (!data || data.success === false)
        return next();
      return data.title || data.name || data.original_title || data.original_name || "";
    }).catch(function() {
      return next();
    });
  }
  return next();
}

// src/lib/stream.ts
function join(list, limit) {
  if (!list || !list.length)
    return "";
  return list.slice(0, limit).join(", ");
}
function describe(media, source, quality) {
  const parts = [];
  parts.push(media.title || "Unknown");
  if (media.year)
    parts.push("(" + media.year + ")");
  parts.push("• " + quality);
  if (source)
    parts.push("• " + source);
  if (media.rating)
    parts.push("★ " + media.rating);
  if (media.runtime)
    parts.push(media.runtime + "min");
  if (media.genres && media.genres.length)
    parts.push("• " + join(media.genres, 3));
  if (media.cast && media.cast.length)
    parts.push("• " + join(media.cast, 3));
  return parts.join(" ");
}
function truncate(text, max) {
  if (text.length <= max)
    return text;
  return text.slice(0, max - 1) + "…";
}
function formatName(config, stream) {
  const parts = [config.name + " " + stream.quality];
  if (stream.server)
    parts.push("\uD83E\uDDE9 " + stream.server);
  if (stream.audioLanguages && stream.audioLanguages.length) {
    parts.push("\uD83D\uDD0A " + stream.audioLanguages.slice(0, 3).join("/"));
  }
  if (stream.subtitleLanguages && stream.subtitleLanguages.length) {
    parts.push("\uD83D\uDCAC " + stream.subtitleLanguages.slice(0, 4).join("/"));
  } else if (stream.subtitles && stream.subtitles.length) {
    parts.push("\uD83D\uDCAC " + stream.subtitles.length);
  }
  if (stream.bitrate)
    parts.push("\uD83D\uDCF6 " + stream.bitrate);
  if (stream.codec)
    parts.push("\uD83C\uDF9E " + stream.codec);
  if (stream.hdr)
    parts.push("✨ " + stream.hdr);
  if (stream.expiresIn)
    parts.push("⏳ " + stream.expiresIn);
  if (stream.encrypted)
    parts.push("\uD83D\uDD12 AES");
  if (stream.latency)
    parts.push("✅ " + stream.latency);
  if (config.nameStyle === "rich")
    return truncate(parts.join(" • "), 170);
  return truncate(parts.slice(0, 5).join(" • "), 130);
}
function applySourceInfo(config, stream, source) {
  if (!source)
    return stream;
  const updated = Object.assign({}, stream);
  const audio = source.audioLanguages || source.audio || source.lang || source.language;
  if (audio) {
    updated.audioLanguages = Array.isArray(audio) ? audio : [String(audio)];
  }
  const captions = source.subtitleLanguages || source.subtitles || source.captions || source.subs;
  if (captions) {
    if (Array.isArray(captions) && captions.length && typeof captions[0] === "string") {
      updated.subtitleLanguages = captions;
    } else if (Array.isArray(captions) && !updated.subtitleLanguages) {
      updated.subtitleLanguages = captions.map(function(item) {
        return item && (item.label || item.lang || item.language) || "sub";
      });
    }
  }
  if (source.size || source.filesize)
    updated.size = String(source.size || source.filesize);
  if (source.codec)
    updated.codec = String(source.codec);
  if (source.hdr || source.dolby)
    updated.hdr = String(source.hdr || source.dolby);
  if (source.encrypted)
    updated.encrypted = true;
  if (source.fansub || source.server || source.provider) {
    updated.server = String(source.fansub || source.server || source.provider);
  }
  if (source.quality || source.resolution) {
    updated.quality = normalizeQuality(String(source.quality || source.resolution));
  }
  updated.name = formatName(config, updated);
  return updated;
}
function makeStream(config, url, quality, source, headers, media, subtitles) {
  const q = normalizeQuality(quality);
  const label = describe(media, source || config.name, q);
  const overview = media.overview ? String(media.overview).slice(0, 300) : "";
  const description = [label, overview, media.poster ? "Poster: " + media.poster : ""].filter(function(part) {
    return !!part;
  }).join(" — ");
  const finalSubs = subtitles || [];
  const stream = {
    id: config.id + ":" + encodeURIComponent(String(url).slice(0, 180)),
    name: config.name + " " + q,
    server: source || "",
    title: label,
    description,
    url,
    quality: q,
    format: /\.m3u8/i.test(String(url)) ? "m3u8" : "mp4",
    type: /\.m3u8/i.test(String(url)) ? "m3u8" : "mp4",
    headers: headers || {},
    provider: config.id,
    subtitles: finalSubs,
    poster: media.poster || "",
    year: media.year || "",
    overview,
    genres: media.genres || [],
    rating: media.rating || null,
    runtime: media.runtime || null,
    cast: media.cast || []
  };
  stream.name = formatName(config, stream);
  return stream;
}

// src/lib/page-meta.ts
function parsePageMeta(html) {
  const result = {
    title: "",
    description: "",
    poster: "",
    duration: "",
    audio: [],
    subtitles: [],
    quality: "",
    size: ""
  };
  if (!html)
    return result;
  function tag(property) {
    const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`<meta[^>]+(?:property|name)=["']` + escaped + `["'][^>]+content=["']([^"']+)`, "i");
    const match = re.exec(html);
    return match ? match[1] : "";
  }
  result.title = tag("og:title") || tag("twitter:title");
  result.description = tag("og:description") || tag("description");
  result.poster = tag("og:image") || tag("twitter:image");
  const audioMatch = /(?:audio|dub(?:bed)?|linguagem)[^:]{0,20}:\s*([A-Za-zÀ-ÿ,/ -]{2,60})/i.exec(html);
  if (audioMatch)
    result.audio = audioMatch[1].split(/[,/]/).map(function(x) {
      return x.trim();
    });
  const subMatch = /(?:subtitles?|legendas)[^:]{0,20}:\s*([A-Za-zÀ-ÿ,/ -]{2,80})/i.exec(html);
  if (subMatch)
    result.subtitles = subMatch[1].split(/[,/]/).map(function(x) {
      return x.trim();
    });
  const durationMatch = /(?:duration|duração)[^:]{0,10}:\s*([0-9]{1,3}\s*(?:min|minutos|h))/i.exec(html);
  if (durationMatch)
    result.duration = durationMatch[1];
  const qualityMatch = /(2160p|1080p|720p|480p|4K)/i.exec(html);
  if (qualityMatch)
    result.quality = qualityMatch[1].toLowerCase();
  const sizeMatch = /([0-9]+(?:\.[0-9]+)?\s*(?:GB|MB))/i.exec(html);
  if (sizeMatch)
    result.size = sizeMatch[1];
  const jsonLd = /<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (jsonLd) {
    try {
      const data = JSON.parse(jsonLd[1]);
      if (data && data.name && !result.title)
        result.title = data.name;
      if (data && data.description && !result.description)
        result.description = data.description;
      if (data && data.image && !result.poster) {
        result.poster = typeof data.image === "string" ? data.image : data.image.url || "";
      }
      if (data && data.duration && !result.duration)
        result.duration = String(data.duration);
    } catch (err) {}
  }
  return result;
}

// src/lib/preflight.ts
var MAX_STREAMS = 4;
function probe(url, headers) {
  if (typeof fetch !== "function")
    return Promise.resolve(null);
  const start = Date.now();
  return fetch(url, { headers: headers || {} }).then(function(res) {
    if (res.ok === false || res.status && res.status >= 400) {
      throw new Error("HTTP " + res.status);
    }
    return res.text().then(function(body) {
      return { status: res.status, body, latency: Date.now() - start };
    });
  });
}
function attr(line, key) {
  const quoted = new RegExp(key + '="([^"]*)"').exec(line);
  if (quoted && quoted[1])
    return quoted[1];
  const plain = new RegExp(key + "=([^,^\\s]+)").exec(line);
  return plain && plain[1] ? plain[1] : "";
}
function qualityFromResolution(resolution) {
  const match = String(resolution || "").match(/(\d+)x(\d+)/);
  if (!match)
    return "";
  const height = parseInt(match[2], 10);
  if (height >= 2160)
    return "4k";
  if (height >= 1080)
    return "1080p";
  if (height >= 720)
    return "720p";
  if (height >= 480)
    return "480p";
  return "";
}
function parseManifest(body) {
  const audio = [];
  const subtitles = [];
  const mediaRegex = /#EXT-X-MEDIA:([^\n]+)/g;
  let match;
  while ((match = mediaRegex.exec(body)) !== null) {
    const line = match[1];
    const type = attr(line, "TYPE");
    const label = attr(line, "NAME");
    const language = attr(line, "LANGUAGE");
    const value = language && language !== "und" ? language : label || type;
    if (!value)
      continue;
    if (type === "AUDIO" && audio.indexOf(value) === -1)
      audio.push(value);
    if (type === "SUBTITLES" && subtitles.indexOf(value) === -1)
      subtitles.push(value);
  }
  let bandwidth = 0;
  let resolution = "";
  let codec = "";
  let bestHeight = 0;
  const variants = /#EXT-X-STREAM-INF:([^\n]+)/g;
  let streamMatch;
  while ((streamMatch = variants.exec(body)) !== null) {
    const line = streamMatch[1];
    const currentResolution = attr(line, "RESOLUTION");
    const heightMatch = /(\d+)x(\d+)/.exec(currentResolution);
    const height = heightMatch ? parseInt(heightMatch[2], 10) : 0;
    const currentBandwidth = parseInt(attr(line, "BANDWIDTH") || "0", 10);
    if (height > bestHeight || height === bestHeight && currentBandwidth > bandwidth) {
      bestHeight = height;
      bandwidth = currentBandwidth;
      resolution = currentResolution;
      codec = attr(line, "CODECS");
    }
  }
  return {
    quality: qualityFromResolution(resolution),
    audio,
    subtitles,
    bitrate: bandwidth > 0 ? (bandwidth / 1e6).toFixed(1) + "Mbps" : "",
    codec: codec ? codec.split(",")[0] : "",
    hdr: /dvh1|dvhe|hvc1|hev1/.test(codec),
    encrypted: /#EXT-X-KEY:METHOD=AES-128/.test(body)
  };
}
function enrich(stream, result, config) {
  const info = parseManifest(result.body);
  const updated = Object.assign({}, stream);
  updated.quality = info.quality || stream.quality;
  updated.latency = result.latency + "ms";
  if (info.audio.length)
    updated.audioLanguages = info.audio;
  if (info.subtitles.length)
    updated.subtitleLanguages = info.subtitles;
  if (info.bitrate)
    updated.bitrate = info.bitrate;
  if (info.codec)
    updated.codec = info.codec;
  if (info.hdr)
    updated.hdr = "HDR/DV";
  updated.encrypted = info.encrypted;
  updated.description = (stream.description || "") + " — pre-flight OK (" + result.latency + "ms)";
  updated.name = formatName(config, updated);
  return updated;
}
function preflightStreams(streams, config) {
  if (!config || config.allow_pre_fetch !== true || !Array.isArray(streams)) {
    return Promise.resolve(streams || []);
  }
  const selected = streams.slice(0, MAX_STREAMS);
  const tasks = selected.map(function(stream) {
    return probe(stream.url, stream.headers).then(function(result) {
      if (!result || result.body.indexOf("#EXTM3U") === -1)
        return null;
      if (/disable (?:it |your )?(?:cloudflare )?(?:warp )?vpn|please disable|vpn detected|proxy detected|use classroom\.best/i.test(result.body)) {
        return null;
      }
      return enrich(stream, result, config);
    }).catch(function() {
      return null;
    });
  });
  return Promise.all(tasks).then(function(results) {
    const checked = [];
    results.forEach(function(item) {
      if (item)
        checked.push(item);
    });
    return checked.length ? checked : streams;
  });
}

// src/providers/ds-hollymoviehd.ts
var config = {
  id: "ds-hollymoviehd",
  name: "HollyMovieHD",
  base: "https://yeshd.net",
  supportedTypes: ["movie", "tv"],
  contentLanguage: ["en"],
  formats: ["m3u8"],
  allow_pre_fetch: false,
  nameStyle: "rich",
  hasCustomEnricher: true
};
var HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " + "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "application/json, text/html, */*",
  Referer: config.base + "/"
};
var EMBED_HEADERS = {
  "User-Agent": HEADERS["User-Agent"],
  Accept: "text/html,application/json, */*",
  Referer: config.base + "/"
};
var FORM_TYPE = "application/x-www-form-urlencoded; charset=UTF-8";
function wantedType(mediaType) {
  return String(mediaType).toLowerCase().indexOf("movie") !== -1 ? "movie" : "tv";
}
function keys(userConfig) {
  if (userConfig && userConfig.tmdbApiKey)
    return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length)
    return userConfig.tmdbKeys;
  return TMDB_KEYS;
}
function decodeEntities(value) {
  let text = String(value || "");
  text = text.replace(/&#(\d+);/g, function(_all, code) {
    return String.fromCharCode(parseInt(code, 10));
  });
  const named = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " "
  };
  return text.replace(/&(amp|lt|gt|quot|apos|nbsp);/gi, function(all, key) {
    return named[key.toLowerCase()] || all;
  });
}
function attr2(html, name) {
  const match = new RegExp(name + '="([^"]{1,300})"', "i").exec(String(html || ""));
  return match && match[1] ? match[1] : "";
}
function pageTitle(html) {
  const match = /<title>([^<]{1,200})<\/title>/i.exec(String(html || ""));
  return match && match[1] ? match[1] : "";
}
function csrfToken(html) {
  const match = /id=["']csrf_token["']\s+value=["']([^"']+)["']/i.exec(String(html || ""));
  return match && match[1] ? match[1] : "";
}
function resolveUrl(value, base) {
  const url = String(value || "");
  if (/^https?:\/\//i.test(url))
    return url;
  const origin = /^(https?:\/\/[^/]+)/i.exec(String(base || ""));
  if (url.indexOf("/") === 0)
    return (origin ? origin[1] : "") + url;
  return String(base || "").replace(/\/[^/]*$/, "/") + url;
}
function form(params) {
  const parts = [];
  const names = Object.keys(params || {});
  for (let i = 0;i < names.length; i++) {
    parts.push(encodeURIComponent(names[i]) + "=" + encodeURIComponent(String(params[names[i]] || "")));
  }
  return parts.join("&");
}
function qualityFromTitle(title) {
  const match = /(?:^|[^0-9])(2160|1080|720|480|360)p\b/i.exec(String(title || ""));
  if (match)
    return normalizeQuality(match[1]);
  if (/\b4k\b/i.test(String(title || "")))
    return "4k";
  return "";
}
function searchRows(query) {
  const url = config.base + "/wp-json/wp/v2/search?search=" + encodeURIComponent(query) + "&per_page=20";
  return requestJson(url, {}, HEADERS).then(function(data) {
    return data && Array.isArray(data) ? data : [];
  }).catch(function() {
    return [];
  });
}
function chooseRow(rows, query, type, season) {
  let candidates = rows.filter(function(row) {
    const subtype = row ? String(row.subtype || "") : "";
    return !!(row && row.url && subtype === (type === "movie" ? "post" : "tvshows"));
  });
  if (!candidates.length) {
    candidates = rows.filter(function(row) {
      return !!(row && row.url);
    });
  }
  if (type === "tv" && season > 0) {
    const re = new RegExp("\\bseason\\s+0?" + season + "\\b", "i");
    const seasonRows = candidates.filter(function(row) {
      return re.test(decodeEntities(String(row.title || "")));
    });
    if (seasonRows.length)
      candidates = seasonRows;
  }
  return pickByTitle(candidates, query, function(row) {
    return decodeEntities(String(row && (row.title || row.name) || ""));
  });
}
function findMedia(title, mediaType, userConfig, season) {
  const type = wantedType(mediaType);
  const query = String(title || "");
  const wantedSeason = parseInt(String(season), 10) || 0;
  return searchRows(query).then(function(rows) {
    let pick = chooseRow(rows, query, type, wantedSeason);
    if (type === "tv" && wantedSeason > 0 && !pick) {
      const seasonQuery = query + " Season " + wantedSeason;
      return searchRows(seasonQuery).then(function(more) {
        return chooseRow(more, seasonQuery, type, wantedSeason) || pick;
      });
    }
    return pick;
  }).then(function(pick) {
    if (!pick || !pick.id)
      return null;
    const rawTitle = decodeEntities(String(pick.title || ""));
    const yearMatch = /\(([12]\d{3})\)\s*$/.exec(rawTitle);
    const clean = rawTitle.replace(/\s*\([12]\d{3}\)\s*$/, "").replace(/\s*\bSeason\s+\d+\b\s*$/i, "").trim();
    const basic = {
      id: String(pick.id),
      title: clean || query,
      year: yearMatch ? parseInt(yearMatch[1], 10) : null,
      overview: "",
      poster: "",
      backdrop: "",
      rating: null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      mediaType: type,
      detailUrl: String(pick.url || ""),
      subtype: String(pick.subtype || ""),
      season: wantedSeason
    };
    return basic;
  }).catch(function() {
    return null;
  });
}
function withPageMeta(media, html) {
  const meta = parsePageMeta(String(html || ""));
  const updated = Object.assign({}, media);
  if (meta.poster)
    updated.poster = meta.poster;
  if (meta.description)
    updated.overview = String(meta.description).slice(0, 300);
  if (meta.duration) {
    const number = parseInt(String(meta.duration), 10);
    if (!isNaN(number))
      updated.runtime = number;
  }
  return updated;
}
function episodeUrlFromSeason(html, base, episode) {
  const re = /href=["']([^"']*\/episode\/[^"']*-episode-(\d+))["']/gi;
  let match;
  while ((match = re.exec(String(html || ""))) !== null) {
    if ((parseInt(match[2], 10) || 0) === episode)
      return resolveUrl(match[1], base);
  }
  return "";
}
function playerPage(media, type, episode) {
  const detailUrl = String(media.detailUrl || "");
  return request(detailUrl, {}, HEADERS).then(function(html) {
    const text = typeof html === "string" ? html : "";
    if (type === "movie")
      return { url: detailUrl, html: text };
    const episodeUrl = episodeUrlFromSeason(text, detailUrl, episode);
    if (!episodeUrl)
      return { url: detailUrl, html: text };
    return request(episodeUrl, {}, HEADERS).then(function(epHtml) {
      return { url: episodeUrl, html: typeof epHtml === "string" ? epHtml : "" };
    }).catch(function() {
      return { url: detailUrl, html: text };
    });
  });
}
function iframeUrls(data) {
  const out = [];
  function add(obj) {
    if (!obj || typeof obj !== "object")
      return;
    const names = Object.keys(obj);
    for (let i = 0;i < names.length; i++) {
      const value = String(obj[names[i]] || "");
      if (!/^https?:\/\//i.test(value))
        continue;
      if (!/goodstream\.cc\/embed\//i.test(value))
        continue;
      if (out.indexOf(value) === -1)
        out.push(value);
    }
  }
  add(data && data.servers_iframe);
  const mq = data && Array.isArray(data.mq) ? data.mq : [];
  for (let i = 0;i < mq.length; i++)
    add(mq[i] && mq[i].servers_iframe);
  out.sort(function(a, b) {
    return (a.indexOf("?e=") !== -1 ? 0 : 1) - (b.indexOf("?e=") !== -1 ? 0 : 1);
  });
  return out.slice(0, 4);
}
function subtitleLabels(data, html) {
  const out = [];
  function add(rows) {
    if (!Array.isArray(rows))
      return;
    for (let i = 0;i < rows.length; i++) {
      const row = rows[i];
      const value = typeof row === "string" ? row : row && (row.label || row.language || row.name) || "";
      const label = String(value);
      if (label && out.indexOf(label) === -1)
        out.push(label);
    }
  }
  add(data && data.subtitles);
  const mq = data && Array.isArray(data.mq) ? data.mq : [];
  for (let i = 0;i < mq.length; i++)
    add(mq[i] && mq[i].subtitles);
  if (/eng\s?sub|english\s?sub/i.test(String(html || "")) && out.indexOf("English") === -1) {
    out.push("English");
  }
  return out;
}
function ajaxQuality(data) {
  const mq = data && Array.isArray(data.mq) && data.mq[0] ? data.mq[0] : null;
  return qualityFromTitle(mq ? String(mq.title || "") : "");
}
function relabel(stream, media, server, quality) {
  const label = describe(media, server || config.name, quality || "auto");
  stream.title = label;
  stream.description = [
    label,
    media.overview ? String(media.overview).slice(0, 300) : "",
    media.poster ? "Poster: " + media.poster : ""
  ].filter(function(part) {
    return !!part;
  }).join(" — ");
}
function enrichMetadata(config2, stream, source) {
  if (!source)
    return stream;
  const updated = Object.assign({}, stream);
  const server = source.server || source.serverKey;
  if (server)
    updated.server = String(server);
  const quality = String(source.quality || "");
  if (quality) {
    if (/\b4k\b|2160/i.test(quality))
      updated.quality = "4k";
    else if (/\d{3,4}/.test(quality))
      updated.quality = normalizeQuality(quality);
  }
  if (source.codec)
    updated.codec = String(source.codec);
  if (source.bitrate)
    updated.bitrate = String(source.bitrate);
  if (source.size || source.filesize)
    updated.size = String(source.size || source.filesize);
  if (source.latencyMs)
    updated.latency = String(source.latencyMs) + "ms";
  if (source.expiresIn)
    updated.expiresIn = String(source.expiresIn);
  if (Array.isArray(source.audioLanguages) && source.audioLanguages.length) {
    const audio = [];
    for (let i = 0;i < source.audioLanguages.length; i++) {
      const value = String(source.audioLanguages[i] || "");
      if (value && audio.indexOf(value) === -1)
        audio.push(value);
    }
    if (audio.length) {
      updated.audioLanguages = audio;
      updated.audio = audio[0];
    }
  }
  const subs = [];
  if (Array.isArray(source.subtitleLanguages)) {
    for (let i = 0;i < source.subtitleLanguages.length; i++) {
      const value = String(source.subtitleLanguages[i] || "");
      if (value && subs.indexOf(value) === -1)
        subs.push(value);
    }
  }
  if (subs.length)
    updated.subtitleLanguages = subs;
  const details = [];
  if (source.serverKey)
    details.push("server: " + String(source.serverKey));
  if (source.sourceName)
    details.push("CDN: " + String(source.sourceName));
  if (source.streamFormat)
    details.push(String(source.streamFormat).toUpperCase());
  if (details.length) {
    updated.description = (updated.description || "") + " — " + details.join(" • ");
  }
  updated.name = formatName(config2, updated);
  return updated;
}
function addSource(row, embed, media, quality, subtitles, latencyMs, streams) {
  const file = resolveUrl(String(row && row.file || ""), embed);
  if (!/^https?:\/\//i.test(file))
    return;
  const format = String(row && row.type || "").toLowerCase();
  if (format !== "hls" && !/m3u8/i.test(file))
    return;
  for (let i = 0;i < streams.length; i++) {
    if (streams[i].url === file)
      return;
  }
  const label = String(row && row.label || "");
  const server = label || "goodstream";
  const info = {
    url: file,
    server,
    serverKey: "streamsvr",
    quality,
    subtitleLanguages: subtitles.slice(),
    latencyMs,
    streamFormat: format || "hls",
    sourceName: "goodstream.cc"
  };
  const headers = {
    "User-Agent": HEADERS["User-Agent"],
    Accept: "*/*",
    Referer: embed
  };
  const stream = makeStream(config, file, info.quality || "auto", server, headers, media, []);
  if (!info.quality)
    stream.quality = "auto";
  relabel(stream, media, server, info.quality || "auto");
  stream.format = "m3u8";
  stream.type = "m3u8";
  streams.push(enrichMetadata(config, applySourceInfo(config, stream, info), info));
}
function resolveEmbeds(urls, media, qualityHint, subtitles, streams, index) {
  if (index >= urls.length)
    return Promise.resolve(streams);
  const embed = urls[index];
  const start = Date.now();
  return request(embed, {}, EMBED_HEADERS).then(function(html) {
    const text = typeof html === "string" ? html : "";
    const token = csrfToken(text);
    if (!token)
      return streams;
    const body = "sidx=&csrf_token=" + encodeURIComponent(token);
    return requestJson(embed, {
      method: "POST",
      headers: { "Content-Type": FORM_TYPE, Referer: embed },
      body
    }, EMBED_HEADERS).then(function(data) {
      const sources = data && Array.isArray(data.sources) ? data.sources : [];
      const quality = qualityHint || qualityFromTitle(pageTitle(text));
      const latency = Date.now() - start;
      for (let i = 0;i < sources.length && i < 2; i++) {
        addSource(sources[i], embed, media, quality, subtitles, latency, streams);
      }
      return streams;
    });
  }).catch(function() {
    return streams;
  }).then(function(acc) {
    return resolveEmbeds(urls, media, qualityHint, subtitles, acc, index + 1);
  });
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.detailUrl)
    return Promise.resolve([]);
  const type = wantedType(mediaType);
  const holly = media;
  return playerPage(holly, type, parseInt(String(episode), 10) || 1).then(function(page) {
    const text = page.html;
    const enriched = withPageMeta(holly, text);
    const key = attr2(text, "data-streamkey");
    const nonce = attr2(text, "data-wpnonce") || attr2(text, "data-nonce");
    if (!key || !nonce)
      return [];
    const body = form({
      action: "ajax_getlinkstream",
      streamkey: key,
      nonce,
      imdbid: attr2(text, "data-imdbid"),
      tmdbid: attr2(text, "data-tmdbid")
    });
    return requestJson(config.base + "/wp-admin/admin-ajax.php", {
      method: "POST",
      headers: { "Content-Type": FORM_TYPE, Referer: page.url },
      body
    }, HEADERS).then(function(data) {
      const embeds = iframeUrls(data);
      if (!embeds.length)
        return [];
      const quality = ajaxQuality(data);
      const subtitles = subtitleLabels(data, text);
      return resolveEmbeds(embeds, enriched, quality, subtitles, [], 0);
    });
  }).catch(function(err) {
    console.log("[" + config.id + "] player: " + (err && err.message ? err.message : String(err)));
    return [];
  });
}
function getStreams(tmdbId, mediaType, season, episode, userConfig) {
  return resolveTitle(String(tmdbId || ""), mediaType, keys(userConfig), HEADERS).then(function(title) {
    if (!title)
      throw new Error("title unavailable");
    return findMedia(title, mediaType, userConfig, season).then(function(media) {
      if (!media)
        throw new Error("media not found: " + title);
      return getPlayableStreams(media, mediaType, season, episode);
    });
  }).then(function(streams) {
    return preflightStreams(streams, config);
  }).then(function(streams) {
    const result = [];
    for (let i = 0;i < streams.length; i++) {
      if (streams[i] && streams[i].url && /^https?:\/\//i.test(streams[i].url))
        result.push(streams[i]);
    }
    console.log("[" + config.id + "] " + result.length + " stream(s)");
    return result;
  }).catch(function(err) {
    console.log("[" + config.id + "] " + (err && err.message ? err.message : String(err)));
    return [];
  });
}
var api = {
  getStreams,
  config,
  enrichMetadata
};
if (typeof module_ds_hollymoviehd !== "undefined" && module_ds_hollymoviehd.exports)
  module_ds_hollymoviehd.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
