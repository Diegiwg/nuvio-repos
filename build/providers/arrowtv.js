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

// src/providers/arrowtv.ts
var exports_arrowtv = {};
__export(exports_arrowtv, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_arrowtv);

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

// src/providers/arrowtv.ts
var config = {
  id: "arrowtv",
  name: "ArrowTV",
  base: "https://arrowtv.net",
  supportedTypes: ["movie", "tv"],
  contentLanguage: ["en", "hi"],
  formats: ["m3u8"],
  allow_pre_fetch: true,
  nameStyle: "rich",
  hasCustomEnricher: true
};
var PUNKFLIX = "https://punkflix.net";
var PLAYER_REFERER = "https://player.cinezo.live/";
var TMDB_IMG = "https://image.tmdb.org/t/p/w500";
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " + "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
var HEADERS = {
  "User-Agent": USER_AGENT,
  Accept: "application/json, text/html, */*",
  Referer: config.base + "/"
};
var SOURCE_HEADERS = {
  "User-Agent": USER_AGENT,
  Accept: "application/json, application/vnd.apple.mpegurl, */*",
  Referer: PLAYER_REFERER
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
function timedJson(url, headers) {
  const start = Date.now();
  return requestJson(url, {}, headers).then(function(data) {
    return { data, latencyMs: Date.now() - start };
  });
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
function findMedia(title, mediaType, userConfig) {
  const type = wantedType(mediaType);
  const query = String(title || "").trim();
  if (!query)
    return Promise.resolve(null);
  const url = config.base + "/api/search?q=" + encodeURIComponent(query) + "&type=" + type;
  return requestJson(url, {}, HEADERS).then(function(data) {
    const rows = Array.isArray(data) ? data : [];
    const sameType = rows.filter(function(row) {
      return row && String(row.media_type || "") === type;
    });
    const candidates = sameType.length ? sameType : rows;
    const pick = pickByTitle(candidates, query, function(row) {
      return row ? String(row.title || row.name || row.original_title || row.original_name || "") : "";
    });
    if (!pick || !pick.id)
      return null;
    const id = String(pick.id);
    const date = String(pick.release_date || pick.first_air_date || "");
    const basic = {
      id,
      title: String(pick.title || pick.name || query),
      year: date.slice(0, 4),
      overview: pick.overview ? String(pick.overview) : "",
      poster: pick.poster_path ? TMDB_IMG + String(pick.poster_path) : "",
      backdrop: pick.backdrop_path ? TMDB_IMG + String(pick.backdrop_path) : "",
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: []
    };
    const infoUrl = config.base + "/api/media-info?id=" + encodeURIComponent(id) + "&type=" + type;
    return timedJson(infoUrl, HEADERS).then(function(result) {
      const info = result.data || {};
      if (info.title)
        basic.title = String(info.title);
      if (info.poster_path)
        basic.poster = TMDB_IMG + String(info.poster_path);
      if (info.backdrop_path)
        basic.backdrop = TMDB_IMG + String(info.backdrop_path);
      return details(id, type, userConfig).then(function(extra) {
        if (!extra)
          return basic;
        if (extra.title)
          basic.title = extra.title;
        if (extra.year)
          basic.year = extra.year;
        if (extra.imdbId)
          basic.imdbId = extra.imdbId;
        if (extra.overview)
          basic.overview = extra.overview;
        if (extra.poster)
          basic.poster = extra.poster;
        if (extra.backdrop)
          basic.backdrop = extra.backdrop;
        if (extra.rating)
          basic.rating = extra.rating;
        if (typeof extra.runtime === "number")
          basic.runtime = extra.runtime;
        if (extra.genres && extra.genres.length)
          basic.genres = extra.genres;
        if (extra.cast && extra.cast.length)
          basic.cast = extra.cast;
        return basic;
      });
    }).catch(function() {
      return basic;
    });
  }).catch(function() {
    return null;
  });
}
function languageName(code) {
  const value = String(code || "").toLowerCase();
  const names = {
    en: "English",
    eng: "English",
    hi: "Hindi",
    hin: "Hindi",
    und: "Original"
  };
  return names[value] || (value ? value.toUpperCase() : "Original");
}
function languageList(rows) {
  const out = [];
  if (!Array.isArray(rows))
    return out;
  for (let i = 0;i < rows.length; i++) {
    const row = rows[i] || {};
    const name = languageName(typeof row === "string" ? row : row.language || row.lang || row.name || "");
    if (out.indexOf(name) === -1)
      out.push(name);
  }
  return out.slice(0, 4);
}
function qualityFromResolution2(value) {
  const match = /(\d+)x(\d+)/.exec(String(value || ""));
  if (!match)
    return normalizeQuality(String(value || ""));
  return normalizeQuality(match[2]);
}
function ttl(seconds) {
  const value = Number(seconds) || 0;
  if (value >= 3600 && value % 3600 === 0)
    return value / 3600 + "h";
  if (value >= 60 && value % 60 === 0)
    return value / 60 + "min";
  return value + "s";
}
function pad(value) {
  return value < 10 ? "0" + value : String(value);
}
function enrichMetadata(config2, stream, source) {
  if (!source)
    return stream;
  const updated = Object.assign({}, stream);
  if (source.server)
    updated.server = String(source.server);
  if (source.resolution) {
    updated.quality = qualityFromResolution2(String(source.resolution));
  } else if (source.quality) {
    updated.quality = normalizeQuality(String(source.quality));
  }
  if (Array.isArray(source.audio) && source.audio.length) {
    updated.audioLanguages = source.audio.slice(0, 4);
    updated.audio = source.audio[0];
  } else if (source.audioLanguages && source.audioLanguages.length) {
    updated.audioLanguages = source.audioLanguages;
    updated.audio = source.audioLanguages[0];
  }
  if (Array.isArray(source.subtitles) && source.subtitles.length) {
    updated.subtitleLanguages = source.subtitles.slice(0, 4);
  } else if (source.subtitleLanguages && source.subtitleLanguages.length) {
    updated.subtitleLanguages = source.subtitleLanguages;
  }
  const kbps = Number(source.bitrateKbps || 0);
  if (kbps > 0)
    updated.bitrate = (kbps / 1000).toFixed(1) + "Mbps";
  if (source.codec)
    updated.codec = String(source.codec);
  if (source.hdr && !/^sdr$/i.test(String(source.hdr)))
    updated.hdr = String(source.hdr);
  if (Number(source.expiresInSec) > 0)
    updated.expiresIn = "TTL " + ttl(Number(source.expiresInSec));
  if (Number(source.latencyMs) > 0)
    updated.latency = Math.round(Number(source.latencyMs)) + "ms";
  if (source.size)
    updated.size = String(source.size);
  const details = [];
  if (source.episodeLabel)
    details.push(String(source.episodeLabel));
  if (source.container)
    details.push(String(source.container).toUpperCase());
  if (Number(source.durationMs) > 0) {
    details.push(Math.round(Number(source.durationMs) / 60000) + "min");
  }
  if (details.length) {
    updated.description = (updated.description || "") + " — " + details.join(" • ");
  }
  updated.name = formatName(config2, updated);
  return updated;
}
function collectHls(data) {
  const out = [];
  const stream = data && data.stream ? data.stream : {};
  const candidates = [stream.hls, stream.original, data && data.url];
  for (let i = 0;i < candidates.length; i++) {
    const url = String(candidates[i] || "");
    if (!/^https?:\/\//.test(url) || !/\.m3u8(?:\?|$)/i.test(url))
      continue;
    if (out.indexOf(url) === -1)
      out.push(url);
  }
  return out;
}
function subtitleFiles(data) {
  const out = [];
  const rows = data && Array.isArray(data.subtitles) ? data.subtitles : [];
  for (let i = 0;i < rows.length && out.length < 8; i++) {
    const row = rows[i] || {};
    if (!row.url)
      continue;
    const label = languageName(row.language || row.lang || "") + (row.title ? " " + String(row.title) : "");
    out.push({ file: String(row.url), label, kind: "captions" });
  }
  return out;
}
function serverFromUrl(url) {
  const match = /^https?:\/\/([^\/]+)/.exec(String(url));
  const host = match ? match[1] : "";
  return /punkflix/.test(host) ? "Punkflix" : host || config.name;
}
function buildSource(data, url, latencyMs, episode) {
  const q = data && data.quality ? data.quality : {};
  return {
    url,
    server: serverFromUrl(url),
    resolution: String(q.resolution || ""),
    audio: languageList(data && data.audio),
    subtitles: languageList(data && data.subtitles),
    bitrateKbps: Number(q.total_bitrate_kbps || 0),
    codec: String(q.video_codec || ""),
    hdr: String(q.hdr || ""),
    expiresInSec: Number(data && data.expires_in_sec || 0),
    latencyMs: Number(latencyMs) || 0,
    container: String(data && data.container || ""),
    durationMs: Number(data && data.duration_ms || 0),
    episodeLabel: episode && episode.name ? "S" + pad(episode.seasonNumber || 1) + "E" + pad(episode.episodeNumber || 1) + " " + String(episode.name) : ""
  };
}
function episodeInfo(id, season, episode) {
  const url = config.base + "/api/tv-episodes?id=" + encodeURIComponent(id) + "&season=" + encodeURIComponent(String(season));
  return timedJson(url, HEADERS).then(function(result) {
    const rows = result.data && Array.isArray(result.data.episodes) ? result.data.episodes : [];
    for (let i = 0;i < rows.length; i++) {
      const row = rows[i] || {};
      if (Number(row.episode_number) === episode) {
        return {
          name: row.name || "",
          runtime: Number(row.runtime || 0),
          overview: row.overview || "",
          still: row.still_path || "",
          seasonNumber: season,
          episodeNumber: episode
        };
      }
    }
    return null;
  }).catch(function() {
    return null;
  });
}
function punkflixUrl(id, isMovie, season, episode) {
  if (isMovie)
    return PUNKFLIX + "/movie/" + encodeURIComponent(id) + ".json";
  return PUNKFLIX + "/tv/" + encodeURIComponent(id) + "/" + encodeURIComponent(String(season)) + "/" + encodeURIComponent(String(episode)) + ".json";
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.id)
    return Promise.resolve([]);
  const isMovie = wantedType(mediaType) === "movie";
  const s = parseInt(String(season), 10) || 1;
  const e = parseInt(String(episode), 10) || 1;
  const streams = [];
  const url = punkflixUrl(String(media.id), isMovie, s, e);
  return timedJson(url, SOURCE_HEADERS).then(function(result) {
    const data = result.data || {};
    const urls = collectHls(data);
    if (!urls.length)
      return Promise.resolve(streams);
    const extra = isMovie ? Promise.resolve(null) : episodeInfo(String(media.id), s, e);
    return extra.then(function(ep) {
      const display = ep && ep.name ? Object.assign({}, media, {
        title: String(media.title) + " • S" + pad(s) + "E" + pad(e) + " " + String(ep.name),
        runtime: ep.runtime || media.runtime,
        overview: ep.overview || media.overview
      }) : media;
      for (let i = 0;i < urls.length; i++) {
        const stream = makeStream(config, urls[i], qualityFromResolution2(data && data.quality ? String(data.quality.resolution || "") : ""), serverFromUrl(urls[i]), SOURCE_HEADERS, display, subtitleFiles(data));
        streams.push(enrichMetadata(config, stream, buildSource(data, urls[i], result.latencyMs, ep)));
      }
      return streams;
    });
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
      if (streams[i] && streams[i].url && /^https?:\/\//.test(streams[i].url))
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
if (typeof module_arrowtv !== "undefined" && module_arrowtv.exports)
  module_arrowtv.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
