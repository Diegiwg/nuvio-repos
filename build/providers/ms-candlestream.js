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

// src/providers/ms-candlestream.ts
var exports_ms_candlestream = {};
__export(exports_ms_candlestream, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_ms_candlestream);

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

// src/providers/ms-candlestream.ts
var config = {
  id: "ms-candlestream",
  name: "CandleStream",
  base: "https://candlestream.xyz",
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
  "x-candlestream-client": "web",
  Referer: config.base + "/"
};
var API_NAMES = ["ophim", "hollymoviehd", "allmovies", "yflix", "hdhub", "vidzee"];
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
function tmdbProxy(endpoint, extra) {
  const url = config.base + "/api/tmdb?endpoint=" + encodeURIComponent(endpoint) + (extra || "");
  return requestJson(url, {}, HEADERS).then(function(data) {
    return data && data.ok ? data.data : null;
  }).catch(function() {
    return null;
  });
}
function searchUrl(query) {
  return config.base + "/api/tmdb?endpoint=" + encodeURIComponent("/search/multi") + "&query=" + encodeURIComponent(query) + "&page=1&include_adult=false";
}
function findMedia(title, mediaType, userConfig) {
  const type = wantedType(mediaType);
  return requestJson(searchUrl(String(title || "")), {}, HEADERS).then(function(data) {
    const payload = data && data.ok ? data.data : null;
    const rows = payload && Array.isArray(payload.results) ? payload.results : [];
    const sameType = rows.filter(function(row) {
      return row && (String(row.media_type || "") === type || type === "tv" && row.name);
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, String(title || ""), function(row) {
      return row ? String(row.title || row.name || "") : "";
    });
    if (!pick || !pick.id)
      return null;
    const id = String(pick.id);
    const date = String(pick.release_date || pick.first_air_date || "");
    const basic = {
      id,
      title: String(pick.title || pick.name || title),
      year: date.slice(0, 4),
      overview: pick.overview ? String(pick.overview) : "",
      poster: pick.poster_path ? "https://image.tmdb.org/t/p/w500" + pick.poster_path : "",
      backdrop: pick.backdrop_path ? "https://image.tmdb.org/t/p/w1280" + pick.backdrop_path : "",
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      mediaType: type
    };
    return tmdbProxy("/" + type + "/" + id, "&append_to_response=credits").then(function(info) {
      if (info) {
        if (info.title || info.name)
          basic.title = String(info.title || info.name);
        if (info.imdb_id)
          basic.imdbId = String(info.imdb_id);
        if (info.overview)
          basic.overview = String(info.overview);
        if (info.runtime)
          basic.runtime = Number(info.runtime);
        if (Array.isArray(info.genres)) {
          for (let i = 0;i < info.genres.length; i++) {
            if (info.genres[i] && info.genres[i].name)
              basic.genres.push(String(info.genres[i].name));
          }
        }
        if (info.credits && Array.isArray(info.credits.cast)) {
          for (let i = 0;i < info.credits.cast.length && i < 6; i++) {
            if (info.credits.cast[i] && info.credits.cast[i].name) {
              basic.cast.push(String(info.credits.cast[i].name));
            }
          }
        }
      }
      if (!basic.cast.length || !basic.runtime) {
        return fetchDetailsIfPossible(id, type, userConfig, basic);
      }
      return basic;
    });
  }).catch(function() {
    return null;
  });
}
function fetchDetailsIfPossible(id, type, userConfig, basic) {
  const list = keys(userConfig);
  const url = "https://api.tmdb.org/3/" + type + "/" + id + "?api_key=" + list[0] + "&language=en-US&append_to_response=credits";
  return requestJson(url, {}, HEADERS).then(function(info) {
    if (info && info.success !== false) {
      if (!basic.runtime && info.runtime)
        basic.runtime = Number(info.runtime);
      if (!basic.cast.length && info.credits && Array.isArray(info.credits.cast)) {
        for (let i = 0;i < info.credits.cast.length && i < 6; i++) {
          if (info.credits.cast[i] && info.credits.cast[i].name) {
            basic.cast.push(String(info.credits.cast[i].name));
          }
        }
      }
    }
    return basic;
  }).catch(function() {
    return basic;
  });
}
function enrichMetadata(config2, stream, source) {
  if (!source)
    return stream;
  const updated = Object.assign({}, stream);
  if (source.server || source.label)
    updated.server = String(source.server || source.label);
  const quality = source.quality || source.height || source.resolution;
  if (quality)
    updated.quality = normalizeQuality(String(quality));
  if (source.audio && Array.isArray(source.audio) && source.audio.length) {
    updated.audioLanguages = source.audio;
  }
  if (source.subtitles && Array.isArray(source.subtitles) && source.subtitles.length) {
    updated.subtitleLanguages = source.subtitles;
  }
  if (source.size || source.filesize)
    updated.size = String(source.size || source.filesize);
  if (source.codec)
    updated.codec = String(source.codec);
  if (source.bitrate)
    updated.bitrate = String(source.bitrate);
  updated.name = formatName(config2, updated);
  return updated;
}
function sourceUrl(type, id, season, episode, api) {
  const params = "type=" + encodeURIComponent(type) + "&id=" + encodeURIComponent(id) + "&server=candle&noAutoFallback=1&api=" + encodeURIComponent(api);
  if (type === "tv") {
    return config.base + "/api/candle-source?" + params + "&season=" + (parseInt(String(season), 10) || 1) + "&episode=" + (parseInt(String(episode), 10) || 1);
  }
  return config.base + "/api/candle-source?" + params;
}
function requestSource(type, id, season, episode, api) {
  return requestJson(sourceUrl(type, id, season, episode, api), {}, HEADERS).catch(function() {
    return null;
  });
}
function collectSources(payload, api) {
  if (!payload || payload.ok === false || !Array.isArray(payload.sources))
    return [];
  const out = [];
  const server = payload.server || payload.resolvedServer || {};
  for (let i = 0;i < payload.sources.length; i++) {
    const row = payload.sources[i];
    if (!row)
      continue;
    const url = String(row.proxiedUrl || row.url || "");
    if (!/^https?:\/\//.test(url))
      continue;
    out.push({
      url,
      label: row.label || "",
      server: server.name || api,
      quality: row.quality || row.height || row.resolution || "",
      audio: row.audio || row.audioLanguages || [],
      subtitles: row.subtitles || row.subtitleLanguages || [],
      size: row.size || row.filesize || "",
      codec: row.codec || "",
      bitrate: row.bitrate || ""
    });
  }
  return out;
}
function tryApis(type, id, season, episode, index, collected) {
  if (index >= API_NAMES.length)
    return Promise.resolve(collected);
  return requestSource(type, id, season, episode, API_NAMES[index]).then(function(payload) {
    const found = collectSources(payload, API_NAMES[index]);
    for (let i = 0;i < found.length; i++)
      collected.push(found[i]);
    if (collected.length)
      return collected;
    return tryApis(type, id, season, episode, index + 1, collected);
  });
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.id)
    return Promise.resolve([]);
  const type = wantedType(mediaType || media.mediaType || "movie");
  return tryApis(type, String(media.id), season, episode, 0, []).then(function(sources) {
    const streams = [];
    for (let i = 0;i < sources.length; i++) {
      const source = sources[i];
      const stream = makeStream(config, source.url, source.quality || "1080p", source.server, {
        "User-Agent": HEADERS["User-Agent"],
        Referer: config.base + "/",
        "x-candlestream-client": "web"
      }, media);
      streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
    }
    return streams;
  });
}
function getStreams(tmdbId, mediaType, season, episode, userConfig) {
  const id = String(tmdbId || "");
  const type = wantedType(mediaType);
  return resolveTitle(id, mediaType, keys(userConfig), HEADERS).then(function(title) {
    if (!title) {
      const fallback = { id, title: id, mediaType: type };
      return getPlayableStreams(fallback, type, season, episode);
    }
    return findMedia(title, type, userConfig).then(function(media) {
      if (!media)
        return getPlayableStreams({ id, title }, type, season, episode);
      return getPlayableStreams(media, type, season, episode);
    });
  }).then(function(streams) {
    return preflightStreams(streams, config);
  }).then(function(streams) {
    const result = [];
    for (let i = 0;i < streams.length; i++) {
      if (streams[i] && /^https?:\/\//.test(streams[i].url))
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
if (typeof module_ms_candlestream !== "undefined" && module_ms_candlestream.exports)
  module_ms_candlestream.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
