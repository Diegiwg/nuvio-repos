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

// src/providers/tonitrus.ts
var exports_tonitrus = {};
__export(exports_tonitrus, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_tonitrus);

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

// src/providers/tonitrus.ts
var config = {
  id: "tonitrus",
  name: "Tonitrus",
  base: "https://tonitrus.online",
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
function findMedia(title, mediaType, userConfig) {
  const type = wantedType(mediaType);
  const query = String(title || "");
  const path = type === "movie" ? "movies" : "tv";
  const url = config.base + "/api/" + path + "?q=" + encodeURIComponent(query) + "&page=1&limit=5";
  return requestJson(url, {}, HEADERS).then(function(data) {
    const rows = type === "movie" ? data && data.movies || [] : data && data.shows || [];
    const pick = pickByTitle(rows, query, function(row) {
      return row ? String(row.title || row.name || "") : "";
    });
    if (!pick || !pick.id)
      return null;
    const tmdbId = pick.tmdbId != null ? String(pick.tmdbId) : "";
    const year = parseInt(String(pick.releaseYear || "").slice(0, 4), 10);
    const runtime = parseInt(String(pick.durationSeconds || 0), 10);
    const basic = {
      id: String(pick.id),
      title: String(pick.title || pick.name || query),
      year: isNaN(year) ? null : year,
      overview: String(pick.description || ""),
      poster: String(pick.thumbnailUrl || ""),
      backdropUrl: String(pick.backdropUrl || ""),
      rating: pick.rating != null ? Number(pick.rating) : null,
      genres: pick.genre ? [String(pick.genre)] : [],
      runtime: runtime > 0 ? Math.round(runtime / 60) : null,
      cast: [],
      imdbId: null,
      mediaType: type,
      tmdbId
    };
    if (!tmdbId || !/^\d+$/.test(tmdbId))
      return basic;
    return details(tmdbId, type, userConfig).then(function(info) {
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
      if (info.rating)
        basic.rating = info.rating;
      if (info.runtime)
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
  const server = source.serverLabel || source.server || source.provider;
  if (server)
    updated.server = String(server);
  let audio = [];
  if (Array.isArray(source.audioLanguages) && source.audioLanguages.length) {
    audio = source.audioLanguages;
  } else if (source.language || source.audio) {
    audio = [String(source.language || source.audio)];
  }
  if (audio.length) {
    const clean = [];
    for (let i = 0;i < audio.length; i++) {
      const value = String(audio[i] || "").trim();
      if (value && clean.indexOf(value) === -1)
        clean.push(value);
    }
    if (clean.length) {
      updated.audioLanguages = clean;
      updated.audio = clean[0];
    }
  }
  if (Array.isArray(source.subtitleLanguages) && source.subtitleLanguages.length) {
    updated.subtitleLanguages = source.subtitleLanguages;
  }
  const quality = String(source.quality || source.resolution || "");
  if (/\d{3,4}/.test(quality))
    updated.quality = normalizeQuality(quality);
  if (source.size || source.filesize)
    updated.size = String(source.size || source.filesize);
  if (source.codec)
    updated.codec = String(source.codec);
  if (source.bitrate)
    updated.bitrate = String(source.bitrate);
  if (source.hdr)
    updated.hdr = String(source.hdr);
  if (source.expiresIn)
    updated.expiresIn = String(source.expiresIn);
  updated.name = formatName(config2, updated);
  return updated;
}
function decoded(value) {
  try {
    return decodeURIComponent(String(value || ""));
  } catch (err) {
    return String(value || "");
  }
}
function absoluteUrl(value) {
  const url = String(value || "");
  if (/^https?:\/\//i.test(url))
    return url;
  if (url.charAt(0) === "/")
    return config.base + url;
  return "";
}
function ttlFromUrl(url) {
  const signed = /[?&]e=(\d{10})(?:[&#]|$)/.exec(decoded(url));
  if (!signed)
    return "";
  const left = parseInt(signed[1], 10) - Math.floor(Date.now() / 1000);
  if (!isFinite(left) || left <= 0)
    return "";
  if (left < 3600)
    return Math.ceil(left / 60) + "m";
  return Math.ceil(left / 3600) + "h";
}
function kindOf(source, url) {
  const type = String(source && source.type || "").toLowerCase();
  if (type === "embed" || type === "iframe")
    return type;
  if (type === "hls" || /hls-proxy|\.m3u8/i.test(decoded(url)))
    return "hls";
  if (/\.mp4(?:[?#]|$)/i.test(decoded(url)))
    return "direct";
  return type || "hls";
}
function qualityOf(source) {
  const raw = String(source && (source.quality || source.resolution || source.height) || "");
  if (/\d{3,4}/.test(raw))
    return normalizeQuality(raw);
  const label = String(source && (source.label || source.server || "") || "");
  const match = /\b(2160p|1080p|720p|480p|360p|4k)\b/i.exec(label);
  return match ? normalizeQuality(match[1]) : "";
}
function serverOf(source, provider) {
  const labels = source && source.providerLabels ? source.providerLabels : {};
  const key = provider || String(source && (source.provider || "") || "");
  const human = labels[key];
  const name = String(human || source && source.serverLabel || source && source.label || key || config.name);
  const kind = kindOf(source, String(source && source.url || ""));
  const suffix = kind === "hls" || kind === "direct" ? " (" + kind + ")" : "";
  return name + suffix;
}
function subtitleInfo(rows) {
  const files = [];
  const languages = [];
  if (!Array.isArray(rows))
    return { files, languages };
  for (let i = 0;i < rows.length; i++) {
    const row = rows[i] || {};
    const language = String(row.language || row.lang || "");
    const label = String(row.label || language || "Subtitle");
    const file = absoluteUrl(String(row.url || row.file || row.src || ""));
    if (file)
      files.push({ file, label, kind: "captions" });
    if (language && languages.indexOf(language) === -1)
      languages.push(language);
  }
  return { files, languages };
}
function sourceInfo(source, url, provider, subs) {
  return {
    url,
    provider: provider || String(source && source.provider || "") || config.name,
    serverLabel: serverOf(source, provider),
    language: String(source && (source.language || source.lang) || ""),
    audioLanguages: source && source.audioLanguages || [],
    quality: qualityOf(source),
    resolution: String(source && source.resolution || ""),
    subtitleLanguages: subs,
    size: String(source && (source.size || source.filesize) || ""),
    codec: String(source && source.codec || ""),
    bitrate: String(source && source.bitrate || ""),
    expiresIn: ttlFromUrl(url)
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
function pushStream(source, media, streams, subs, provider) {
  const url = absoluteUrl(String(source && source.url || ""));
  if (!/^https?:\/\//.test(url))
    return;
  const kind = kindOf(source, url);
  if (kind === "embed" || kind === "iframe")
    return;
  if (/primesrc|vidrock|\/embed(?:\/|\?)/i.test(url))
    return;
  for (let i = 0;i < streams.length; i++) {
    if (streams[i].url === url)
      return;
  }
  const info = sourceInfo(source, url, provider, subs.languages);
  const quality = qualityOf(source);
  const headers = {
    "User-Agent": HEADERS["User-Agent"],
    Referer: config.base + "/"
  };
  const stream = makeStream(config, url, quality || "auto", info.serverLabel, headers, media, subs.files);
  if (!quality) {
    stream.quality = "auto";
  }
  const asM3u8 = kind === "hls" || /hls-proxy|\.m3u8/i.test(decoded(url));
  if (asM3u8) {
    stream.format = "m3u8";
    stream.type = "m3u8";
  } else if (/\.mp4(?:[?#]|$)/i.test(decoded(url))) {
    stream.format = "mp4";
    stream.type = "mp4";
  }
  relabel(stream, media, info.serverLabel, quality || "auto");
  streams.push(enrichMetadata(config, applySourceInfo(config, stream, info), info));
}
function collectSources(sources, media, streams, subs, index) {
  if (!Array.isArray(sources) || index >= sources.length)
    return Promise.resolve(streams);
  const source = sources[index] || {};
  const url = absoluteUrl(String(source.url || ""));
  const type = String(source.type || "").toLowerCase();
  if (type === "embed" || type === "iframe" || !url) {
    return collectSources(sources, media, streams, subs, index + 1);
  }
  if (type === "direct" && /\/direct(?:[?#]|$)/.test(url)) {
    return requestJson(url, {}, HEADERS).then(function(detail) {
      const nested = String(detail && detail.url || "");
      const nestedUrl = absoluteUrl(nested);
      if (nestedUrl) {
        pushStream({
          url: nestedUrl,
          type: String(detail && detail.type || "hls"),
          label: source.label,
          providers: source.providers,
          providerLabels: source.providerLabels
        }, media, streams, subs, String(detail && detail.provider || ""));
      }
      return collectSources(sources, media, streams, subs, index + 1);
    }).catch(function() {
      return collectSources(sources, media, streams, subs, index + 1);
    });
  }
  pushStream(source, media, streams, subs, "");
  return collectSources(sources, media, streams, subs, index + 1);
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.id)
    return Promise.resolve([]);
  const streams = [];
  if (wantedType(mediaType) === "movie") {
    const url = config.base + "/api/movies/" + encodeURIComponent(String(media.id)) + "/playback";
    return requestJson(url, {}, HEADERS).then(function(data) {
      return collectSources(data && data.sources || [], media, streams, { files: [], languages: [] }, 0);
    }).catch(function() {
      return streams;
    });
  }
  const s = parseInt(String(season), 10) || 1;
  const e = parseInt(String(episode), 10) || 1;
  const listUrl = config.base + "/api/tv/" + encodeURIComponent(String(media.id)) + "/seasons/" + s + "/episodes";
  return requestJson(listUrl, {}, HEADERS).then(function(data) {
    const episodes = data && data.season && data.season.episodes || [];
    let found = null;
    for (let i = 0;i < episodes.length; i++) {
      if (parseInt(String(episodes[i] && episodes[i].episodeNumber), 10) === e) {
        found = episodes[i];
        break;
      }
    }
    if (!found || !found.id)
      return streams;
    const epMedia = Object.assign({}, media, {
      title: String(media.title || "") + " • S" + s + "E" + e + (found.title ? " • " + String(found.title) : "")
    });
    const detailUrl = config.base + "/api/tv/episodes/" + encodeURIComponent(String(found.id));
    return requestJson(detailUrl, {}, HEADERS).then(function(detail) {
      const episodeData = detail && detail.episode || {};
      const subs = subtitleInfo(episodeData.subtitles);
      return collectSources(episodeData.mirrors || [], epMedia, streams, subs, 0);
    }).catch(function() {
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
if (typeof module_tonitrus !== "undefined" && module_tonitrus.exports)
  module_tonitrus.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
