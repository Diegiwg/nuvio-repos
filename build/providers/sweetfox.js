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

// src/providers/sweetfox.ts
var exports_sweetfox = {};
__export(exports_sweetfox, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_sweetfox);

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

// src/providers/sweetfox.ts
var config = {
  id: "sweetfox",
  name: "SweetFox",
  base: "https://sweetfox.st",
  supportedTypes: ["movie", "tv"],
  contentLanguage: ["en"],
  formats: [],
  allow_pre_fetch: false,
  nameStyle: "rich",
  hasCustomEnricher: true
};
var IMG = "https://image.tmdb.org/t/p/w500";
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " + "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
var HEADERS = {
  "User-Agent": UA,
  Accept: "application/json, text/html, */*",
  Referer: config.base + "/"
};
var PLAYER_HEADERS = {
  "User-Agent": UA,
  Accept: "application/json",
  Origin: "https://player.vidqueen.st",
  Referer: "https://player.vidqueen.st/"
};
var PLAYER_APIS = [
  { host: "https://q.vidgold.vip", server: "VidQueen" },
  { host: "https://g.vidgold.vip", server: "VidGold" }
];
var SOURCES = ["s1", "s2", "s3", "s4"];
function wantedType(mediaType) {
  return String(mediaType).toLowerCase().indexOf("movie") !== -1 ? "movie" : "tv";
}
function normalizeUrl(value) {
  return String(value || "").replace(/\\\//g, "/").replace(/&amp;/g, "&");
}
function imageUrl(path) {
  return path ? IMG + String(path) : "";
}
function siteDetails(id, type) {
  const url = config.base + "/tmdb/" + type + "/" + encodeURIComponent(id) + "?language=en-US";
  return requestJson(url, {}, HEADERS).catch(function() {
    return null;
  });
}
function siteTitle(tmdbId, mediaType) {
  const id = String(tmdbId || "");
  const type = wantedType(mediaType);
  if (id.indexOf("tt") === 0) {
    return requestJson("https://v3-cinemeta.strem.io/meta/" + (type === "movie" ? "movie" : "series") + "/" + id + ".json", {}, HEADERS).then(function(data) {
      return data && data.meta && data.meta.name || "";
    }).catch(function() {
      return "";
    });
  }
  if (!/^\d+$/.test(id))
    return Promise.resolve(id);
  return siteDetails(id, type).then(function(data) {
    if (!data || data.success === false)
      return "";
    return String(data.title || data.name || data.original_title || data.original_name || "");
  });
}
function findMedia(title, mediaType, userConfig) {
  const type = wantedType(mediaType);
  const query = String(title || "");
  const url = config.base + "/tmdb/search/multi?query=" + encodeURIComponent(query) + "&language=en-US";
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
      poster: imageUrl(pick.poster_path),
      backdrop: imageUrl(pick.backdrop_path),
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      cast: []
    };
    return siteDetails(id, type).then(function(data) {
      if (!data || data.success === false)
        return basic;
      if (data.title || data.name)
        basic.title = String(data.title || data.name);
      const release = String(data.release_date || data.first_air_date || "").slice(0, 4);
      if (release)
        basic.year = release;
      if (data.overview)
        basic.overview = String(data.overview);
      if (data.poster_path)
        basic.poster = imageUrl(data.poster_path);
      if (data.backdrop_path)
        basic.backdrop = imageUrl(data.backdrop_path);
      if (data.imdb_id)
        basic.imdbId = String(data.imdb_id);
      if (data.vote_average)
        basic.rating = Number(data.vote_average);
      if (Array.isArray(data.genres)) {
        const names = [];
        for (let i = 0;i < data.genres.length; i++) {
          if (data.genres[i] && data.genres[i].name)
            names.push(String(data.genres[i].name));
        }
        if (names.length)
          basic.genres = names;
      }
      const minutes = data.runtime != null ? data.runtime : Array.isArray(data.episode_run_time) ? data.episode_run_time[0] : data.episode_run_time;
      const parsed = parseInt(String(minutes), 10);
      if (!isNaN(parsed))
        basic.runtime = parsed;
      if (data.credits && Array.isArray(data.credits.cast)) {
        const cast = [];
        for (let i = 0;i < data.credits.cast.length && i < 6; i++) {
          const person = data.credits.cast[i];
          if (person && person.name)
            cast.push(String(person.name));
        }
        if (cast.length)
          basic.cast = cast;
      }
      return basic;
    });
  }).catch(function() {
    return null;
  });
}
function enrichMetadata(config2, stream, source) {
  if (!source)
    return stream;
  const updated = applySourceInfo(config2, stream, source);
  const label = source.serverLabel || source.label || source.server || source.host || source.provider;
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
  if (!audio.length) {
    const raw = source.audioLanguages || source.audio || source.lang || source.language;
    if (raw)
      audio = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (audio.length) {
    updated.audioLanguages = audio;
    updated.audio = audio[0];
  }
  let subs = [];
  if (Array.isArray(source.subtitles) && source.subtitles.length) {
    for (let i = 0;i < source.subtitles.length; i++) {
      const item = source.subtitles[i];
      const value = typeof item === "string" ? item : item && (item.label || item.language || item.name) || "Subtitle " + (i + 1);
      if (value && subs.indexOf(String(value)) === -1)
        subs.push(String(value));
    }
  }
  if (!subs.length) {
    const raw = source.subtitleLanguages || source.captions || source.subs;
    if (raw)
      subs = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (subs.length)
    updated.subtitleLanguages = subs;
  const quality = source.height || source.resolution || source.quality;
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
  if (source.encrypted === true)
    updated.encrypted = true;
  if (source.expiresIn || source.ttl)
    updated.expiresIn = String(source.expiresIn || source.ttl);
  if (source.latencyMs)
    updated.latency = String(source.latencyMs) + "ms";
  else if (source.latency)
    updated.latency = String(source.latency);
  updated.name = formatName(config2, updated);
  return updated;
}
function qualityOf(source, url, meta) {
  const raw = source.quality || source.resolution || source.height || meta && (meta.quality || meta.resolution || meta.height);
  if (raw)
    return normalizeQuality(String(raw));
  const match = /(\d{3,4})p/i.exec(String(url));
  if (match)
    return normalizeQuality(match[1]);
  if (source.uhd === true || meta && meta.uhd === true)
    return "4k";
  return "";
}
function dedupe(url, streams) {
  for (let i = 0;i < streams.length; i++) {
    if (streams[i].url === url)
      return true;
  }
  return false;
}
function collectSource(data, api, media, streams) {
  if (!data || !data.source)
    return;
  const src = data.source;
  const url = normalizeUrl(typeof src.url === "string" ? src.url : "");
  if (!/^https?:\/\//.test(url) || !/\.(m3u8|mp4)(\?|$)/i.test(url))
    return;
  if (dedupe(url, streams))
    return;
  const quality = qualityOf(src, url, data.meta);
  if (!quality)
    return;
  const info = Object.assign({}, src, {
    server: api.server,
    host: api.host,
    quality,
    audio: src.audio || src.audioLanguages || data.meta && data.meta.audio || "",
    subtitles: data.subtitles || src.subtitles || src.captions || [],
    bitrate: src.bitrate || "",
    codec: src.codec || "",
    expiresIn: src.expiresIn || src.ttl || "",
    ready: data.ready === true
  });
  const headers = {
    "User-Agent": UA,
    Referer: api.host + "/"
  };
  const stream = makeStream(config, url, quality, api.server, headers, media);
  streams.push(enrichMetadata(config, applySourceInfo(config, stream, info), info));
}
function apiPath(type, id, season, episode, source) {
  let path = "/" + type + "?id=" + encodeURIComponent(id) + "&mode=json&sources=" + source;
  if (type === "tv") {
    path += "&season=" + (parseInt(String(season), 10) || 1) + "&episode=" + (parseInt(String(episode), 10) || 1);
  } else if (source === "s4") {
    path += "&sw=1";
  }
  return path;
}
function fromApis(apis, apiIndex, sourceIndex, media, type, season, episode, streams) {
  if (apiIndex >= apis.length)
    return Promise.resolve(streams);
  if (sourceIndex >= SOURCES.length) {
    return fromApis(apis, apiIndex + 1, 0, media, type, season, episode, streams);
  }
  const api = apis[apiIndex];
  const url = api.host + apiPath(type, String(media.id), season, episode, SOURCES[sourceIndex]);
  return requestJson(url, {}, PLAYER_HEADERS).then(function(data) {
    collectSource(data, api, media, streams);
    return fromApis(apis, apiIndex, sourceIndex + 1, media, type, season, episode, streams);
  }).catch(function() {
    return fromApis(apis, apiIndex, sourceIndex + 1, media, type, season, episode, streams);
  });
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.id)
    return Promise.resolve([]);
  return fromApis(PLAYER_APIS, 0, 0, media, wantedType(mediaType), season, episode, []);
}
function getStreams(tmdbId, mediaType, season, episode, userConfig) {
  return siteTitle(String(tmdbId || ""), mediaType).then(function(title) {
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
      if (streams[i] && streams[i].url && /^https?:\/\//.test(streams[i].url)) {
        result.push(streams[i]);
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
if (typeof module_sweetfox !== "undefined" && module_sweetfox.exports)
  module_sweetfox.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
