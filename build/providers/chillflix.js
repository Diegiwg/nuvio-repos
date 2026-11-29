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

// src/providers/chillflix.ts
var exports_chillflix = {};
__export(exports_chillflix, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_chillflix);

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
var IMG = "https://image.tmdb.org/t/p/w500";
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
function fetchDetails(id, mediaType, apiKey, baseHeaders) {
  const url = TMDB + "/" + typePath(mediaType) + "/" + id + "?api_key=" + apiKey + "&language=en-US&append_to_response=credits";
  return requestJson(url, {}, baseHeaders).then(function(data) {
    if (!data || data.success === false)
      return null;
    const genres = [];
    if (Array.isArray(data.genres)) {
      for (let i = 0;i < data.genres.length; i++)
        genres.push(data.genres[i].name);
    }
    const cast = [];
    if (data.credits && Array.isArray(data.credits.cast)) {
      for (let i = 0;i < data.credits.cast.length && i < 6; i++)
        cast.push(data.credits.cast[i].name);
    }
    const info = {
      id,
      title: data.title || data.name || data.original_title || "",
      year: String((data.release_date || data.first_air_date || "").slice(0, 4)),
      imdbId: data.imdb_id || null,
      overview: data.overview || "",
      poster: data.poster_path ? IMG + data.poster_path : "",
      backdrop: data.backdrop_path ? IMG + data.backdrop_path : "",
      rating: data.vote_average || null,
      genres,
      runtime: function() {
        const value = data.runtime || (Array.isArray(data.episode_run_time) ? data.episode_run_time[0] : data.episode_run_time);
        const number = parseInt(value, 10);
        return isNaN(number) ? null : number;
      }(),
      cast
    };
    return info;
  }).catch(function() {
    return null;
  });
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

// src/providers/chillflix.ts
var config = {
  id: "chillflix",
  name: "Chillflix",
  base: "https://www.chillflix.lol",
  supportedTypes: ["movie", "tv"],
  contentLanguage: ["en"],
  formats: ["m3u8", "mp4"],
  allow_pre_fetch: false,
  nameStyle: "rich",
  hasCustomEnricher: true
};
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " + "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
var HEADERS = {
  "User-Agent": USER_AGENT,
  Accept: "text/html,application/json, */*",
  Referer: config.base + "/"
};
var SOURCE_HEADERS = {
  "User-Agent": USER_AGENT,
  Accept: "application/json, */*",
  Referer: config.base + "/"
};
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
function details(id, type, userConfig) {
  const list = keys(userConfig);
  let index = 0;
  function next() {
    if (index >= list.length)
      return Promise.resolve(null);
    return fetchDetails(id, type, list[index++], HEADERS).then(function(info) {
      return info || next();
    });
  }
  return next();
}
function decode(value) {
  return String(value || "").replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#0*39;/g, "'").replace(/&#x27;/gi, "'").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&nbsp;/gi, " ");
}
function stripTags(value) {
  return decode(String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());
}
function parseCards(html) {
  const text = typeof html === "string" ? html : "";
  const rows = [];
  const re = /data-id="(\d+)"\s+data-type="(movie|tv)"/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    const next = text.indexOf('data-id="', match.index + 1);
    const end = next !== -1 ? next : Math.min(match.index + 6000, text.length);
    const block = text.slice(match.index, end);
    const heading = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(block);
    const alt = /<img[^>]+alt="([^"]+)"/i.exec(block);
    const title = stripTags(heading && heading[1] ? heading[1] : alt && alt[1] ? alt[1] : "");
    if (!title)
      continue;
    const yearMatch = /\b(19|20)\d{2}\b/.exec(block);
    const ratingMatch = /tabular-nums">([\d.]{1,4})/.exec(block);
    const posterMatch = /<img[^>]+src="(https?:[^"]+)"/i.exec(block);
    rows.push({
      id: match[1],
      type: match[2],
      title,
      year: yearMatch ? yearMatch[0] : "",
      rating: ratingMatch ? Number(ratingMatch[1]) : null,
      poster: posterMatch ? decode(posterMatch[1]) : ""
    });
  }
  return rows;
}
function findMedia(title, mediaType, userConfig) {
  const type = wantedType(mediaType);
  const query = String(title || "").trim();
  if (!query)
    return Promise.resolve(null);
  const url = config.base + "/search?q=" + encodeURIComponent(query);
  return request(url, {}, HEADERS).then(function(data) {
    const html = typeof data === "string" ? data : "";
    const rows = parseCards(html);
    const sameType = rows.filter(function(row) {
      return row.type === type;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function(row) {
      return row ? String(row.title || "") : "";
    });
    if (!pick || !pick.id)
      return null;
    const id = String(pick.id);
    const basic = {
      id,
      title: String(pick.title || query),
      year: pick.year ? parseInt(String(pick.year).slice(0, 4), 10) : null,
      overview: "",
      poster: String(pick.poster || ""),
      backdrop: "",
      rating: pick.rating != null ? Number(pick.rating) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      mediaType: type
    };
    return details(id, type, userConfig).then(function(info) {
      if (!info)
        return basic;
      if (info.title)
        basic.title = info.title;
      if (info.year)
        basic.year = info.year;
      if (info.overview)
        basic.overview = info.overview;
      if (info.poster)
        basic.poster = info.poster;
      if (info.backdrop)
        basic.backdrop = info.backdrop;
      if (info.imdbId)
        basic.imdbId = info.imdbId;
      if (info.rating)
        basic.rating = info.rating;
      if (typeof info.runtime === "number")
        basic.runtime = info.runtime;
      if (info.genres && info.genres.length)
        basic.genres = info.genres;
      if (info.cast && info.cast.length)
        basic.cast = info.cast;
      return basic;
    });
  }).catch(function() {
    return null;
  });
}
function embedUrl(id, type, season, episode) {
  if (type === "movie")
    return config.base + "/embed/movie/" + encodeURIComponent(id);
  return config.base + "/embed/tv/" + encodeURIComponent(id) + "/" + season + "/" + episode;
}
function sourcesUrl(id, type, season, episode) {
  const params = "type=" + encodeURIComponent(type) + "&tmdbId=" + encodeURIComponent(id) + (type === "tv" ? "&season=" + season + "&episode=" + episode : "");
  return config.base + "/api/cinepro/sources?" + params;
}
function timedJson(url, headers) {
  const start = Date.now();
  return requestJson(url, {}, headers).then(function(data) {
    return { data, latencyMs: Date.now() - start };
  });
}
function normalizeUrl(value) {
  return String(value || "").replace(/\\\//g, "/").replace(/&amp;/gi, "&").replace(/^\\+/, "");
}
function absoluteUrl(value, token) {
  let url = normalizeUrl(value);
  if (/^\/\//.test(url))
    url = "https:" + url;
  else if (url.charAt(0) === "/")
    url = config.base + url;
  if (!/^https?:\/\//.test(url))
    return "";
  if (token && /\/api\/(cinepro|vidlink|huhu|flixhq)\/(proxy|stream)/i.test(url) && url.indexOf("pt=") === -1) {
    url += (url.indexOf("?") === -1 ? "?" : "&") + "pt=" + encodeURIComponent(token);
  }
  return url;
}
function isAdvertisement(data, url) {
  const token = data && data.playbackToken ? String(data.playbackToken) : "";
  const responseId = data && data.cineproResponseId ? String(data.cineproResponseId) : "";
  return /advertise/i.test(token + " " + responseId) || /\/stream\/v1\/cf\//i.test(url);
}
function languageName(code) {
  const value = String(code || "").toLowerCase();
  const names = {
    en: "English",
    eng: "English",
    es: "Spanish",
    spa: "Spanish",
    fr: "French",
    fre: "French",
    de: "German",
    ger: "German",
    it: "Italian",
    ita: "Italian",
    pt: "Portuguese",
    por: "Portuguese",
    und: "Original"
  };
  return names[value] || (value ? value.toUpperCase() : "Original");
}
function trackList(rows) {
  const out = [];
  if (!Array.isArray(rows))
    return out;
  for (let i = 0;i < rows.length; i++) {
    const row = rows[i];
    const value = typeof row === "string" ? row : row && (row.lang || row.language || row.label || row.name) || "";
    const name = languageName(String(value));
    if (out.indexOf(name) === -1)
      out.push(name);
  }
  return out.slice(0, 6);
}
function subtitleFiles(rows) {
  const out = [];
  if (!Array.isArray(rows))
    return out;
  for (let i = 0;i < rows.length && out.length < 8; i++) {
    const row = rows[i] || {};
    const url = String(row.url || row.file || "");
    if (!/^https?:\/\//.test(url))
      continue;
    const label = languageName(String(row.lang || row.language || row.label || row.name || ""));
    out.push({ file: url, label, kind: "captions" });
  }
  return out;
}
function serverName(source, url) {
  const provider = source && source.provider ? source.provider : {};
  const label = String(provider.name || provider.id || "");
  if (label)
    return label;
  const match = /^https?:\/\/([^\/]+)/.exec(url);
  return match ? match[1] : config.name;
}
function sourceQuality(source, url) {
  const raw = String(source && (source.quality || source.resolution) || "");
  const pixels = /(\d{3,4})/i.exec(raw);
  if (pixels)
    return normalizeQuality(pixels[1]);
  const inUrl = /(?:^|[^\d])(\d{3,4})p(?:[^\d]|$)/i.exec(url);
  if (inUrl)
    return normalizeQuality(inUrl[1]);
  return "Auto";
}
function mediaTypeFromSource(value, url) {
  const kind = String(value || "").toLowerCase();
  if (kind === "hls" || kind === "m3u8" || /\.m3u8(?:\?|$)/i.test(url))
    return "m3u8";
  if (kind === "mp4" || kind === "file" || /\.mp4(?:\?|$)/i.test(url))
    return "mp4";
  return "";
}
function bitrate(value) {
  const number = Number(value) || 0;
  if (number >= 1e6)
    return (number / 1e6).toFixed(1) + "Mbps";
  if (number > 0)
    return Math.round(number / 1000) + "kbps";
  return String(value || "");
}
function ttl(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  if (value >= 3600)
    return (value / 3600).toFixed(1).replace(/\.0$/, "") + "h";
  if (value >= 60)
    return Math.round(value / 60) + "min";
  return value + "s";
}
function remainingTtl(expiresAt) {
  const value = Number(expiresAt) || 0;
  if (value > 1000000000000)
    return Math.max(0, Math.floor((value - Date.now()) / 1000));
  if (value > 1e9)
    return Math.max(0, Math.floor(value - Date.now() / 1000));
  return 0;
}
function enrichMetadata(configArg, stream, source) {
  if (!source)
    return stream;
  const updated = Object.assign({}, stream);
  if (source.server)
    updated.server = String(source.server);
  if (source.quality)
    updated.quality = String(source.quality);
  if (source.audio && source.audio.length) {
    updated.audioLanguages = source.audio;
    updated.audio = source.audio[0];
  }
  if (source.subtitles && source.subtitles.length)
    updated.subtitleLanguages = source.subtitles;
  if (source.bitrate)
    updated.bitrate = bitrate(source.bitrate);
  if (source.codec)
    updated.codec = String(source.codec);
  if (source.size)
    updated.size = String(source.size);
  if (source.hdr)
    updated.hdr = String(source.hdr);
  if (source.encrypted)
    updated.encrypted = true;
  if (Number(source.expiresInSec) > 0)
    updated.expiresIn = "TTL " + ttl(source.expiresInSec);
  else if (source.hasTicket)
    updated.expiresIn = "TTL 3h";
  if (Number(source.latencyMs) > 0)
    updated.latency = Math.round(Number(source.latencyMs)) + "ms";
  if (source.type) {
    updated.format = source.type;
    updated.type = source.type;
  }
  const notes = [];
  if (source.providerId)
    notes.push("server id " + String(source.providerId));
  if (source.diagnostics && source.diagnostics.length) {
    notes.push("diagnostics: " + String(source.diagnostics).slice(0, 120));
  }
  if (notes.length)
    updated.description = (updated.description || "") + " — " + notes.join(" • ");
  updated.name = formatName(configArg, updated);
  return updated;
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.id)
    return Promise.resolve([]);
  const type = wantedType(mediaType);
  const id = String(media.id);
  const s = parseInt(String(season), 10) || 1;
  const e = parseInt(String(episode), 10) || 1;
  const referer = embedUrl(id, type, s, e);
  const headers = Object.assign({}, SOURCE_HEADERS, { Referer: referer });
  const streams = [];
  return timedJson(sourcesUrl(id, type, s, e), headers).then(function(result) {
    const data = result.data || {};
    const rows = Array.isArray(data.sources) ? data.sources : Array.isArray(data) ? data : [];
    const globalSubs = Array.isArray(data.subtitles) ? data.subtitles : [];
    const token = data.playbackToken ? String(data.playbackToken) : "";
    const expiresInSec = remainingTtl(data.expiresAt);
    const diagnostics = [];
    if (Array.isArray(data.diagnostics)) {
      for (let d = 0;d < data.diagnostics.length; d++) {
        const diag = data.diagnostics[d] || {};
        if (diag.code)
          diagnostics.push(String(diag.code));
      }
    }
    for (let i = 0;i < rows.length; i++) {
      const source = rows[i] || {};
      const url = absoluteUrl(source.url, token);
      if (!url || isAdvertisement(data, url))
        continue;
      const kind = mediaTypeFromSource(source.type, url);
      if (!kind)
        continue;
      const quality = sourceQuality(source, url);
      const server = serverName(source, url);
      const subs = trackList(globalSubs).concat(trackList(source.subtitles));
      const uniqueSubs = [];
      for (let j = 0;j < subs.length; j++) {
        if (uniqueSubs.indexOf(subs[j]) === -1)
          uniqueSubs.push(subs[j]);
      }
      const mediaHeaders = Object.assign({}, headers, source.clientPlaybackHeaders || source.headers || {});
      const stream = makeStream(config, url, quality, server, mediaHeaders, media, subtitleFiles(globalSubs));
      if (quality === "Auto") {
        stream.quality = "Auto";
        stream.title = stream.title.replace("1080p", "Auto");
        stream.description = stream.description.replace("1080p", "Auto");
      }
      stream.format = kind;
      stream.type = kind;
      streams.push(enrichMetadata(config, stream, {
        server,
        providerId: source.provider && (source.provider.id || source.provider.name) || "",
        quality,
        audio: trackList(source.audioTracks || source.audioLanguages || source.audio),
        subtitles: uniqueSubs,
        bitrate: source.bitrate,
        codec: source.codec,
        size: source.size || source.filesize,
        hdr: source.hdr || source.dolby,
        encrypted: !!source.encrypted,
        expiresInSec,
        hasTicket: !!token && !!url && url.indexOf("pt=") !== -1,
        latencyMs: result.latencyMs,
        diagnostics,
        type: kind
      }));
    }
    return streams;
  }).catch(function() {
    return streams;
  });
}
function getStreams(tmdbId, mediaType, season, episode, userConfig) {
  return resolveTitle(String(tmdbId || ""), mediaType, keys(userConfig), HEADERS).then(function(title) {
    if (!title)
      throw new Error("title unavailable");
    return findMedia(title, mediaType, userConfig).then(function(media) {
      if (!media)
        throw new Error("media not found: " + title);
      return getPlayableStreams(media, mediaType, season, episode);
    });
  }).then(function(streams) {
    return preflightStreams(streams, config);
  }).then(function(streams) {
    const result = [];
    for (let i = 0;i < streams.length; i++) {
      const stream = streams[i];
      if (!stream || !stream.url || !/^https?:\/\//.test(stream.url))
        continue;
      if (/\/embed\//i.test(stream.url))
        continue;
      result.push(stream);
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
if (typeof module_chillflix !== "undefined" && module_chillflix.exports)
  module_chillflix.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
