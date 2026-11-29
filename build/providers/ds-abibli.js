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

// src/providers/ds-abibli.ts
var exports_ds_abibli = {};
__export(exports_ds_abibli, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_ds_abibli);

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

// src/providers/ds-abibli.ts
var config = {
  id: "ds-abibli",
  name: "Abibli",
  base: "https://abibli.com",
  supportedTypes: ["movie", "tv"],
  contentLanguage: ["en"],
  formats: ["m3u8"],
  allow_pre_fetch: false,
  nameStyle: "rich",
  hasCustomEnricher: true
};
var AUTH_BASE = "https://s5v.lazyrocket.space";
var PLAYER_ORIGIN = "https://rov.funnyotter.xyz";
var HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " + "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "application/json, text/html, */*",
  Referer: config.base + "/"
};
var SEARCH_HEADERS = {
  "User-Agent": HEADERS["User-Agent"],
  Accept: "application/json, text/plain, */*",
  Referer: config.base + "/",
  "X-Requested-With": "XMLHttpRequest"
};
var PLAYER_HEADERS = {
  "User-Agent": HEADERS["User-Agent"],
  Accept: "application/json, text/plain, */*",
  Origin: PLAYER_ORIGIN,
  Referer: PLAYER_ORIGIN + "/"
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
function decodePage(value) {
  return String(value || "").replace(/\\u([0-9a-fA-F]{4})/g, function(_match, hex) {
    return String.fromCharCode(parseInt(hex, 16));
  }).replace(/\\+\//g, "/").replace(/\\+"/g, '"').replace(/\\+'/g, "'").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}
function clean(value) {
  return decodePage(value).replace(/\\+/g, "").trim();
}
function stringField(text, name) {
  const re = new RegExp('"' + name + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"');
  const match = re.exec(String(text || ""));
  return match && match[1] ? clean(match[1]) : "";
}
function numberField(text, name) {
  const re = new RegExp('"' + name + '"\\s*:\\s*(\\d+)');
  const match = re.exec(String(text || ""));
  return match && match[1] ? parseInt(match[1], 10) : 0;
}
function playerEntries(html) {
  const text = String(html || "");
  const marker = "streamPlayer.play(";
  const out = [];
  let from = 0;
  while (from < text.length) {
    const start = text.indexOf(marker, from);
    if (start < 0)
      break;
    const next = text.indexOf(marker, start + marker.length);
    const end = next < 0 ? text.length : next;
    const slice = decodePage(text.slice(start, end));
    const urlMatch = /streamPlayer\.play\(\s*'([^']+)'/.exec(slice);
    const idMatch = urlMatch && /#([A-Za-z0-9]{6})/.exec(urlMatch[1]);
    if (urlMatch && idMatch) {
      const year = numberField(slice, "year");
      out.push({
        url: clean(urlMatch[1]),
        videoId: idMatch[1],
        type: stringField(slice, "type"),
        siteId: String(numberField(slice, "id") || numberField(slice, "seriesId") || ""),
        title: stringField(slice, "title"),
        subtitle: stringField(slice, "subtitle"),
        year: year ? String(year) : "",
        season: numberField(slice, "seasonNumber"),
        episode: numberField(slice, "episodeNumber")
      });
    }
    from = end;
  }
  return out;
}
function pickPlayer(entries, type, season, episode) {
  if (!entries.length)
    return null;
  if (type === "tv") {
    for (let i = 0;i < entries.length; i++) {
      if (entries[i].type === "episode" && season && episode && entries[i].season === season && entries[i].episode === episode)
        return entries[i];
    }
    for (let i = 0;i < entries.length; i++) {
      if (entries[i].type === "episode")
        return entries[i];
    }
  } else {
    for (let i = 0;i < entries.length; i++) {
      if (entries[i].type === "movie")
        return entries[i];
    }
  }
  return entries[0];
}
function pageUrl(value) {
  const id = String(value || "");
  if (/^https?:\/\//.test(id) && id.indexOf(config.base) === 0)
    return id;
  if (/^https?:\/\//.test(id))
    return "";
  return config.base + (id.charAt(0) === "/" ? "" : "/") + id;
}
function attr2(line, key) {
  const quoted = new RegExp(key + '="([^"]*)"').exec(line);
  if (quoted && quoted[1])
    return quoted[1];
  const plain = new RegExp(key + "=([^,\\s]+)").exec(line);
  return plain && plain[1] ? plain[1] : "";
}
function parsePlaylist(body, playlistUrl) {
  const text = String(body || "");
  const audio = [];
  const subtitles = [];
  const mediaRe = /#EXT-X-MEDIA:([^\r\n]+)/g;
  let match;
  while ((match = mediaRe.exec(text)) !== null) {
    const line = match[1];
    const type = attr2(line, "TYPE");
    const name = attr2(line, "NAME") || attr2(line, "LANGUAGE");
    if (!name)
      continue;
    if (type === "AUDIO" && audio.indexOf(name) === -1)
      audio.push(name);
    if (type === "SUBTITLES" && subtitles.indexOf(name) === -1)
      subtitles.push(name);
  }
  let bestHeight = 0;
  let bandwidth = 0;
  let codec = "";
  let variant = "";
  const streamRe = /#EXT-X-STREAM-INF:([^\r\n]+)\r?\n([^\r\n#]+)/g;
  while ((match = streamRe.exec(text)) !== null) {
    const line = match[1];
    const resolution = /(\d+)x(\d+)/.exec(attr2(line, "RESOLUTION"));
    const height = resolution ? parseInt(resolution[2], 10) : 0;
    const currentBandwidth = parseInt(attr2(line, "BANDWIDTH") || "0", 10);
    if (height > bestHeight || height === bestHeight && currentBandwidth > bandwidth) {
      bestHeight = height;
      bandwidth = currentBandwidth;
      codec = attr2(line, "CODECS");
      variant = clean(match[2]);
    }
  }
  const queryIndex = playlistUrl.indexOf("?");
  const query = queryIndex >= 0 ? playlistUrl.slice(queryIndex + 1) : "";
  const lastSlash = playlistUrl.lastIndexOf("/", queryIndex >= 0 ? queryIndex : playlistUrl.length);
  const dir = playlistUrl.slice(0, lastSlash + 1);
  const variants = [];
  if (variant) {
    let resolved = /^https?:\/\//.test(variant) ? variant : dir + variant;
    if (query && resolved.indexOf("?") === -1)
      resolved += "?" + query;
    variants.push(resolved);
  }
  return {
    quality: bestHeight ? normalizeQuality(String(bestHeight)) : "",
    codec: codec ? codec.split(",")[0] : "",
    bitrate: bandwidth > 0 ? (bandwidth / 1e6).toFixed(1) + "Mbps" : "",
    audio,
    subtitles,
    encrypted: /#EXT-X-KEY:METHOD=AES-128/.test(text),
    variants
  };
}
function expiresIn(exp) {
  const seconds = Number(exp || 0) - Math.floor(Date.now() / 1000);
  if (!seconds || seconds <= 0)
    return "";
  return "~" + Math.max(1, Math.round(seconds / 60)) + "min";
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
    updated.audioLanguages = source.audioLanguages;
    updated.audio = source.audioLanguages[0];
  }
  if (source.subtitleLanguages && source.subtitleLanguages.length) {
    updated.subtitleLanguages = source.subtitleLanguages;
  }
  if (source.bitrate)
    updated.bitrate = String(source.bitrate);
  if (source.codec)
    updated.codec = String(source.codec);
  if (source.expiresIn)
    updated.expiresIn = String(source.expiresIn);
  if (source.latency)
    updated.latency = String(source.latency);
  if (source.encrypted)
    updated.encrypted = true;
  if (source.description) {
    updated.description = (updated.description || "") + " — " + String(source.description);
  }
  updated.format = "m3u8";
  updated.type = "m3u8";
  updated.name = formatName(config2, updated);
  return updated;
}
function buildSource(entry, auth, info, media) {
  const labels = [];
  if (entry.siteId)
    labels.push("Abibli id " + entry.siteId);
  if (entry.type)
    labels.push(entry.type);
  if (entry.subtitle)
    labels.push(entry.subtitle);
  return {
    server: "S5V",
    quality: info.quality,
    audioLanguages: info.audio,
    subtitleLanguages: info.subtitles,
    bitrate: info.bitrate,
    codec: info.codec,
    encrypted: info.encrypted,
    expiresIn: expiresIn(auth && auth.exp),
    description: labels.length ? labels.join(" • ") : ""
  };
}
function addStream(streams, url, info, source, media, headers) {
  if (!url || !/^https?:\/\//.test(url))
    return;
  for (let i = 0;i < streams.length; i++) {
    if (streams[i].url === url)
      return;
  }
  const stream = makeStream(config, url, info.quality, String(source.server || "S5V"), headers, media);
  stream.format = "m3u8";
  stream.type = "m3u8";
  streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
}
function findMedia(title, mediaType, userConfig) {
  const type = wantedType(mediaType);
  const query = String(title || "");
  const url = config.base + "/search/suggest?q=" + encodeURIComponent(query.trim());
  return requestJson(url, {}, SEARCH_HEADERS).then(function(data) {
    const rows = data && Array.isArray(data.items) ? data.items : [];
    const fragment = type === "movie" ? "/movie/" : "/series/";
    const sameType = rows.filter(function(row) {
      return row && row.href && String(row.href).indexOf(fragment) !== -1;
    });
    const pick = pickByTitle(sameType.length ? sameType : rows, query, function(row) {
      return row ? String(row.title || "") : "";
    });
    if (!pick || !pick.href)
      return null;
    const year = String(pick.subtitle || "").slice(0, 4);
    const basic = {
      id: String(pick.href),
      title: String(pick.title || query),
      year: /^\d{4}$/.test(year) ? year : null,
      overview: "",
      poster: pick.poster ? String(pick.poster) : "",
      backdrop: "",
      rating: null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      kind: type,
      siteId: ""
    };
    return details(String(pick.id || ""), type, userConfig).then(function(info) {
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
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.id)
    return Promise.resolve([]);
  const target = pageUrl(String(media.id));
  if (!target)
    return Promise.resolve([]);
  const type = wantedType(mediaType);
  return request(target, {}, HEADERS).then(function(html) {
    const entries = playerEntries(typeof html === "string" ? html : "");
    const entry = pickPlayer(entries, type, parseInt(String(season), 10) || 0, parseInt(String(episode), 10) || 0);
    if (!entry || !entry.videoId)
      return [];
    if (entry.title && !media.title)
      media.title = entry.title;
    if (entry.year && !media.year)
      media.year = entry.year;
    if (media && typeof media.siteId === "undefined") {
      media.siteId = entry.siteId;
    }
    const client = "abibli" + String(Date.now()) + String(Math.floor(Math.random() * 1e6));
    const authHeaders = {};
    const names = Object.keys(PLAYER_HEADERS);
    for (let i = 0;i < names.length; i++)
      authHeaders[names[i]] = PLAYER_HEADERS[names[i]];
    authHeaders["X-S5V-Client"] = client;
    authHeaders["Content-Type"] = "application/json";
    return requestJson(AUTH_BASE + "/mQ7x2P", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ video: entry.videoId, client })
    }, {}).then(function(auth) {
      if (!auth || !auth.playlist)
        return [];
      const playlistUrl = /^https?:\/\//.test(String(auth.playlist)) ? String(auth.playlist) : AUTH_BASE + String(auth.playlist);
      const streamHeaders = {
        "User-Agent": HEADERS["User-Agent"],
        Origin: PLAYER_ORIGIN,
        Referer: PLAYER_ORIGIN + "/",
        "X-S5V-Client": client
      };
      return request(playlistUrl, { headers: streamHeaders }, {}).then(function(body) {
        const info = parsePlaylist(typeof body === "string" ? body : "", playlistUrl);
        if (!info.quality)
          return [];
        const source = buildSource(entry, auth, info, media);
        const streams = [];
        addStream(streams, playlistUrl, info, source, media, streamHeaders);
        for (let i = 0;i < info.variants.length; i++) {
          addStream(streams, info.variants[i], info, source, media, streamHeaders);
        }
        return streams;
      }).catch(function() {
        return [];
      });
    }).catch(function() {
      return [];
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
if (typeof module_ds_abibli !== "undefined" && module_ds_abibli.exports)
  module_ds_abibli.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
