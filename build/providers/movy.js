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

// src/providers/movy.ts
var exports_movy = {};
__export(exports_movy, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_movy);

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

// src/providers/movy.ts
var config = {
  id: "movy",
  name: "Movy",
  base: "https://www.movy.sx",
  supportedTypes: ["movie", "tv"],
  contentLanguage: ["en"],
  formats: ["m3u8"],
  allow_pre_fetch: false,
  nameStyle: "rich",
  hasCustomEnricher: true
};
var SEARCH_API = "https://db.wecollege.net/3";
var STREAM_API = "https://api.wecollege.net";
var SEARCH_KEY = "64e02e83fd7fa0197b265ec672aab18f";
var SERVER = "Miami";
var IMG2 = "https://image.tmdb.org/t/p/w500";
var HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " + "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  Referer: config.base + "/",
  Origin: config.base
};
var STREAM_HEADERS = {
  "User-Agent": HEADERS["User-Agent"],
  Accept: "*/*",
  Referer: config.base + "/",
  Origin: config.base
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
function findMedia(title, mediaType, userConfig) {
  const type = wantedType(mediaType);
  const query = String(title || "").trim();
  if (!query)
    return Promise.resolve(null);
  const url = SEARCH_API + "/search/multi?api_key=" + SEARCH_KEY + "&query=" + encodeURIComponent(query);
  return requestJson(url, {}, HEADERS).then(function(data) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const sameType = rows.filter(function(row) {
      return row && String(row.media_type || "") === type;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function(row) {
      return row ? String(row.title || row.name || "") : "";
    });
    if (!pick || !pick.id)
      return null;
    const id = String(pick.id);
    const date = String(pick.release_date || pick.first_air_date || "");
    const basic = {
      id,
      title: String(pick.title || pick.name || query),
      year: parseInt(date.slice(0, 4), 10) || null,
      overview: pick.overview ? String(pick.overview) : "",
      poster: pick.poster_path ? IMG2 + String(pick.poster_path) : "",
      backdrop: pick.backdrop_path ? IMG2 + String(pick.backdrop_path) : "",
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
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
function enrichMetadata(cfg, stream, source) {
  if (!source)
    return stream;
  const updated = Object.assign({}, stream);
  const label = source.server || source.fansub || source.provider;
  if (label)
    updated.server = String(label);
  let audio = [];
  if (Array.isArray(source.audioTracks) && source.audioTracks.length) {
    for (let i = 0;i < source.audioTracks.length; i++) {
      const track = source.audioTracks[i] || {};
      const value = track.label || track.language || track.name || "";
      if (value && audio.indexOf(String(value)) === -1)
        audio.push(String(value));
    }
  }
  if (!audio.length && (source.audioLanguages || source.audio)) {
    const raw = source.audioLanguages || source.audio;
    audio = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (audio.length) {
    updated.audioLanguages = audio;
    updated.audio = audio[0];
  }
  let subtitles = [];
  if (Array.isArray(source.subtitleLanguages) && source.subtitleLanguages.length) {
    subtitles = source.subtitleLanguages;
  } else if (Array.isArray(source.subtitles) && source.subtitles.length) {
    for (let i = 0;i < source.subtitles.length; i++) {
      const item = source.subtitles[i];
      const value = typeof item === "string" ? item : item && (item.label || item.language || item.lang) || "";
      if (value && subtitles.indexOf(String(value)) === -1)
        subtitles.push(String(value));
    }
  } else if (source.captions) {
    const raw = source.captions;
    subtitles = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (subtitles.length)
    updated.subtitleLanguages = subtitles;
  const quality = source.height || source.resolution || source.quality;
  if (quality)
    updated.quality = normalizeQuality(String(quality));
  if (source.size || source.filesize)
    updated.size = String(source.size || source.filesize);
  if (source.codec)
    updated.codec = String(source.codec);
  if (source.bitrate)
    updated.bitrate = String(source.bitrate);
  if (source.latencyMs)
    updated.latency = String(source.latencyMs) + "ms";
  if (source.hdr)
    updated.hdr = String(source.hdr);
  if (source.encrypted)
    updated.encrypted = true;
  if (source.expiresIn)
    updated.expiresIn = String(source.expiresIn);
  updated.name = formatName(cfg, updated);
  return updated;
}
var CRYPTO_D = [
  1116352408,
  1899447441,
  3049323471,
  3921009573,
  961987163,
  1508970993,
  2453635748,
  2870763221,
  3624381080,
  310598401,
  607225278,
  1426881987,
  1925078388,
  2162078206,
  2614888103,
  3248222580
];
var CRYPTO_MAGIC = [109, 118, 109, 49];
function cryptoParity(e) {
  return (e * (e + 1) & 1) === 0;
}
function cryptoMix(e) {
  e = e >>> 0;
  e = e ^ e >>> 16;
  e = Math.imul(e, 2246822507) >>> 0;
  e = e ^ e >>> 13;
  e = Math.imul(e, 3266489909) >>> 0;
  return (e ^ e >>> 16) >>> 0;
}
function cryptoRot(e, a) {
  e = e >>> 0;
  a = a & 31;
  if (a === 0)
    return e >>> 0;
  return (e << a | e >>> 32 - a) >>> 0;
}
function cryptoKeygen(seed, mediaId) {
  let n = 0;
  const t = seed.length;
  if ((t * (t + 1) & 1) === 1) {
    const box = [];
    for (let k = 0;k < 256; k++)
      box[k] = k;
    let j = 0;
    for (let q = 0;q < 256; q++) {
      j = j + box[q] + seed.charCodeAt(q % seed.length) & 255;
      const tmp = box[q];
      box[q] = box[j];
      box[j] = tmp;
    }
    let acc = 1732584193;
    for (let w = 0;w < seed.length; w++) {
      acc = cryptoRot((acc ^ Math.imul(seed.charCodeAt(w), CRYPTO_D[15 & w])) >>> 0, 5);
    }
    return { S: box, acc: cryptoMix(acc) };
  }
  let hash = 2166136261;
  for (let h = 0;h < seed.length; h++) {
    hash = Math.imul(hash ^ seed.charCodeAt(h), 16777619) >>> 0;
  }
  n = cryptoMix((cryptoMix(hash) ^ cryptoMix(Number(mediaId) >>> 0 ^ 2654435769)) >>> 0) >>> 0;
  const table = new Array(61);
  for (let b = 0;b < 8; b++) {
    if (cryptoParity(b)) {
      const idx = n % 61;
      n = cryptoRot(n + 2654435769 >>> 0, 7 + (7 & b));
      table[idx] = (n ^ cryptoMix(n)) >>> 0;
      n = cryptoMix(n + idx >>> 0);
    } else {
      table[b] = CRYPTO_D[15 & b];
    }
  }
  return { S: table, acc: cryptoMix((2779096485 ^ n) >>> 0) >>> 0 };
}
function cryptoNext(state, count) {
  const n = state.S;
  let l = state.acc;
  const idx = l % 61;
  const missing = 0 - Number(idx in n);
  const value = n[idx] >>> 0;
  const c = Math.imul(2654435769, count + 1) >>> 0;
  const xor = (value ^ c) >>> 0;
  const b = ((l ^ xor) >>> 0 | (l & xor & missing) >>> 0) >>> 0;
  const mixed = (cryptoRot(b + l >>> 0, 31 & idx) ^ cryptoRot(l, 31 & Math.imul(idx, 7))) >>> 0;
  l = cryptoMix(mixed + 2654435769 >>> 0);
  n[idx] = l >>> 0;
  state.acc = l;
  return l >>> 0;
}
var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function cryptoBase64(text) {
  let clean = String(text || "").replace(/-/g, "+").replace(/_/g, "/").trim();
  clean = clean.replace(/[^A-Za-z0-9+/=]/g, "");
  while (clean.length % 4 !== 0)
    clean += "=";
  const bytes = new Uint8Array(Math.floor(clean.length / 4) * 3);
  let pos = 0;
  for (let i = 0;i < clean.length; i += 4) {
    const a = B64.indexOf(clean.charAt(i));
    const b = B64.indexOf(clean.charAt(i + 1));
    const c = B64.indexOf(clean.charAt(i + 2));
    const d = B64.indexOf(clean.charAt(i + 3));
    if (a < 0 || b < 0)
      break;
    bytes[pos++] = a << 2 | b >> 4;
    if (c >= 0)
      bytes[pos++] = (b & 15) << 4 | c >> 2;
    if (d >= 0)
      bytes[pos++] = (c & 3) << 6 | d;
  }
  return bytes.subarray(0, pos);
}
function utf8Decode(bytes) {
  let out = "";
  for (let i = 0;i < bytes.length; i++) {
    const value = bytes[i];
    if (value < 128) {
      out += String.fromCharCode(value);
      continue;
    }
    if (value >= 192 && value < 224 && i + 1 < bytes.length) {
      out += String.fromCharCode((value & 31) << 6 | bytes[++i] & 63);
      continue;
    }
    if (value >= 224 && value < 240 && i + 2 < bytes.length) {
      const b1 = bytes[++i] & 63;
      const b2 = bytes[++i] & 63;
      out += String.fromCharCode((value & 15) << 12 | b1 << 6 | b2);
      continue;
    }
    if (value >= 240 && value < 248 && i + 3 < bytes.length) {
      const b1 = bytes[++i] & 63;
      const b2 = bytes[++i] & 63;
      const b3 = bytes[++i] & 63;
      const code = (value & 7) << 18 | b1 << 12 | b2 << 6 | b3;
      const pair = code - 65536;
      out += String.fromCharCode(55296 + (pair >> 10), 56320 + (pair & 1023));
      continue;
    }
    out += String.fromCharCode(value);
  }
  return out;
}
function decryptSources(payload, seed, mediaId) {
  const bytes = cryptoBase64(payload);
  const keystream = new Uint8Array(bytes.length);
  const state = cryptoKeygen(seed, mediaId);
  let pos = 0;
  let counter = 0;
  while (pos < bytes.length) {
    const word = cryptoNext(state, counter++);
    keystream[pos++] = 255 & word;
    if (pos < bytes.length)
      keystream[pos++] = word >>> 8 & 255;
    if (pos < bytes.length)
      keystream[pos++] = word >>> 16 & 255;
    if (pos < bytes.length)
      keystream[pos++] = word >>> 24 & 255;
  }
  for (let i = 0;i < bytes.length; i++)
    bytes[i] = bytes[i] ^ keystream[i];
  for (let j = 0;j < CRYPTO_MAGIC.length; j++) {
    if (bytes[j] !== CRYPTO_MAGIC[j])
      throw new Error("decrypt failed: bad seed");
  }
  return JSON.parse(utf8Decode(bytes.subarray(CRYPTO_MAGIC.length)));
}
function signatureTtl(url) {
  const match = /[?&]s=s1\.(\d{9,11})\./.exec(String(url));
  if (!match)
    return "";
  const seconds = parseInt(match[1], 10) - Math.floor(Date.now() / 1000);
  if (!(seconds > 0))
    return "";
  if (seconds >= 3600)
    return Math.round(seconds / 3600) + "h";
  if (seconds >= 60)
    return Math.round(seconds / 60) + "m";
  return seconds + "s";
}
function captionsToSubtitles(captions) {
  const out = [];
  if (!Array.isArray(captions))
    return out;
  for (let i = 0;i < captions.length; i++) {
    const caption = captions[i] || {};
    const file = caption.url || caption.file || caption.src || "";
    if (!file)
      continue;
    out.push({
      file,
      label: caption.language || caption.lang || caption.label || "Subtitle",
      kind: "captions"
    });
  }
  return out;
}
function sourceParams(media, type, season, episode) {
  let params = "title=" + encodeURIComponent(String(media.title || "")) + "&mediaType=" + type + "&year=" + encodeURIComponent(String(media.year || "")) + "&tmdbId=" + encodeURIComponent(String(media.id));
  if (type !== "movie") {
    params += "&season=" + (parseInt(String(season), 10) || 1) + "&episode=" + (parseInt(String(episode), 10) || 1);
  }
  return params;
}
function loadSources(media, type, season, episode, retried) {
  return requestJson(STREAM_API + "/seed?mediaId=" + encodeURIComponent(String(media.id)), {}, HEADERS).then(function(info) {
    const seed = info && info.seed ? String(info.seed) : "";
    if (!seed)
      throw new Error("seed unavailable");
    const params = sourceParams(media, type, season, episode) + "&enc=2&seed=" + encodeURIComponent(seed);
    return request(STREAM_API + "/miami/sources?" + params, {}, HEADERS).then(function(text) {
      return { text: String(text || ""), seed };
    }).catch(function(err) {
      const message = err && err.message ? String(err.message) : "";
      if (!retried && /401/.test(message)) {
        return loadSources(media, type, season, episode, true);
      }
      throw err;
    });
  });
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.id)
    return Promise.resolve([]);
  const type = wantedType(mediaType);
  return loadSources(media, type, season, episode, false).then(function(result) {
    const data = decryptSources(result.text, result.seed, String(media.id));
    const rows = data && Array.isArray(data.sources) ? data.sources : [];
    const captions = captionsToSubtitles(data && data.subtitles);
    const streams = [];
    for (let i = 0;i < rows.length; i++) {
      const row = rows[i] || {};
      const url = String(row.url || "");
      if (!/^https?:\/\//.test(url))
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
      const quality = normalizeQuality(String(row.quality || "1080p"));
      const stream = makeStream(config, url, quality, SERVER, STREAM_HEADERS, media, captions);
      const source = {
        server: SERVER,
        quality: row.quality || quality,
        audioLanguages: row.audioLanguages || row.audio,
        subtitles: captions,
        size: row.size || row.filesize,
        codec: row.codec,
        bitrate: row.bitrate,
        latencyMs: row.latencyMs,
        expiresIn: signatureTtl(url)
      };
      streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
    }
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
if (typeof module_movy !== "undefined" && module_movy.exports)
  module_movy.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
