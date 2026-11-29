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

// src/providers/ds-subsl.ts
var exports_ds_subsl = {};
__export(exports_ds_subsl, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_ds_subsl);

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

// src/providers/ds-subsl.ts
var config = {
  id: "ds-subsl",
  name: "SubSL",
  base: "https://subsl.top",
  supportedTypes: ["movie", "tv"],
  contentLanguage: ["en"],
  formats: ["mp4"],
  allow_pre_fetch: false,
  nameStyle: "rich",
  hasCustomEnricher: true
};
var HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " + "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "application/json, text/html, */*",
  Referer: config.base + "/"
};
var SUBSL_API = "https://arrangement-devel-holiday-significant.trycloudflare.com";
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
function yearOf(value) {
  const year = parseInt(String(value || "").slice(0, 4), 10);
  return isNaN(year) ? null : year;
}
function subtitleFiles(value) {
  const url = String(value || "");
  if (!/^https?:\/\//.test(url) || !/\.srt(?:\?|$)/i.test(url))
    return [];
  return [{ file: url, label: "SRT", kind: "captions" }];
}
function findMedia(title, mediaType) {
  const type = wantedType(mediaType);
  const query = String(title || "").trim();
  if (!query)
    return Promise.resolve(null);
  const path = type === "movie" ? "/movies/search/?title=" : "/tvshows/search/?title=";
  const url = SUBSL_API + path + encodeURIComponent(query) + "&genre=all&skip=0&limit=10";
  const started = Date.now();
  return requestJson(url, {}, HEADERS).then(function(data) {
    const latencyMs = Date.now() - started;
    const rows = data && Array.isArray(type === "movie" ? data.movies : data.tv_shows) ? type === "movie" ? data.movies : data.tv_shows : [];
    const pick = pickByTitle(rows, query, function(row) {
      return row ? String(row.title || "") : "";
    });
    if (!pick)
      return null;
    const id = String(pick.id || pick.imdb_code || pick.title || "");
    if (!id)
      return null;
    const imdb = String(pick.imdb_code || "");
    const media = {
      id,
      title: String(pick.title || query),
      year: yearOf(pick.year),
      overview: pick.description ? String(pick.description) : "",
      poster: pick.image_link ? String(pick.image_link) : "",
      backdrop: pick.backdrop_path ? String(pick.backdrop_path) : "",
      rating: pick.rating != null ? Number(pick.rating) : null,
      genres: Array.isArray(pick.genre) ? pick.genre : [],
      imdbId: type === "movie" && /^tt\d+$/.test(imdb) ? imdb : null,
      runtime: null,
      cast: [],
      mediaType: type,
      raw: pick,
      subtitleUrl: type === "movie" && pick.subtitles ? String(pick.subtitles) : "",
      latencyMs
    };
    return media;
  }).catch(function() {
    return null;
  });
}
function enrichMetadata(configArg, stream, source) {
  if (!source)
    return stream;
  const updated = Object.assign({}, stream);
  const label = source.server || source.fansub || source.provider;
  if (label)
    updated.server = String(label);
  const quality = source.quality;
  if (quality === "auto") {
    updated.quality = "auto";
    updated.title = String(updated.title || "").replace(/1080p/g, "Auto");
    updated.description = String(updated.description || "").replace(/1080p/g, "Auto");
  } else if (quality && /\d{3,4}/.test(String(quality))) {
    updated.quality = normalizeQuality(String(quality));
  }
  if (source.bitrate)
    updated.bitrate = String(source.bitrate);
  if (source.expiresIn)
    updated.expiresIn = String(source.expiresIn);
  if (source.codec)
    updated.codec = String(source.codec);
  if (source.size || source.filesize)
    updated.size = String(source.size || source.filesize);
  if (Number(source.latencyMs) > 0) {
    updated.latency = Math.round(Number(source.latencyMs)) + "ms";
  }
  if (source.audioLanguages && source.audioLanguages.length) {
    updated.audioLanguages = source.audioLanguages;
  }
  if (source.subtitleLanguages && source.subtitleLanguages.length) {
    updated.subtitleLanguages = source.subtitleLanguages;
  }
  const notes = [];
  if (source.imdbId)
    notes.push("IMDb: " + String(source.imdbId));
  if (source.subtitleUrl)
    notes.push("Subtitles: " + String(source.subtitleUrl));
  if (notes.length)
    updated.description = (updated.description || "") + " — " + notes.join(" • ");
  updated.name = formatName(configArg, updated);
  return updated;
}
function hostOf(url) {
  const match = /^https?:\/\/([^\/]+)/.exec(String(url));
  return match ? match[1] : config.name;
}
function bitrateOf(url) {
  const match = /[?&]bitrate=(\d+)/.exec(String(url));
  if (!match)
    return "";
  const bits = parseInt(match[1], 10);
  if (!bits)
    return "";
  return bits >= 1e6 ? (bits / 1e6).toFixed(1) + "Mbps" : Math.round(bits / 1000) + "kbps";
}
function expiresInOf(url) {
  const match = /[?&]oe=([0-9a-fA-F]+)/.exec(String(url));
  if (!match)
    return "";
  const seconds = parseInt(match[1], 16) - Math.floor(Date.now() / 1000);
  if (!seconds || seconds <= 0)
    return "";
  if (seconds >= 86400)
    return Math.round(seconds / 86400) + "d";
  if (seconds >= 3600)
    return Math.ceil(seconds / 3600) + "h";
  return Math.ceil(seconds / 60) + "min";
}
function addStream(url, quality, media, streams, latencyMs, episodeLabel) {
  for (let i = 0;i < streams.length; i++) {
    if (streams[i].url === url)
      return;
  }
  const host = hostOf(url);
  const subs = subtitleFiles(media.subtitleUrl);
  const stream = makeStream(config, url, quality, host, {
    "User-Agent": HEADERS["User-Agent"],
    Referer: config.base + "/"
  }, media, subs);
  stream.format = "mp4";
  stream.type = "mp4";
  if (episodeLabel) {
    stream.title += " • " + episodeLabel;
    stream.description += " • " + episodeLabel;
  }
  const source = {
    server: host,
    quality,
    bitrate: bitrateOf(url),
    expiresIn: expiresInOf(url),
    latencyMs,
    imdbId: media.imdbId || "",
    subtitleUrl: media.subtitleUrl || ""
  };
  streams.push(enrichMetadata(config, stream, source));
}
function getPlayableStreams(media, mediaType, season, episode) {
  const subsl = media;
  if (!subsl || !subsl.raw)
    return Promise.resolve([]);
  const raw = subsl.raw;
  const type = wantedType(String(subsl.mediaType || mediaType));
  const streams = [];
  const latencyMs = subsl.latencyMs || 0;
  if (type === "movie" && Array.isArray(raw.movie_links)) {
    for (let i = 0;i < raw.movie_links.length; i++) {
      const link = raw.movie_links[i] || {};
      const url = String(link.url || "");
      if (!/^https?:\/\//.test(url))
        continue;
      const quality = /\d{3,4}/.test(String(link.quality || "")) ? normalizeQuality(String(link.quality)) : "auto";
      addStream(url, quality, subsl, streams, latencyMs, "");
    }
  } else if (type === "tv" && Array.isArray(raw.seasons)) {
    for (let i = 0;i < raw.seasons.length; i++) {
      const sn = raw.seasons[i] || {};
      if (String(sn.season_number) !== String(season) || !Array.isArray(sn.episodes))
        continue;
      for (let j = 0;j < sn.episodes.length; j++) {
        const ep = sn.episodes[j] || {};
        if (String(ep.episode_number) !== String(episode))
          continue;
        const url = String(ep.video_link || "");
        if (!/^https?:\/\//.test(url))
          continue;
        const label = "S" + season + "E" + episode + (ep.title ? " " + String(ep.title) : "");
        addStream(url, "auto", subsl, streams, latencyMs, label);
      }
    }
  }
  return Promise.resolve(streams);
}
function getStreams(tmdbId, mediaType, season, episode, userConfig) {
  return resolveTitle(String(tmdbId || ""), mediaType, keys(userConfig), HEADERS).then(function(title) {
    if (!title)
      throw new Error("title unavailable");
    return findMedia(title, mediaType).then(function(media) {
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
      if (/\.srt(?:\?|$)/i.test(stream.url) || /\/embed\//i.test(stream.url))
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
if (typeof module_ds_subsl !== "undefined" && module_ds_subsl.exports)
  module_ds_subsl.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
