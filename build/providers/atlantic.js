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

// src/providers/atlantic.ts
var exports_atlantic = {};
__export(exports_atlantic, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_atlantic);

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

// src/providers/atlantic.ts
var config = {
  id: "atlantic",
  name: "Atlantic",
  base: "https://atlantic.bz",
  supportedTypes: ["movie", "tv"],
  contentLanguage: ["en"],
  formats: ["m3u8"],
  allow_pre_fetch: false,
  nameStyle: "rich",
  hasCustomEnricher: true
};
var TMDB = "https://db.hls.lol/3";
var PAL = "https://pal.hls.lol/fs/embed";
var TMDB_KEY = "1865f43a0549ca50d341dd9ab8b29f49";
var IMG = "https://image.tmdb.org/t/p/w500";
var HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " + "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "application/json, text/html, */*",
  Referer: config.base + "/"
};
var EMBED_HEADERS = {
  "User-Agent": HEADERS["User-Agent"],
  Accept: "text/html,application/xhtml+xml, */*",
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
  return [TMDB_KEY];
}
function resolveTitle(tmdbId, mediaType, userConfig) {
  const id = String(tmdbId || "");
  if (!/^\d+$/.test(id))
    return Promise.resolve(/^tt\d+/.test(id) ? "" : id);
  const list = keys(userConfig);
  let index = 0;
  function next() {
    if (index >= list.length)
      return Promise.resolve("");
    const url = TMDB + "/" + wantedType(mediaType) + "/" + id + "?api_key=" + list[index++] + "&language=en-US";
    return requestJson(url, {}, HEADERS).then(function(data) {
      if (!data || data.success === false)
        return next();
      return String(data.title || data.name || data.original_title || data.original_name || "");
    }).catch(function() {
      return next();
    });
  }
  return next();
}
function siteDetails(id, type, userConfig) {
  if (!id)
    return Promise.resolve(null);
  const url = TMDB + "/" + type + "/" + id + "?api_key=" + keys(userConfig)[0] + "&language=en-US&append_to_response=credits";
  return requestJson(url, {}, HEADERS).then(function(data) {
    if (!data || data.success === false)
      return null;
    const genres = [];
    if (Array.isArray(data.genres)) {
      for (let i = 0;i < data.genres.length; i++) {
        if (data.genres[i] && data.genres[i].name)
          genres.push(String(data.genres[i].name));
      }
    }
    const cast = [];
    if (data.credits && Array.isArray(data.credits.cast)) {
      for (let i = 0;i < data.credits.cast.length && i < 6; i++) {
        if (data.credits.cast[i] && data.credits.cast[i].name)
          cast.push(String(data.credits.cast[i].name));
      }
    }
    const runtime = data.runtime || (Array.isArray(data.episode_run_time) ? data.episode_run_time[0] : data.episode_run_time);
    const number = parseInt(runtime, 10);
    return {
      id,
      title: String(data.title || data.name || data.original_title || ""),
      year: String(String(data.release_date || data.first_air_date || "").slice(0, 4)),
      imdbId: data.imdb_id ? String(data.imdb_id) : null,
      overview: data.overview ? String(data.overview) : "",
      poster: data.poster_path ? IMG + data.poster_path : "",
      backdrop: data.backdrop_path ? IMG + data.backdrop_path : "",
      rating: data.vote_average != null ? Number(data.vote_average) : null,
      genres,
      runtime: isNaN(number) ? null : number,
      cast
    };
  }).catch(function() {
    return null;
  });
}
function findMedia(title, mediaType, userConfig) {
  const type = wantedType(mediaType);
  const query = String(title || "");
  const url = TMDB + "/search/multi?query=" + encodeURIComponent(query) + "&page=1&api_key=" + keys(userConfig)[0];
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
      year: date.slice(0, 4),
      overview: pick.overview ? String(pick.overview) : "",
      poster: pick.poster_path ? IMG + pick.poster_path : "",
      backdrop: pick.backdrop_path ? IMG + pick.backdrop_path : "",
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      mediaType: type
    };
    return siteDetails(id, type, userConfig).then(function(info) {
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
  const label = source.serverLabel || source.fansub || source.server || source.provider;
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
  } else if (Array.isArray(source.captions) && source.captions.length) {
    for (let i = 0;i < source.captions.length; i++) {
      const caption = source.captions[i];
      const value = typeof caption === "string" ? caption : caption && (caption.label || caption.language) || "";
      if (value && subtitles.indexOf(String(value)) === -1)
        subtitles.push(String(value));
    }
  }
  if (subtitles.length)
    updated.subtitleLanguages = subtitles;
  if (source.height || source.resolution || source.quality) {
    updated.quality = normalizeQuality(String(source.height || source.resolution || source.quality));
  }
  if (source.bitrate)
    updated.bitrate = String(source.bitrate);
  if (source.size || source.filesize)
    updated.size = String(source.size || source.filesize);
  if (source.codec)
    updated.codec = String(source.codec);
  if (source.latencyMs)
    updated.latency = String(source.latencyMs) + "ms";
  if (source.image && /^https?:\/\//.test(String(source.image))) {
    updated.poster = String(source.image);
  }
  const ttl = expiryData(String(source.url || updated.url || "")).ttl;
  const remaining = formatTtl(ttl);
  if (remaining)
    updated.expiresIn = remaining;
  updated.name = formatName(config2, updated);
  return updated;
}
function normalizeUrl(value) {
  return String(value || "").replace(/\\\//g, "/").replace(/\\u002F/gi, "/").replace(/&amp;/g, "&").replace(/^\\+/, "");
}
function isMediaUrl(url) {
  const value = String(url || "");
  if (!/^https?:\/\//i.test(value))
    return false;
  if (!/\.m3u8(?:[?#]|$)/i.test(value))
    return false;
  if (/atlantic\.(?:bz|st)|fprime\.at/i.test(value))
    return false;
  if (/\.html?(?:[?#]|$)/i.test(value))
    return false;
  return true;
}
function expiryData(url) {
  const issued = parseInt((String(url).match(/[?&]s=(\d+)/) || [])[1] || "0", 10);
  const lifetime = parseInt((String(url).match(/[?&]e=(\d+)/) || [])[1] || "0", 10);
  if (!issued || !lifetime)
    return { expiresAt: 0, ttl: 0 };
  const expiresAt = issued + lifetime;
  return { expiresAt, ttl: expiresAt - Math.floor(Date.now() / 1000) };
}
function isExpired(url) {
  const data = expiryData(url);
  return data.expiresAt > 0 && data.ttl <= 60;
}
function formatTtl(seconds) {
  if (!seconds || seconds <= 0)
    return "";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60)
    return Math.max(1, minutes) + "m";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours + "h" + (rest ? rest + "m" : "");
}
function formatBitrate(value) {
  const bits = parseInt(String(value || ""), 10);
  if (!bits || bits <= 0)
    return "";
  return (bits / 1e6).toFixed(1) + "Mbps";
}
function serverLabel(embedName, url) {
  const parts = [];
  if (embedName)
    parts.push(String(embedName));
  const host = (/^https?:\/\/([^\/]+)/i.exec(String(url)) || [])[1] || "";
  let tag = "";
  if (/vmnow/i.test(host))
    tag = "VMNOW";
  else if (/vmpx/i.test(host))
    tag = "VMPX";
  else if (/embedsun/i.test(host))
    tag = "FileSuN";
  else if (host)
    tag = host;
  if (tag && parts.indexOf(tag) === -1)
    parts.push(tag);
  return parts.join("/") || config.name;
}
function collectM3u8(html) {
  const text = normalizeUrl(typeof html === "string" ? html : "");
  const re = /https?:\/\/[^"'<>\s]+?\.m3u8(?:\?[^"'<>\s]*)?/gi;
  const out = [];
  let match;
  while ((match = re.exec(text)) !== null) {
    const url = match[0].replace(/[),;]+$/, "");
    if (out.indexOf(url) !== -1)
      continue;
    out.push(url);
  }
  return out;
}
function field(text, name) {
  const re = new RegExp(`["']?` + name + `["']?\\s*:\\s*["']([^"']{1,300})["']`, "i");
  const match = re.exec(String(text || ""));
  return match && match[1] ? match[1] : "";
}
function collectCaptions(html) {
  const text = String(html || "");
  const re = /\{[^{}]{0,900}?kind\s*:\s*["']captions["'][^{}]{0,900}?\}/gi;
  const tracks = [];
  const seen = {};
  let match;
  while ((match = re.exec(text)) !== null) {
    const file = field(match[0], "file");
    const label = field(match[0], "label");
    if (!/^https?:\/\//i.test(file) || /blob:/i.test(file))
      continue;
    if (/upload subtitle/i.test(label))
      continue;
    const key = file + "|" + label;
    if (seen[key])
      continue;
    seen[key] = true;
    tracks.push({ file, label: label || "Subtitle", kind: "captions" });
  }
  return tracks;
}
function sourceFromHtml(html, embedName, url) {
  const text = typeof html === "string" ? html : "";
  const at = text.indexOf("player.setup(");
  const block = at === -1 ? text : text.slice(at, at + 6000);
  const tracks = collectCaptions(text);
  const languages = [];
  for (let i = 0;i < tracks.length; i++) {
    if (languages.indexOf(String(tracks[i].label)) === -1)
      languages.push(String(tracks[i].label));
  }
  return {
    url,
    server: serverLabel(embedName, url),
    quality: field(block, "label"),
    bitrate: formatBitrate(field(block, "bitrate")),
    image: field(block, "image"),
    subtitles: tracks,
    subtitleLanguages: languages,
    expiresIn: formatTtl(expiryData(url).ttl)
  };
}
function addFromEmbed(html, embedName, media, streams) {
  const urls = collectM3u8(html);
  for (let i = 0;i < urls.length; i++) {
    const url = urls[i];
    if (!isMediaUrl(url) || isExpired(url))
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
    const source = sourceFromHtml(html, embedName, url);
    const stream = makeStream(config, url, normalizeQuality(String(source.quality || "")), String(source.server), {
      "User-Agent": EMBED_HEADERS["User-Agent"],
      Referer: "https://embedsun.cc/"
    }, media, source.subtitles);
    streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
  }
}
function followEmbeds(embeds, media, streams, index) {
  if (index >= embeds.length)
    return Promise.resolve(streams);
  const embed = embeds[index] || {};
  const url = String(embed.url || "");
  const name = String(embed.name || config.name);
  const next = function() {
    return followEmbeds(embeds, media, streams, index + 1);
  };
  if (!/^https?:\/\/(?:www\.)?embedsun\.cc\//i.test(url))
    return next();
  return request(url, {}, EMBED_HEADERS).then(function(html) {
    addFromEmbed(typeof html === "string" ? html : "", name, media, streams);
    return next();
  }).catch(function() {
    return next();
  });
}
function embedUrl(media, mediaType, season, episode) {
  const isMovie = wantedType(mediaType) === "movie";
  let params = "?title=" + encodeURIComponent(String(media.title || "")) + "&type=" + (isMovie ? "movie" : "tv");
  if (media.year)
    params += "&year=" + encodeURIComponent(String(media.year));
  if (!isMovie) {
    params += "&seasonId=" + (parseInt(String(season), 10) || 1) + "&episodeId=" + (parseInt(String(episode), 10) || 1);
  }
  return PAL + params;
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.title)
    return Promise.resolve([]);
  return requestJson(embedUrl(media, mediaType, season, episode), {}, HEADERS).then(function(data) {
    const foundTitle = data && data.title ? normalizeTitle(String(data.title)) : "";
    const wanted = normalizeTitle(String(media.title || ""));
    if (foundTitle && wanted && foundTitle.indexOf(wanted) === -1 && wanted.indexOf(foundTitle) === -1)
      return [];
    const foundYear = parseInt(String(data && data.year || ""), 10);
    const mediaYear = parseInt(String(media.year || ""), 10);
    if (foundYear && mediaYear && Math.abs(foundYear - mediaYear) > 1)
      return [];
    const embeds = data && Array.isArray(data.embeds) ? data.embeds : [];
    return followEmbeds(embeds, media, [], 0);
  }).catch(function() {
    return [];
  });
}
function getStreams(tmdbId, mediaType, season, episode, userConfig) {
  return resolveTitle(String(tmdbId || ""), mediaType, userConfig).then(function(title) {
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
      if (stream && stream.url && isMediaUrl(stream.url) && !isExpired(stream.url)) {
        result.push(stream);
      }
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
if (typeof module_atlantic !== "undefined" && module_atlantic.exports)
  module_atlantic.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
