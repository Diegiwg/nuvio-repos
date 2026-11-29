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

// src/providers/bingr.ts
var exports_bingr = {};
__export(exports_bingr, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_bingr);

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

// src/providers/bingr.ts
var config = {
  id: "bingr",
  name: "BingR",
  base: "https://bingr.st",
  supportedTypes: ["movie", "tv"],
  contentLanguage: ["en"],
  formats: ["m3u8"],
  allow_pre_fetch: true,
  nameStyle: "rich",
  hasCustomEnricher: true
};
var API = "https://api.bingr.one/api";
var PLAYER = "https://vidly.pro";
var HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " + "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "application/json, text/html, */*",
  Referer: config.base + "/"
};
var PLAYER_HEADERS = {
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
  return TMDB_KEYS;
}
function toMedia(row, type) {
  if (!row || !row.id)
    return null;
  const media = {
    id: String(row.id),
    title: String(row.title || row.name || ""),
    year: parseInt(String(row.year || "").slice(0, 4), 10) || null,
    overview: row.overview ? String(row.overview) : "",
    poster: row.poster ? String(row.poster) : "",
    backdrop: row.backdrop ? String(row.backdrop) : "",
    rating: row.rating != null ? Number(row.rating) : null,
    genres: [],
    imdbId: row.imdb_id ? String(row.imdb_id) : null,
    runtime: row.runtime != null ? Number(row.runtime) : null,
    cast: [],
    type,
    certification: row.certification ? String(row.certification) : "",
    spokenLanguages: []
  };
  if (Array.isArray(row.genres)) {
    for (let i = 0;i < row.genres.length; i++) {
      const genre = row.genres[i];
      const name = typeof genre === "string" ? genre : genre && genre.name;
      if (name)
        media.genres.push(String(name));
    }
  }
  if (Array.isArray(row.spoken_languages)) {
    for (let j = 0;j < row.spoken_languages.length; j++) {
      const lang = row.spoken_languages[j];
      const name = typeof lang === "string" ? lang : lang && (lang.name || lang.english_name);
      if (name)
        media.spokenLanguages.push(String(name));
    }
  }
  if (Array.isArray(row.cast)) {
    for (let k = 0;k < row.cast.length && k < 6; k++) {
      const person = row.cast[k];
      const name = person && (person.name || person.character);
      if (name)
        media.cast.push(String(name));
    }
  }
  return media;
}
function detailsById(id, type) {
  if (!/^\d+$/.test(id))
    return Promise.resolve(null);
  return requestJson(API + "/details/" + type + "/" + id, {}, HEADERS).then(function(data) {
    return toMedia(data, type);
  }).catch(function() {
    return null;
  });
}
function findMedia(title, mediaType, userConfig) {
  const type = wantedType(mediaType);
  const query = String(title || "");
  const url = API + "/search?q=" + encodeURIComponent(query);
  return requestJson(url, {}, HEADERS).then(function(data) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const sameType = rows.filter(function(row) {
      return row && String(row.type || "") === type;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function(row) {
      return row ? String(row.title || row.name || "") : "";
    });
    if (!pick || !pick.id)
      return null;
    return requestJson(API + "/details/" + type + "/" + encodeURIComponent(String(pick.id)), {}, HEADERS).then(function(data) {
      return toMedia(data || pick, type);
    }).catch(function() {
      return toMedia(pick, type);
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
  let audio = [];
  if (Array.isArray(source.audioLanguages) && source.audioLanguages.length) {
    for (let i = 0;i < source.audioLanguages.length; i++) {
      const value = String(source.audioLanguages[i] || "");
      if (value && audio.indexOf(value) === -1)
        audio.push(value);
    }
  }
  if (!audio.length && (source.audio || source.language)) {
    const raw = source.audio || source.language;
    audio = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (audio.length)
    updated.audioLanguages = audio;
  let subtitles = [];
  if (Array.isArray(source.subtitleLanguages) && source.subtitleLanguages.length) {
    for (let j = 0;j < source.subtitleLanguages.length; j++) {
      const value = String(source.subtitleLanguages[j] || "");
      if (value && subtitles.indexOf(value) === -1)
        subtitles.push(value);
    }
  }
  if (!subtitles.length && source.captions) {
    const raw = source.captions;
    subtitles = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (subtitles.length)
    updated.subtitleLanguages = subtitles;
  if (source.size || source.filesize)
    updated.size = String(source.size || source.filesize);
  if (source.codec)
    updated.codec = String(source.codec);
  if (source.bitrate)
    updated.bitrate = String(source.bitrate);
  if (source.latencyMs)
    updated.latency = String(source.latencyMs) + "ms";
  if (source.expiresIn)
    updated.expiresIn = String(source.expiresIn);
  if (source.description) {
    updated.description = (updated.description || "") + " — " + String(source.description);
  }
  updated.name = formatName(config2, updated);
  return updated;
}
function normalizeUrl(value) {
  return String(value || "").replace(/\\\//g, "/").replace(/\\u002F/gi, "/").replace(/&amp;/g, "&").replace(/^\\+/, "");
}
function collectHls(html) {
  const text = typeof html === "string" ? html : "";
  const patterns = [
    /https?:\/\/[^"'<>\s\\]+\.m3u8[^"'<>\s\\]*/gi,
    /https?:\\\/\\\/[^"'<>\s]+\.m3u8[^"'<>\s]*/gi
  ];
  const out = [];
  for (let p = 0;p < patterns.length; p++) {
    const re = new RegExp(patterns[p].source, "gi");
    let match;
    while ((match = re.exec(text)) !== null) {
      const url = normalizeUrl(match[0]).split("\\")[0];
      if (!/^https?:\/\//.test(url) || out.indexOf(url) !== -1)
        continue;
      out.push(url);
    }
  }
  return out;
}
function serverFromUrl(url) {
  const match = /^https?:\/\/([^\/]+)/.exec(String(url));
  return match ? match[1] : PLAYER.replace(/^https?:\/\//, "");
}
function sourceDescription(media, isMovie) {
  const parts = [];
  if (media.spokenLanguages && media.spokenLanguages.length) {
    parts.push("Spoken: " + media.spokenLanguages.slice(0, 4).join(", "));
  }
  if (media.certification)
    parts.push("Rated " + media.certification);
  if (!isMovie && media.episodeTitle) {
    parts.push("Episode: " + media.episodeTitle + (media.episodeAirDate ? " (" + media.episodeAirDate.slice(0, 10) + ")" : ""));
  }
  return parts.join(" • ");
}
function withEpisode(media, season, episode) {
  return requestJson(API + "/episodes/" + encodeURIComponent(String(media.id)) + "/" + season, {}, HEADERS).then(function(data) {
    const rows = data && Array.isArray(data.episodes) ? data.episodes : [];
    let found = null;
    for (let i = 0;i < rows.length; i++) {
      if (Number(rows[i] && rows[i].episode) === episode) {
        found = rows[i];
        break;
      }
    }
    if (!found)
      return null;
    media.episodeTitle = found.title ? String(found.title) : "";
    media.episodeAirDate = found.air_date ? String(found.air_date) : "";
    if (found.title)
      media.title = media.title + " • S" + season + "E" + episode + " • " + found.title;
    if (found.rating != null)
      media.rating = Number(found.rating);
    return media;
  }).catch(function() {
    return media;
  });
}
function playerUrl(media, isMovie, season, episode) {
  if (isMovie)
    return PLAYER + "/movie/" + encodeURIComponent(String(media.id));
  return PLAYER + "/tv/" + encodeURIComponent(String(media.id)) + "/" + season + "/" + episode;
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.id)
    return Promise.resolve([]);
  const item = media;
  const isMovie = wantedType(String(item.type || mediaType)) === "movie";
  const s = parseInt(String(season), 10) || 1;
  const e = parseInt(String(episode), 10) || 1;
  const ready = isMovie ? Promise.resolve(item) : withEpisode(item, s, e);
  return ready.then(function(confirmed) {
    if (!confirmed)
      return [];
    const start = Date.now();
    return request(playerUrl(confirmed, isMovie, s, e), {}, PLAYER_HEADERS).then(function(html) {
      const urls = collectHls(typeof html === "string" ? html : "");
      const streams = [];
      const latency = Date.now() - start;
      const description = sourceDescription(confirmed, isMovie);
      for (let i = 0;i < urls.length; i++) {
        const url = urls[i];
        if (!/^https?:\/\//.test(url))
          continue;
        const server = serverFromUrl(url);
        const source = {
          url,
          server,
          latencyMs: latency,
          description
        };
        const stream = makeStream(config, url, "auto", server, { "User-Agent": PLAYER_HEADERS["User-Agent"], Referer: PLAYER + "/" }, confirmed);
        stream.quality = "auto";
        stream.name = formatName(config, stream);
        streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
      }
      return streams;
    }).catch(function() {
      return [];
    });
  });
}
function getStreams(tmdbId, mediaType, season, episode, userConfig) {
  const type = wantedType(mediaType);
  return detailsById(String(tmdbId || ""), type).then(function(media) {
    if (media)
      return getPlayableStreams(media, mediaType, season, episode);
    return resolveTitle(String(tmdbId || ""), mediaType, keys(userConfig), HEADERS).then(function(title) {
      if (!title)
        throw new Error("title unavailable");
      return findMedia(title, mediaType, userConfig).then(function(found) {
        if (!found)
          throw new Error("media not found: " + title);
        return getPlayableStreams(found, mediaType, season, episode);
      });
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
if (typeof module_bingr !== "undefined" && module_bingr.exports)
  module_bingr.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
