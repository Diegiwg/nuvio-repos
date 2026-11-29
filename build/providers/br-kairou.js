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

// src/providers/br-kairou.ts
var exports_br_kairou = {};
__export(exports_br_kairou, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_br_kairou);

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

// src/providers/br-kairou.ts
var config = {
  id: "br-kairou",
  name: "Kairou",
  base: "https://www.kairou.space",
  supportedTypes: ["movie", "tv"],
  contentLanguage: ["pt-BR"],
  formats: ["m3u8", "mp4"],
  allow_pre_fetch: false,
  nameStyle: "rich",
  hasCustomEnricher: true
};
var TMDB_PROXY = config.base + "/api/tmdb";
var HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " + "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "application/json, text/html, */*",
  Referer: config.base + "/"
};
function wantedType(mediaType) {
  return String(mediaType).toLowerCase().indexOf("movie") !== -1 ? "movie" : "tv";
}
function detailUrl(id, type) {
  return TMDB_PROXY + "/" + type + "/" + encodeURIComponent(String(id || ""));
}
function siteDetails(id, type) {
  if (!id)
    return Promise.resolve(null);
  return requestJson(detailUrl(id, type), {}, HEADERS).then(function(data) {
    if (!data || data.success === false)
      return null;
    const genres = [];
    if (Array.isArray(data.genres)) {
      for (let i = 0;i < data.genres.length; i++) {
        if (data.genres[i] && data.genres[i].name)
          genres.push(String(data.genres[i].name));
      }
    }
    const date = type === "movie" ? data.release_date : data.first_air_date;
    return {
      title: String(data.title || data.name || data.original_title || data.original_name || ""),
      year: String(String(date || "").slice(0, 4)),
      imdbId: data.imdb_id ? String(data.imdb_id) : "",
      overview: data.overview ? String(data.overview) : "",
      genres,
      rating: data.vote_average != null ? Number(data.vote_average) : null,
      runtime: data.runtime != null ? Number(data.runtime) : null
    };
  }).catch(function() {
    return null;
  });
}
function resolveTitle(tmdbId, mediaType) {
  const id = String(tmdbId || "");
  if (!/^\d+$/.test(id))
    return Promise.resolve("");
  return siteDetails(id, wantedType(mediaType)).then(function(data) {
    return data ? data.title : "";
  });
}
function findMedia(title, mediaType, userConfig) {
  const type = wantedType(mediaType);
  const query = String(title || "");
  const url = TMDB_PROXY + "/search/" + type + "?query=" + encodeURIComponent(query) + "&page=1";
  return requestJson(url, {}, HEADERS).then(function(data) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const pick = pickByTitle(rows, query, function(row) {
      return row ? String(row.title || row.name || "") : "";
    });
    if (!pick || !pick.id)
      return null;
    const id = String(pick.id);
    return siteDetails(id, type).then(function(data) {
      const date = pick.release_date || pick.first_air_date || "";
      const media = {
        id,
        tmdbId: id,
        title: data && data.title || pick.title || pick.name || query,
        year: data && data.year || String(String(date).slice(0, 4)),
        imdbId: data && data.imdbId || "",
        overview: data && data.overview || pick.overview || "",
        rating: data && data.rating || pick.vote_average || null,
        genres: data && data.genres || [],
        runtime: data && data.runtime || null,
        mediaType: type
      };
      return media;
    });
  }).catch(function() {
    return null;
  });
}
function enrichMetadata(config2, stream, source) {
  if (!source)
    return stream;
  const updated = Object.assign({}, stream);
  const fansub = typeof source.fansub === "string" ? String(source.fansub) : "";
  const label = source.serverLabel || fansub || source.provider || source.server;
  if (label)
    updated.server = String(label);
  if (Array.isArray(source.audioTracks) && source.audioTracks.length) {
    const audio = [];
    for (let i = 0;i < source.audioTracks.length; i++) {
      const track = source.audioTracks[i] || {};
      const value = track.label || track.language || "";
      if (value && audio.indexOf(String(value)) === -1)
        audio.push(String(value));
    }
    if (audio.length) {
      updated.audioLanguages = audio;
      updated.audio = audio[0];
    }
  }
  if (Array.isArray(source.subtitles) && source.subtitles.length) {
    const subtitles = [];
    for (let i = 0;i < source.subtitles.length; i++) {
      const sub = source.subtitles[i];
      const value = typeof sub === "string" ? sub : sub && (sub.label || sub.language) || "Subtitle " + (i + 1);
      if (value && subtitles.indexOf(String(value)) === -1)
        subtitles.push(String(value));
    }
    if (subtitles.length)
      updated.subtitleLanguages = subtitles;
  }
  if (source.height || source.resolution) {
    updated.quality = normalizeQuality(String(source.height || source.resolution));
  }
  if (source.latencyMs)
    updated.latency = String(source.latencyMs) + "ms";
  if (source.size)
    updated.size = String(source.size);
  if (source.codec)
    updated.codec = String(source.codec);
  const encodedUrl = String(source.url || "");
  const inner = decodeURIComponent((encodedUrl.split("url=")[1] || "").split("&")[0]);
  const expires = parseInt((inner.match(/expires=(\d+)/) || [])[1] || "0", 10);
  if (expires > 0) {
    const seconds = expires - Math.floor(Date.now() / 1000);
    if (seconds > 0)
      updated.expiresIn = Math.max(1, Math.round(seconds / 60)) + "min";
  }
  const kind = String(source.kind || "").toLowerCase();
  if (kind === "hls" || kind === "mp4") {
    updated.format = kind === "hls" ? "m3u8" : "mp4";
    updated.type = updated.format;
  }
  updated.name = formatName(config2, updated);
  return updated;
}
function extractUrl(media, type, season, episode) {
  const id = String(media.tmdbId || media.id || "");
  let params = "?type=" + type + "&tmdbId=" + encodeURIComponent(id) + "&title=" + encodeURIComponent(media.title || "") + "&year=" + encodeURIComponent(String(media.year || ""));
  if (type === "tv") {
    params += "&season=" + (parseInt(String(season), 10) || 1) + "&episode=" + (parseInt(String(episode), 10) || 1);
  }
  return config.base + "/api/extract" + params;
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.id)
    return Promise.resolve([]);
  const current = media;
  const type = wantedType(mediaType);
  return requestJson(extractUrl(current, type, season, episode), {}, HEADERS).then(function(data) {
    const sources = data && Array.isArray(data.sources) ? data.sources : [];
    const streams = [];
    const seen = {};
    for (let i = 0;i < sources.length; i++) {
      const source = sources[i] || {};
      const key = source.id ? String(source.id) : String(source.url || "") + "|" + String(source.height || source.resolution || "");
      if (seen[key])
        continue;
      seen[key] = true;
      const kind = String(source.kind || "").toLowerCase();
      if (kind !== "hls" && kind !== "mp4")
        continue;
      let url = String(source.url || "");
      const encodedTarget = decodeURIComponent((url.split("url=")[1] || "").split("&")[0]);
      const expiresAt = parseInt((encodedTarget.match(/expires=(\d+)/) || [])[1] || "0", 10);
      if (expiresAt > 0 && expiresAt <= Math.floor(Date.now() / 1000) + 60)
        continue;
      if (!/^https?:\/\//.test(url)) {
        url = config.base + "/" + url.replace(/^\//, "");
      }
      const quality = normalizeQuality(String(source.height || source.resolution || ""));
      const label = String(source.serverLabel || source.fansub || source.provider || config.name);
      const stream = makeStream(config, url, quality, label, {
        "User-Agent": HEADERS["User-Agent"],
        Referer: config.base + "/"
      }, media);
      streams.push(enrichMetadata(config, stream, source));
    }
    return streams;
  }).catch(function() {
    return [];
  });
}
function getStreams(tmdbId, mediaType, season, episode, userConfig) {
  return resolveTitle(String(tmdbId || ""), mediaType).then(function(title) {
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
if (typeof module_br_kairou !== "undefined" && module_br_kairou.exports)
  module_br_kairou.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
