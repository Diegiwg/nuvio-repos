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

// src/providers/rivo.ts
var exports_rivo = {};
__export(exports_rivo, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_rivo);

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

// src/providers/rivo.ts
var config = {
  id: "rivo",
  name: "RIVO",
  base: "https://rivo.st",
  supportedTypes: ["movie", "tv"],
  contentLanguage: ["en"],
  formats: ["m3u8"],
  allow_pre_fetch: false,
  nameStyle: "rich",
  hasCustomEnricher: true
};
var SCRAPPER = "https://scrapper.rivestream.app";
var STREAM_ORIGIN = "https://www.rivestream.app";
var IMAGE = "https://image.tmdb.org/t/p/w500";
var MAX_PROVIDERS = 6;
var DEFAULT_PROVIDERS = ["riven", "primevids", "hera", "astron", "apollo", "atlan"];
var HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " + "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "application/json, text/html, */*",
  Referer: config.base + "/"
};
var STREAM_HEADERS = {
  "User-Agent": HEADERS["User-Agent"],
  Accept: "*/*",
  Referer: STREAM_ORIGIN + "/",
  Origin: STREAM_ORIGIN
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
function image(path) {
  const value = String(path || "");
  if (!value)
    return "";
  return /^https?:\/\//.test(value) ? value : IMAGE + value;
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
  const query = String(title || "");
  const url = config.base + "/api/search?q=" + encodeURIComponent(query) + "&type=" + type;
  return requestJson(url, {}, HEADERS).then(function(data) {
    const rows = data && Array.isArray(data.media) ? data.media : [];
    const sameType = rows.filter(function(row) {
      return row && String(row.type || "") === type;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function(row) {
      return row ? String(row.title || row.name || "") : "";
    });
    if (!pick || !pick.id)
      return null;
    const id = String(pick.id);
    const basic = {
      id,
      title: String(pick.title || pick.name || query),
      year: String(pick.date || "").slice(0, 4),
      overview: pick.overview ? String(pick.overview) : "",
      poster: image(pick.poster),
      backdrop: image(pick.backdrop),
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
      if (info.imdbId)
        basic.imdbId = info.imdbId;
      if (info.overview)
        basic.overview = info.overview;
      if (info.poster)
        basic.poster = info.poster;
      if (info.backdrop)
        basic.backdrop = info.backdrop;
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
function episodeInfo(id, season, episode) {
  const url = config.base + "/api/tv/" + encodeURIComponent(id) + "/season/" + (parseInt(String(season), 10) || 1) + "/episode/" + (parseInt(String(episode), 10) || 1);
  return requestJson(url, {}, HEADERS).then(function(data) {
    return data && typeof data === "object" ? data : null;
  }).catch(function() {
    return null;
  });
}
function decoded(value) {
  try {
    return decodeURIComponent(String(value || ""));
  } catch (err) {
    return String(value || "");
  }
}
function ttl(seconds) {
  const value = Number(seconds) || 0;
  if (value <= 0)
    return "";
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor(value % 3600 / 60);
  if (hours > 0)
    return hours + "h" + (minutes ? " " + minutes + "m" : "");
  if (minutes > 0)
    return minutes + "min";
  return value + "s";
}
function ttlFromUrl(url) {
  const match = /[?&]exp=(\d+)/.exec(decoded(url));
  if (!match)
    return "";
  const left = parseInt(match[1], 10) - Math.floor(Date.now() / 1000);
  return left > 0 ? "TTL " + ttl(left) : "";
}
function qualityOf(source, url) {
  const raw = String(source && (source.quality || source.resolution || source.height) || "");
  if (/\b4k\b|2160/i.test(raw))
    return "4k";
  if (/\d{3,4}/.test(raw))
    return normalizeQuality(raw);
  const fromUrl = /(?:\d{3,4})p/i.exec(decoded(url));
  return fromUrl ? normalizeQuality(fromUrl[0]) : "";
}
function variantOf(source) {
  const raw = String(source && source.quality || "");
  return raw && !/\d{3,4}|\b4k\b/i.test(raw) && raw.toLowerCase() !== "hls" ? raw : "";
}
function serverOf(source, providerName) {
  const name = String(source && (source.source || source.provider) || providerName || config.name);
  const variant = variantOf(source);
  return variant ? name + " (" + variant + ")" : name;
}
function captionsOf(payload) {
  const files = [];
  const labels = [];
  const rows = payload && Array.isArray(payload.captions) ? payload.captions : [];
  for (let i = 0;i < rows.length; i++) {
    const row = rows[i] || {};
    const file = String(row.file || row.url || row.src || "");
    const label = String(row.label || row.language || row.lang || "Subtitle");
    if (file && /^https?:\/\//.test(file))
      files.push({ file, label, kind: "captions" });
    if (label && labels.indexOf(label) === -1)
      labels.push(label);
  }
  return { files, labels };
}
function enrichMetadata(config2, stream, source) {
  if (!source)
    return stream;
  const updated = Object.assign({}, stream);
  const server = source.server || source.provider || source.apiProvider;
  if (server)
    updated.server = String(server);
  const quality = String(source.quality || "");
  if (quality) {
    if (/\b4k\b|2160/i.test(quality))
      updated.quality = "4k";
    else if (/\d{3,4}/.test(quality))
      updated.quality = normalizeQuality(quality);
  }
  if (source.hdr)
    updated.hdr = String(source.hdr);
  if (source.codec)
    updated.codec = String(source.codec);
  if (source.size || source.filesize)
    updated.size = String(source.size || source.filesize);
  if (source.bitrate)
    updated.bitrate = String(source.bitrate);
  if (source.latencyMs)
    updated.latency = String(source.latencyMs) + "ms";
  if (source.expiresIn)
    updated.expiresIn = String(source.expiresIn);
  if (Array.isArray(source.audioLanguages) && source.audioLanguages.length) {
    updated.audioLanguages = source.audioLanguages;
    updated.audio = source.audioLanguages[0];
  }
  let subs = [];
  if (Array.isArray(source.subtitleLanguages)) {
    for (let i = 0;i < source.subtitleLanguages.length; i++) {
      const label = String(source.subtitleLanguages[i] || "");
      if (label && subs.indexOf(label) === -1)
        subs.push(label);
    }
  }
  if (!subs.length && Array.isArray(source.captions)) {
    for (let j = 0;j < source.captions.length; j++) {
      const caption = source.captions[j] || {};
      const label = String(caption.label || caption.language || caption.lang || "");
      if (label && subs.indexOf(label) === -1)
        subs.push(label);
    }
  }
  if (subs.length)
    updated.subtitleLanguages = subs;
  const details = [];
  if (source.apiProvider)
    details.push("API: " + String(source.apiProvider));
  if (source.sourceName)
    details.push("Source: " + String(source.sourceName));
  if (source.streamFormat)
    details.push(String(source.streamFormat).toUpperCase());
  if (source.episodeLabel)
    details.push(String(source.episodeLabel));
  if (details.length) {
    updated.description = (updated.description || "") + " — " + details.join(" • ");
  }
  updated.name = formatName(config2, updated);
  return updated;
}
function sourceInfo(source, providerName, url, captions, episodeLabel) {
  const rawQuality = String(source && source.quality || "");
  const hdr = /\bHDR\b/i.test(rawQuality) ? "HDR" : "";
  const codec = /HEVC|hvc1/i.test(rawQuality) ? "HEVC" : "";
  return {
    url,
    provider: providerName,
    apiProvider: providerName,
    sourceName: String(source && source.source || ""),
    server: serverOf(source, providerName),
    quality: qualityOf(source, url),
    hdr,
    codec,
    audioLanguages: source && source.language ? [String(source.language)] : [],
    subtitleLanguages: captions.labels,
    captions,
    streamFormat: String(source && source.format || "hls"),
    expiresIn: ttlFromUrl(url),
    episodeLabel
  };
}
function relabel(stream, media, server, quality) {
  const label = describe(media, server, quality);
  stream.title = label;
  stream.description = [
    label,
    media.overview ? String(media.overview).slice(0, 300) : "",
    media.poster ? "Poster: " + media.poster : ""
  ].filter(function(part) {
    return !!part;
  }).join(" — ");
}
function addSources(data, media, streams, providerName, episodeLabel) {
  const payload = data && data.data ? data.data : null;
  if (!payload || !Array.isArray(payload.sources))
    return;
  const captions = captionsOf(payload);
  const sources = payload.sources;
  for (let i = 0;i < sources.length; i++) {
    const source = sources[i] || {};
    const url = String(source.url || "");
    if (!/^https?:\/\//.test(url))
      continue;
    const kind = String(source.format || "").toLowerCase();
    if (kind === "embed" || kind === "iframe")
      continue;
    if (kind !== "hls" && kind !== "mp4" && !/\.m3u8|\.mp4|m3u8\?/i.test(decoded(url)))
      continue;
    let exists = false;
    for (let j = 0;j < streams.length; j++) {
      if (streams[j].url === url) {
        exists = true;
        break;
      }
    }
    if (exists)
      continue;
    const info = sourceInfo(source, providerName, url, captions, episodeLabel);
    const stream = makeStream(config, url, info.quality || "auto", info.server, STREAM_HEADERS, media, captions.files);
    if (!info.quality)
      stream.quality = "auto";
    relabel(stream, media, info.server, info.quality || "auto");
    if (kind === "mp4" || /\.mp4(?:[?#]|$)/i.test(decoded(url))) {
      stream.format = "mp4";
      stream.type = "mp4";
    } else {
      stream.format = "m3u8";
      stream.type = "m3u8";
    }
    streams.push(enrichMetadata(config, applySourceInfo(config, stream, info), info));
  }
}
function providerUrl(name, media, isMovie, season, episode) {
  let params = "provider=" + encodeURIComponent(name) + "&id=" + encodeURIComponent(String(media.id));
  if (!isMovie) {
    params += "&season=" + encodeURIComponent(String(parseInt(String(season), 10) || 1)) + "&episode=" + encodeURIComponent(String(parseInt(String(episode), 10) || 1));
  }
  return SCRAPPER + "/api/provider?" + params;
}
function collect(names, media, isMovie, season, episode, episodeLabel, streams, index) {
  if (index >= names.length)
    return Promise.resolve(streams);
  return requestJson(providerUrl(names[index], media, isMovie, season, episode), {}, HEADERS).then(function(data) {
    addSources(data, media, streams, names[index], episodeLabel);
    return collect(names, media, isMovie, season, episode, episodeLabel, streams, index + 1);
  }).catch(function() {
    return collect(names, media, isMovie, season, episode, episodeLabel, streams, index + 1);
  });
}
function providerNames(data) {
  const rows = data && Array.isArray(data.data) ? data.data : [];
  const names = [];
  for (let i = 0;i < rows.length && names.length < MAX_PROVIDERS; i++) {
    const name = typeof rows[i] === "string" ? rows[i] : "";
    if (name && names.indexOf(name) === -1)
      names.push(name);
  }
  if (names.indexOf("riven") === -1)
    names.unshift("riven");
  if (names.indexOf("primevids") === -1)
    names.unshift("primevids");
  return names.slice(0, MAX_PROVIDERS);
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.id)
    return Promise.resolve([]);
  const isMovie = wantedType(mediaType) === "movie";
  const s = parseInt(String(season), 10) || 1;
  const e = parseInt(String(episode), 10) || 1;
  let episodeLabel = "";
  const meta = isMovie ? Promise.resolve(null) : episodeInfo(String(media.id), s, e);
  return meta.then(function(info) {
    if (info) {
      const label = "S" + (info.season_number || s) + "E" + (info.episode_number || e);
      episodeLabel = info.name ? label + " " + String(info.name) : label;
      if (media && !media.overview && info.overview)
        media.overview = String(info.overview);
    }
    return requestJson(SCRAPPER + "/api/providers", {}, HEADERS);
  }).then(function(data) {
    return collect(providerNames(data), media, isMovie, s, e, episodeLabel, [], 0);
  }).catch(function() {
    return collect(DEFAULT_PROVIDERS, media, isMovie, s, e, episodeLabel, [], 0);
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
if (typeof module_rivo !== "undefined" && module_rivo.exports)
  module_rivo.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
