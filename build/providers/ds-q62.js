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

// src/providers/ds-q62.ts
var exports_ds_q62 = {};
__export(exports_ds_q62, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_ds_q62);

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

// src/providers/ds-q62.ts
var config = {
  id: "ds-q62",
  name: "Q62",
  base: "https://q62flix.ws",
  supportedTypes: ["movie", "tv"],
  contentLanguage: ["en"],
  formats: ["m3u8"],
  allow_pre_fetch: false,
  nameStyle: "rich",
  hasCustomEnricher: true
};
var API_BASE = "https://api.q62flix.ws";
var PROXY_BASE = "https://proxy.7movie.ws";
var HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " + "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "application/json, text/html, */*",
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
function englishTranslation(row) {
  const trans = row && row.translations || {};
  const direct = trans["en-US"] || trans.en || trans["en-GB"] || trans["en-AU"] || trans["en-CA"];
  if (direct)
    return direct;
  const names = Object.keys(trans);
  for (let i = 0;i < names.length; i++) {
    if (/^en/i.test(names[i]) && trans[names[i]])
      return trans[names[i]];
  }
  return {};
}
function rowTitle(row) {
  if (!row)
    return "";
  if (row.title || row.name)
    return String(row.title || row.name);
  const translation = englishTranslation(row);
  return String(translation.title || translation.name || "");
}
function findMedia(title, mediaType, userConfig) {
  const type = wantedType(mediaType);
  const kind = type === "movie" ? "movie" : "tvshow";
  let url = API_BASE + "/" + kind + "?q=" + encodeURIComponent(String(title || "").trim()) + "&page=0&size=20";
  if (kind === "tvshow")
    url += "&isAnime=false";
  return requestJson(url, {}, HEADERS).then(function(data) {
    const rows = data && Array.isArray(data.content) ? data.content : [];
    const pick = pickByTitle(rows, title, rowTitle);
    if (!pick || !pick.id)
      return null;
    const id = String(pick.id);
    const translation = englishTranslation(pick);
    const date = String(pick.releaseDate || pick.firstAirDate || "");
    const basic = {
      id,
      title: rowTitle(pick) || String(title),
      year: date.slice(0, 4),
      overview: translation.overview ? String(translation.overview) : "",
      poster: "",
      backdrop: "",
      rating: pick.voteAverage != null ? Number(pick.voteAverage) : null,
      genres: [],
      imdbId: pick.imdbId ? String(pick.imdbId) : null,
      runtime: pick.runtime != null ? Number(pick.runtime) : null,
      cast: [],
      kind,
      tmdbId: pick.tmdbId || null,
      maxReleaseResolution: pick.maxReleaseResolution ? String(pick.maxReleaseResolution) : "",
      maxReleaseRipType: pick.maxReleaseRipType ? String(pick.maxReleaseRipType) : "",
      originalLanguage: String(pick.originalLanguage || "")
    };
    if (Array.isArray(pick.tags)) {
      const genres = [];
      for (let i = 0;i < pick.tags.length && genres.length < 3; i++) {
        const name = pick.tags[i] && pick.tags[i].name;
        if (name && genres.indexOf(String(name)) === -1)
          genres.push(String(name));
      }
      basic.genres = genres;
    }
    if (!pick.tmdbId)
      return basic;
    return details(String(pick.tmdbId), type, userConfig).then(function(info) {
      if (!info)
        return basic;
      if (!basic.title && info.title)
        basic.title = info.title;
      if (!basic.year && info.year)
        basic.year = info.year;
      if (!basic.imdbId && info.imdbId)
        basic.imdbId = info.imdbId;
      if (!basic.overview && info.overview)
        basic.overview = info.overview;
      if (info.poster)
        basic.poster = info.poster;
      if (info.backdrop)
        basic.backdrop = info.backdrop;
      if (!basic.rating && info.rating)
        basic.rating = info.rating;
      if (!basic.genres.length && info.genres && info.genres.length)
        basic.genres = info.genres;
      if (info.cast && info.cast.length)
        basic.cast = info.cast;
      if (!basic.runtime && typeof info.runtime === "number")
        basic.runtime = info.runtime;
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
  if (source.server)
    updated.server = String(source.server);
  if (source.quality)
    updated.quality = normalizeQuality(String(source.quality));
  if (source.audioLanguages && source.audioLanguages.length) {
    const audio = source.audioLanguages;
    updated.audioLanguages = audio;
    updated.audio = audio[0];
  }
  if (source.subtitleLanguages && source.subtitleLanguages.length) {
    updated.subtitleLanguages = source.subtitleLanguages;
  }
  if (source.expiresIn)
    updated.expiresIn = String(source.expiresIn);
  const info = [];
  if (source.releaseId)
    info.push("release " + String(source.releaseId));
  if (source.ripType)
    info.push("rip " + String(source.ripType));
  if (source.resolution)
    info.push("source " + String(source.resolution));
  if (source.originalLanguage)
    info.push("original " + String(source.originalLanguage));
  if (info.length) {
    updated.description = (updated.description || "") + " — Q62: " + info.join(", ");
  }
  updated.name = formatName(config2, updated);
  return updated;
}
function releaseQuality(resolution, video) {
  const text = String(resolution || "");
  if (/UHD|4K/i.test(text))
    return "4k";
  if (/\d{3,4}/.test(text))
    return normalizeQuality(text);
  let max = 0;
  if (Array.isArray(video)) {
    for (let i = 0;i < video.length; i++) {
      const value = parseInt(String(video[i] && video[i].resolution || ""), 10);
      if (!isNaN(value) && value > max)
        max = value;
    }
  }
  return max ? normalizeQuality(String(max)) : "1080p";
}
function audioLabels(rows, fallback) {
  let source = rows;
  if (!Array.isArray(source) || !source.length)
    source = fallback;
  const out = [];
  if (!Array.isArray(source))
    return out;
  for (let i = 0;i < source.length; i++) {
    const row = source[i];
    if (!row)
      continue;
    const lang = typeof row === "string" ? row : row.language || row.lang || row.label;
    if (!lang)
      continue;
    const channels = typeof row === "string" ? 0 : parseInt(String(row.channels || ""), 10);
    const value = !isNaN(channels) && channels > 0 ? String(lang) + " " + channels + "ch" : String(lang);
    if (out.indexOf(value) === -1)
      out.push(value);
  }
  return out;
}
function subtitleLabels(rows, fallback) {
  let source = rows;
  if (!Array.isArray(source) || !source.length)
    source = fallback;
  const out = [];
  if (!Array.isArray(source))
    return out;
  for (let i = 0;i < source.length; i++) {
    const row = source[i];
    if (!row)
      continue;
    const value = typeof row === "string" ? row : row.language || row.lang || row.label;
    if (value && out.indexOf(String(value)) === -1)
      out.push(String(value));
  }
  return out;
}
function ttlLabel(expires) {
  const timestamp = parseInt(String(expires || ""), 10);
  if (!timestamp || isNaN(timestamp))
    return "";
  const seconds = timestamp - Math.floor(Date.now() / 1000);
  if (seconds <= 0)
    return "";
  const hours = Math.floor(seconds / 3600);
  if (hours >= 1)
    return hours + "h";
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 1)
    return minutes + "m";
  return seconds + "s";
}
function proxyUrl(release) {
  if (!release)
    return "";
  const path = String(release.m3u8Url || "");
  if (!path)
    return "";
  if (/^https?:\/\//.test(path))
    return path;
  if (!release.streamToken)
    return "";
  return PROXY_BASE + path;
}
function buildSource(release, meta, media) {
  const ripType = String(meta && meta.ripType || media.maxReleaseRipType || "");
  const resolution = String(meta && meta.resolution || media.maxReleaseResolution || "");
  return {
    quality: releaseQuality(resolution, release && release.video),
    resolution,
    ripType,
    releaseId: String(release && release.id || meta && meta.id || ""),
    server: "Q62 proxy" + (ripType ? " " + ripType : ""),
    audioLanguages: audioLabels(release && release.audios, meta && meta.audioLocales),
    subtitleLanguages: subtitleLabels(release && release.subtitles, meta && meta.subtitleLocales),
    expiresIn: ttlLabel(release && release.streamTokenExpires),
    originalLanguage: String(release && release.originalLanguage || media.originalLanguage || "")
  };
}
function makeReleaseStream(release, meta, media) {
  const url = proxyUrl(release);
  if (!url)
    return null;
  const source = buildSource(release, meta, media);
  const stream = makeStream(config, url, source.quality, source.server, {
    "User-Agent": HEADERS["User-Agent"],
    Referer: config.base + "/"
  }, media);
  return enrichMetadata(config, applySourceInfo(config, stream, source), source);
}
function hasUrl(streams, url) {
  for (let i = 0;i < streams.length; i++) {
    if (streams[i].url === url)
      return true;
  }
  return false;
}
function addRelease(media, base, releases, index, streams) {
  if (index >= releases.length)
    return Promise.resolve(streams);
  const meta = releases[index] || {};
  if (!meta.id)
    return addRelease(media, base, releases, index + 1, streams);
  const url = base + "/release?releaseId=" + encodeURIComponent(String(meta.id));
  return requestJson(url, {}, HEADERS).then(function(release) {
    const stream = makeReleaseStream(release, meta, media);
    if (stream && !hasUrl(streams, stream.url))
      streams.push(stream);
    return addRelease(media, base, releases, index + 1, streams);
  }).catch(function() {
    return addRelease(media, base, releases, index + 1, streams);
  });
}
function movieStreams(media, streams) {
  const url = API_BASE + "/movie/" + encodeURIComponent(String(media.id)) + "/releases";
  return requestJson(url, {}, HEADERS).then(function(releases) {
    if (!Array.isArray(releases) || !releases.length)
      return streams;
    const base = API_BASE + "/movie/" + encodeURIComponent(String(media.id));
    return addRelease(media, base, releases, 0, streams);
  }).catch(function() {
    return streams;
  });
}
function episodeStreams(media, seasonId, episodeNumber, streams) {
  const url = API_BASE + "/season/" + encodeURIComponent(seasonId) + "/episode";
  return requestJson(url, {}, HEADERS).then(function(episodes) {
    const rows = Array.isArray(episodes) ? episodes : [];
    if (!rows.length)
      return streams;
    let chosen = rows[0];
    for (let i = 0;i < rows.length; i++) {
      if (parseInt(String(rows[i] && rows[i].episodeNumber), 10) === episodeNumber) {
        chosen = rows[i];
        break;
      }
    }
    if (!chosen || !chosen.id)
      return streams;
    const base = API_BASE + "/season/" + encodeURIComponent(seasonId) + "/episode/" + encodeURIComponent(String(chosen.id));
    return requestJson(base + "/releases", {}, HEADERS).then(function(releases) {
      if (!Array.isArray(releases) || !releases.length)
        return streams;
      return addRelease(media, base, releases, 0, streams);
    }).catch(function() {
      return streams;
    });
  }).catch(function() {
    return streams;
  });
}
function seasonStreams(media, seasonNumber, episodeNumber, streams) {
  const url = API_BASE + "/tvshow/" + encodeURIComponent(String(media.id)) + "/season";
  return requestJson(url, {}, HEADERS).then(function(seasons) {
    const rows = Array.isArray(seasons) ? seasons : [];
    if (!rows.length)
      return streams;
    let chosen = rows[0];
    for (let i = 0;i < rows.length; i++) {
      if (parseInt(String(rows[i] && rows[i].seasonNumber), 10) === seasonNumber) {
        chosen = rows[i];
        break;
      }
    }
    if (!chosen || !chosen.id)
      return streams;
    return episodeStreams(media, String(chosen.id), episodeNumber, streams);
  }).catch(function() {
    return streams;
  });
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.id)
    return Promise.resolve([]);
  if (wantedType(mediaType) === "movie")
    return movieStreams(media, []);
  return seasonStreams(media, parseInt(String(season), 10) || 1, parseInt(String(episode), 10) || 1, []);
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
if (typeof module_ds_q62 !== "undefined" && module_ds_q62.exports)
  module_ds_q62.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
