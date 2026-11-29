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

// src/providers/vumeto.ts
var exports_vumeto = {};
__export(exports_vumeto, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_vumeto);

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

// src/providers/vumeto.ts
var config = {
  id: "vumeto",
  name: "Vumeto",
  base: "https://vumeto.live",
  supportedTypes: ["movie", "tv"],
  contentLanguage: ["en"],
  formats: ["m3u8"],
  allow_pre_fetch: false,
  nameStyle: "rich",
  hasCustomEnricher: true
};
var PLAYER = "https://player.vumeto.live";
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " + "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
var HEADERS = {
  "User-Agent": USER_AGENT,
  Accept: "application/json, text/html, */*",
  Referer: config.base + "/"
};
var EMBED_HEADERS = {
  "User-Agent": USER_AGENT,
  Accept: "text/html,application/xhtml+xml, */*",
  Referer: config.base + "/"
};
var RESOLVE_HEADERS = {
  "User-Agent": USER_AGENT,
  Accept: "application/json, text/html, */*",
  Referer: PLAYER + "/"
};
var DEFAULT_PROVIDERS = [
  "stream-library",
  "cinelite-vault",
  "uwu",
  "moviebox-0930",
  "streamm4u",
  "vidy-miami",
  "play4u",
  "hdmoviepoint",
  "aniembed"
];
var PROVIDER_NAMES = {
  "stream-library": "Astra",
  "cinelite-vault": "Vault",
  uwu: "Kumo",
  "moviebox-0930": "Orion",
  streamm4u: "Flux",
  "vidy-miami": "Vega",
  play4u: "Nova",
  hdmoviepoint: "Atlas",
  aniembed: "Zen Anime"
};
var VUMETO_KEYS = ["1865f43a0549ae50d7878097d6244770"];
function wantedType(mediaType) {
  return String(mediaType).toLowerCase().indexOf("movie") !== -1 ? "movie" : "tv";
}
function keys(userConfig) {
  if (userConfig && userConfig.tmdbApiKey)
    return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length)
    return userConfig.tmdbKeys;
  return VUMETO_KEYS.concat(TMDB_KEYS);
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
  const anime = String(mediaType).toLowerCase().indexOf("anime") !== -1;
  const url = config.base + "/api/search?q=" + encodeURIComponent(query);
  return requestJson(url, {}, HEADERS).then(function(data) {
    const rows = data && Array.isArray(data.items) ? data.items : [];
    const matches = function(row) {
      if (!row)
        return false;
      if (anime)
        return String(row.kind || "").toLowerCase() === "anime";
      return String(row.type || "") === type;
    };
    const sameType = rows.filter(matches);
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function(row) {
      return row ? String(row.title || row.originalTitle || "") : "";
    });
    if (!pick || !pick.id)
      return null;
    const id = String(pick.id);
    const mediaTypeFound = String(pick.type || type);
    const basic = {
      id,
      title: String(pick.title || pick.originalTitle || query),
      year: String(pick.year || "").slice(0, 4) || null,
      overview: pick.overview ? String(pick.overview) : "",
      poster: pick.poster ? String(pick.poster) : "",
      backdrop: pick.backdrop ? String(pick.backdrop) : "",
      rating: pick.rating != null ? Number(pick.rating) : null,
      genres: Array.isArray(pick.genres) ? pick.genres : [],
      imdbId: null,
      runtime: pick.runtime ? Number(pick.runtime) : null,
      cast: [],
      mediaType: mediaTypeFound,
      kind: String(pick.kind || "")
    };
    return details(id, mediaTypeFound, userConfig).then(function(info) {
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
function enrichMetadata(config2, stream, source) {
  if (!source)
    return stream;
  const updated = Object.assign({}, stream);
  const server = source.server || source.providerName || source.provider;
  if (server)
    updated.server = String(server);
  if (Array.isArray(source.audioLanguages) && source.audioLanguages.length) {
    updated.audioLanguages = source.audioLanguages;
    updated.audio = source.audioLanguages[0];
  } else if (source.audio) {
    const audio = Array.isArray(source.audio) ? source.audio : [String(source.audio)];
    updated.audioLanguages = audio;
    updated.audio = audio[0];
  }
  let subtitles = [];
  if (Array.isArray(source.subtitleLanguages) && source.subtitleLanguages.length) {
    subtitles = source.subtitleLanguages;
  } else if (Array.isArray(source.subtitles)) {
    for (let i = 0;i < source.subtitles.length; i++) {
      const sub = source.subtitles[i];
      const label = typeof sub === "string" ? sub : sub && (sub.label || sub.lang || sub.language) || "";
      if (label && subtitles.indexOf(String(label)) === -1)
        subtitles.push(String(label));
    }
  }
  if (subtitles.length)
    updated.subtitleLanguages = subtitles;
  const quality = source.quality || source.label || source.resolution;
  if (quality)
    updated.quality = normalizeQuality(String(quality));
  if (source.size || source.filesize)
    updated.size = String(source.size || source.filesize);
  if (source.codec)
    updated.codec = String(source.codec);
  if (source.bitrate)
    updated.bitrate = String(source.bitrate);
  if (source.hdr || source.dolby)
    updated.hdr = String(source.hdr || source.dolby);
  if (source.encrypted)
    updated.encrypted = true;
  if (source.expiresIn)
    updated.expiresIn = String(source.expiresIn);
  if (source.latency)
    updated.latency = String(source.latency);
  updated.name = formatName(config2, updated);
  return updated;
}
function absoluteUrl(value) {
  const text = String(value || "");
  if (/^\/\//.test(text))
    return "https:" + text;
  if (/^\//.test(text))
    return PLAYER + text;
  return text;
}
function ttlFromUrl(url) {
  const match = /[?&]expire=(\d{10,})/.exec(String(url || ""));
  if (!match)
    return "";
  const left = parseInt(match[1], 10) - Date.now();
  if (!isFinite(left) || left <= 0)
    return "";
  if (left < 3600000)
    return Math.max(1, Math.ceil(left / 60000)) + "m";
  return Math.ceil(left / 3600000) + "h";
}
function formatFromSource(source, url) {
  const type = String(source && source.type || "");
  const text = String(url || "");
  if (type.indexOf("mpegurl") !== -1 || /\.m3u8/i.test(text))
    return "m3u8";
  if (type.indexOf("mp4") !== -1 || /\.mp4/i.test(text))
    return "mp4";
  return /\.m3u8/i.test(text) ? "m3u8" : "mp4";
}
function pickQuality(source) {
  const values = [source.quality, source.label, source.resolution];
  for (let i = 0;i < values.length; i++) {
    if (/\d{3,4}/.test(String(values[i] || "")))
      return String(values[i]);
  }
  return String(source.quality || source.label || "auto");
}
function selectedAudio(source, info) {
  const out = [];
  const options = info && Array.isArray(info.audioOptions) ? info.audioOptions : [];
  let selected = null;
  if (source.audioOptionKey) {
    for (let i = 0;i < options.length; i++) {
      if (options[i] && String(options[i].key) === String(source.audioOptionKey)) {
        selected = options[i];
        break;
      }
    }
  }
  if (!selected) {
    for (let i = 0;i < options.length; i++) {
      const option = options[i];
      if (option && (option.checked || option.default) && option.available !== false) {
        selected = option;
        break;
      }
    }
  }
  if (selected) {
    const label = String(selected.label || selected.language || "Audio");
    const code = String(selected.language || "");
    out.push(code && code.toLowerCase() !== label.toLowerCase() ? label + " (" + code + ")" : label);
  } else if (source.language) {
    out.push(String(source.language));
  }
  if (source.preferredAudioLang) {
    const code = String(source.preferredAudioLang);
    let known = false;
    for (let i = 0;i < out.length; i++) {
      if (out[i].toLowerCase().indexOf(code.toLowerCase()) !== -1)
        known = true;
    }
    if (!known)
      out.push(code);
  }
  return out;
}
function subtitleInfo(source) {
  const labels = [];
  const files = [];
  const rows = Array.isArray(source.subtitles) ? source.subtitles : [];
  for (let i = 0;i < rows.length; i++) {
    const row = rows[i];
    const label = typeof row === "string" ? row : row && (row.label || row.lang || row.language) || "";
    if (label && labels.indexOf(String(label)) === -1)
      labels.push(String(label));
    if (row && typeof row === "object") {
      const file = String(row.url || row.file || row.src || "");
      if (/^https?:\/\//.test(file)) {
        files.push({ file, label: String(label || "Subtitle"), kind: "captions" });
      }
    }
  }
  const extra = source.subtitleLanguages || source.captions;
  if (Array.isArray(extra)) {
    for (let i = 0;i < extra.length; i++) {
      const label = String(extra[i] || "");
      if (label && labels.indexOf(label) === -1)
        labels.push(label);
    }
  }
  return { labels, files };
}
function buildSource(source, payload, provider, server, url) {
  const data = source || {};
  const info = function() {
    const rows = payload && Array.isArray(payload.providers) ? payload.providers : [];
    for (let i = 0;i < rows.length; i++) {
      if (rows[i] && String(rows[i].id) === String(provider))
        return rows[i];
    }
    return {};
  }();
  const subs = subtitleInfo(data);
  return {
    url,
    provider,
    providerName: server,
    server,
    quality: pickQuality(data),
    label: data.label || "",
    resolution: data.resolution || "",
    type: data.type || "",
    language: data.language || "",
    audioLanguages: selectedAudio(data, info),
    subtitleLanguages: subs.labels,
    subtitleFiles: subs.files,
    bitrate: data.bitrate || info.bitrate || "",
    size: data.size || data.filesize || "",
    codec: data.codec || "",
    hdr: data.hdr || data.dolby || "",
    encrypted: !!data.encrypted,
    expiresIn: ttlFromUrl(url),
    latency: payload && typeof payload.resolveMs === "number" && payload.resolveMs > 0 ? payload.resolveMs + "ms resolve" : ""
  };
}
function addSources(data, provider, server, media, streams) {
  if (!data || !Array.isArray(data.sources))
    return;
  const rows = data.sources;
  for (let i = 0;i < rows.length; i++) {
    const row = rows[i] || {};
    const raw = String(row.directUrl || row.url || "");
    if (!/^https?:\/\//.test(raw))
      continue;
    const url = absoluteUrl(raw);
    let exists = false;
    for (let j = 0;j < streams.length; j++) {
      if (streams[j].url === url) {
        exists = true;
        break;
      }
    }
    if (exists)
      continue;
    const source = buildSource(row, data, provider, server, url);
    const headers = {
      "User-Agent": USER_AGENT,
      Referer: PLAYER + "/"
    };
    const stream = makeStream(config, url, source.quality, server, headers, media, source.subtitleFiles);
    stream.format = formatFromSource(row, url);
    stream.type = stream.format;
    streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
  }
}
function parseSession(html) {
  const text = String(html || "");
  const match = /name="vumeto-session"\s+content="([^"]+)"/.exec(text) || /content="([^"]+)"\s+name="vumeto-session"/.exec(text);
  const token = match && match[1] ? match[1] : "";
  const meta = /data-providers="([^"]+)"/.exec(text);
  const providers = meta && meta[1] ? meta[1].split(",").filter(function(id) {
    return !!id;
  }) : DEFAULT_PROVIDERS.slice();
  return { token, providers, names: {} };
}
function readHealth(token, session) {
  const headers = {};
  const names = Object.keys(RESOLVE_HEADERS);
  for (let i = 0;i < names.length; i++)
    headers[names[i]] = RESOLVE_HEADERS[names[i]];
  headers["X-Vumeto-Session"] = token;
  return requestJson(PLAYER + "/_player/health", {}, headers).then(function(data) {
    const rows = data && Array.isArray(data.providers) ? data.providers : [];
    const ids = [];
    for (let i = 0;i < rows.length; i++) {
      const row = rows[i] || {};
      if (row.configured && row.id && ids.indexOf(String(row.id)) === -1) {
        ids.push(String(row.id));
        if (row.name)
          session.names[String(row.id)] = String(row.name);
      }
    }
    const primary = function() {
      for (let i = 0;i < rows.length; i++) {
        if (rows[i] && rows[i].primary)
          return String(rows[i].id);
      }
      return "";
    }();
    if (primary && ids.indexOf(primary) !== -1) {
      ids.splice(ids.indexOf(primary), 1);
      ids.unshift(primary);
    }
    if (ids.length)
      session.providers = ids;
    return session;
  }).catch(function() {
    return session;
  });
}
function collect(providers, index, token, session, media, type, season, episode, streams) {
  if (index >= providers.length)
    return Promise.resolve(streams);
  const provider = providers[index];
  const id = String(media.id);
  const isMovie = type === "movie";
  let url = PLAYER + "/_player/resolve?type=" + type + "&id=" + encodeURIComponent(id);
  if (!isMovie) {
    url += "&season=" + (parseInt(String(season), 10) || 1) + "&episode=" + (parseInt(String(episode), 10) || 1);
  }
  url += "&provider=" + encodeURIComponent(provider);
  const headers = {};
  const names = Object.keys(RESOLVE_HEADERS);
  for (let i = 0;i < names.length; i++)
    headers[names[i]] = RESOLVE_HEADERS[names[i]];
  headers["X-Vumeto-Session"] = token;
  return requestJson(url, {}, headers).then(function(data) {
    const server = session.names[provider] || PROVIDER_NAMES[provider] || provider;
    addSources(data, provider, server, media, streams);
    return collect(providers, index + 1, token, session, media, type, season, episode, streams);
  }).catch(function() {
    return collect(providers, index + 1, token, session, media, type, season, episode, streams);
  });
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.id)
    return Promise.resolve([]);
  const vumeto = media;
  const type = vumeto.mediaType === "movie" || vumeto.mediaType === "tv" ? vumeto.mediaType : wantedType(mediaType);
  const id = encodeURIComponent(String(media.id));
  const s = parseInt(String(season), 10) || 1;
  const e = parseInt(String(episode), 10) || 1;
  const embed = type === "movie" ? PLAYER + "/embed/movie/" + id : PLAYER + "/embed/tv/" + id + "/" + s + "/" + e;
  return request(embed, {}, EMBED_HEADERS).then(function(html) {
    const session = parseSession(typeof html === "string" ? html : "");
    if (!session.token)
      return [];
    return readHealth(session.token, session).then(function(ready) {
      return collect(ready.providers, 0, ready.token, ready, media, type, s, e, []);
    });
  }).catch(function() {
    return [];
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
if (typeof module_vumeto !== "undefined" && module_vumeto.exports)
  module_vumeto.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
