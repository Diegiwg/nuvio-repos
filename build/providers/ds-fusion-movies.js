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

// src/providers/ds-fusion-movies.ts
var exports_ds_fusion_movies = {};
__export(exports_ds_fusion_movies, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_ds_fusion_movies);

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
function searchMulti(query, apiKey, baseHeaders) {
  const url = TMDB + "/search/multi?query=" + encodeURIComponent(String(query || "")) + "&api_key=" + apiKey + "&language=en-US";
  return requestJson(url, {}, baseHeaders).then(function(data) {
    return data && data.results || [];
  });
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

// src/providers/ds-fusion-movies.ts
var config = {
  id: "ds-fusion-movies",
  name: "Fusion Movies",
  base: "https://www4.fusionmovies.to",
  supportedTypes: ["movie", "tv"],
  contentLanguage: ["en"],
  formats: ["mp4"],
  allow_pre_fetch: false,
  nameStyle: "rich",
  hasCustomEnricher: true
};
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " + "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
var HEADERS = {
  "User-Agent": USER_AGENT,
  Accept: "application/json, text/html, */*",
  Referer: config.base + "/"
};
var SOURCE_HEADERS = {
  "User-Agent": USER_AGENT,
  Accept: "application/json, text/plain, */*",
  "X-Requested-With": "XMLHttpRequest",
  Referer: config.base + "/"
};
var STREAM_HEADERS = {
  "User-Agent": USER_AGENT,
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
function decodeEntities(value) {
  let text = String(value || "");
  text = text.replace(/&#(\d+);/g, function(all, code) {
    return String.fromCharCode(parseInt(code, 10));
  });
  const named = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " "
  };
  return text.replace(/&(amp|lt|gt|quot|apos|nbsp);/gi, function(all, key) {
    return named[key.toLowerCase()] || all;
  });
}
function tag(html, property) {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']` + escaped + `["'][^>]+content=["']([^"']+)`, "i");
  const match = re.exec(String(html || ""));
  return match ? decodeEntities(match[1]) : "";
}
function tmdbMeta(title, type, userConfig) {
  const list = keys(userConfig);
  let index = 0;
  function next() {
    if (index >= list.length)
      return Promise.resolve(null);
    return searchMulti(title, list[index++], HEADERS).then(function(rows) {
      const pick = pickByTitle(rows || [], title, function(row) {
        return row ? String(row.title || row.name || "") : "";
      });
      if (!pick)
        return next();
      const date = String(pick.release_date || pick.first_air_date || "");
      return {
        id: String(pick.id),
        title: String(pick.title || pick.name || title),
        year: date.slice(0, 4),
        overview: pick.overview ? String(pick.overview) : "",
        poster: pick.poster_path ? "https://image.tmdb.org/t/p/w500" + pick.poster_path : "",
        rating: pick.vote_average != null ? Number(pick.vote_average) : null,
        genres: [],
        cast: [],
        runtime: null
      };
    }).catch(function() {
      return next();
    });
  }
  return next();
}
function showSlug(slug) {
  return String(slug || "").replace(/-season-\d+.*$/i, "");
}
function collectRows(html, type) {
  const text = String(html || "");
  const pattern = type === "movie" ? /href="(\/film\/([^/"?]+)\/([A-Za-z0-9]+))"/g : /href="(\/tv-series\/([^/"?]+)\/([A-Za-z0-9]+))"/g;
  const out = [];
  let match;
  while ((match = pattern.exec(text)) !== null) {
    let exists = false;
    for (let i = 0;i < out.length; i++) {
      if (out[i].path === match[1]) {
        exists = true;
        break;
      }
    }
    if (exists)
      continue;
    const seasonMatch = /-season-(\d+)/i.exec(match[2]);
    out.push({
      season: seasonMatch ? parseInt(seasonMatch[1], 10) : 1,
      path: match[1],
      id: match[3],
      slug: match[2]
    });
  }
  return out;
}
function findMedia(title, mediaType, userConfig) {
  const type = wantedType(mediaType);
  const query = String(title || "");
  const wanted = normalizeTitle(query).replace(/ season \d+.*$/, "");
  const url = config.base + "/get_search/" + encodeURIComponent(query.trim());
  return request(url, {}, HEADERS).then(function(html) {
    const rows = collectRows(typeof html === "string" ? html : "", type);
    if (!rows.length)
      return null;
    const picked = pickByTitle(rows, wanted, function(row) {
      return row.slug.replace(/-/g, " ");
    });
    const row = picked || rows[0];
    const show = normalizeTitle(showSlug(row.slug).replace(/-/g, " "));
    const ownRows = rows.filter(function(entry) {
      return normalizeTitle(showSlug(entry.slug).replace(/-/g, " ")) === show;
    });
    const detailUrl = config.base + row.path;
    return request(detailUrl, {}, HEADERS).then(function(detail) {
      const page = typeof detail === "string" ? detail : "";
      const media = {
        id: row.id,
        title: query,
        year: "",
        overview: "",
        poster: tag(page, "og:image"),
        rating: null,
        genres: [],
        cast: [],
        runtime: null,
        sitePath: row.path,
        slug: row.slug,
        kind: type,
        seasons: type === "tv" ? ownRows : []
      };
      return tmdbMeta(query, type, userConfig).then(function(info) {
        if (!info)
          return media;
        if (info.title)
          media.title = info.title;
        if (info.year)
          media.year = info.year;
        if (info.overview)
          media.overview = info.overview;
        if (info.poster)
          media.poster = info.poster;
        if (info.rating)
          media.rating = info.rating;
        if (info.genres && info.genres.length)
          media.genres = info.genres;
        if (info.cast && info.cast.length)
          media.cast = info.cast;
        return media;
      });
    }).catch(function() {
      const fallback = {
        id: row.id,
        title: query,
        sitePath: row.path,
        slug: row.slug,
        kind: type,
        seasons: type === "tv" ? ownRows : []
      };
      return fallback;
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
  if (source.size)
    updated.size = String(source.size);
  if (source.expiresIn)
    updated.expiresIn = String(source.expiresIn);
  if (Array.isArray(source.audio) && source.audio.length)
    updated.audioLanguages = source.audio;
  if (Array.isArray(source.subtitles) && source.subtitles.length)
    updated.subtitleLanguages = source.subtitles;
  updated.name = formatName(config2, updated);
  return updated;
}
function humanSize(value) {
  const bytes = parseInt(String(value || ""), 10);
  if (!bytes || bytes <= 0)
    return "";
  if (bytes >= 1e9)
    return (bytes / 1e9).toFixed(2) + "GB";
  if (bytes >= 1e6)
    return (bytes / 1e6).toFixed(0) + "MB";
  return bytes + "B";
}
function tokenTtl(url) {
  const match = /[?&]token=([^&]+)/.exec(String(url || ""));
  if (!match || !match[1])
    return "";
  const expiryMatch = /exp=(\d+)/.exec(match[1]);
  if (!expiryMatch)
    return "";
  const seconds = parseInt(expiryMatch[1], 10) - Math.floor(Date.now() / 1000);
  if (seconds <= 0)
    return "";
  return seconds + "s";
}
function serverLabels(html) {
  const labels = {};
  const re = /<li[^>]*data-value="(server_\d+)"[^>]*>[\s\S]{0,200}?<span>([^<]+)<\/span>/gi;
  let match;
  while ((match = re.exec(String(html || ""))) !== null) {
    labels[match[1]] = decodeEntities(match[2]).trim();
  }
  return labels;
}
function serverKeys(labels) {
  const keys = ["server_1"];
  const names = Object.keys(labels || {});
  for (let i = 0;i < names.length; i++) {
    if (keys.indexOf(names[i]) === -1 && keys.length < 3)
      keys.push(names[i]);
  }
  return keys;
}
function collectSources(watchPath, labels, media) {
  const streams = [];
  const keys = serverKeys(labels);
  function step(index) {
    if (index >= keys.length)
      return Promise.resolve(streams);
    const key = keys[index];
    const watchUrl = config.base + watchPath;
    const headers = {};
    const names = Object.keys(SOURCE_HEADERS);
    for (let i = 0;i < names.length; i++)
      headers[names[i]] = SOURCE_HEADERS[names[i]];
    headers["Referer"] = watchUrl;
    return requestJson(watchUrl + "?server=" + key, { headers }, HEADERS).then(function(data) {
      if (data && Array.isArray(data)) {
        for (let i = 0;i < data.length; i++) {
          const row = data[i] || {};
          const url = String(row.src || row.file || "");
          if (!/^https?:\/\//i.test(url))
            continue;
          const source = {
            url,
            server: labels[key] || key,
            quality: row.label || row.quality || row.type || "",
            size: humanSize(row.size),
            expiresIn: tokenTtl(url)
          };
          const stream = makeStream(config, url, String(source.quality), String(source.server), STREAM_HEADERS, media);
          streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
        }
      }
      return step(index + 1);
    }).catch(function() {
      return step(index + 1);
    });
  }
  return step(0);
}
function episodeLinks(html, wantedEpisode) {
  const re = /<a\s+data-ep-id="([^"]+)"\s+href="([^"]+-watch\.html)"[\s\S]{0,500}?<\/a>/gi;
  const episodes = [];
  let match;
  while ((match = re.exec(String(html || ""))) !== null) {
    const numberMatch = /Episode\s+0*(\d+)/i.exec(match[0]);
    episodes.push({
      id: match[1],
      path: match[2],
      number: numberMatch ? parseInt(numberMatch[1], 10) : episodes.length + 1
    });
  }
  for (let i = 0;i < episodes.length; i++) {
    if (episodes[i].number === wantedEpisode)
      return [episodes[i]];
  }
  return episodes.length ? [episodes[0]] : [];
}
function playablePath(media, season, episode) {
  if (media.kind === "movie") {
    return Promise.resolve("/film/" + media.slug + "/" + media.id + "-watch.html");
  }
  const seasons = media.seasons || [];
  let chosen = null;
  for (let i = 0;i < seasons.length; i++) {
    if (seasons[i].season === parseInt(String(season), 10)) {
      chosen = seasons[i];
      break;
    }
  }
  if (!chosen)
    chosen = seasons.length ? seasons[0] : null;
  if (!chosen)
    return Promise.resolve("");
  return request(config.base + chosen.path, {}, HEADERS).then(function(html) {
    const episodes = episodeLinks(typeof html === "string" ? html : "", parseInt(String(episode), 10) || 1);
    return episodes.length ? episodes[0].path : "";
  }).catch(function() {
    return "";
  });
}
function getPlayableStreams(media, mediaType, season, episode) {
  const fusion = media;
  if (!fusion || !fusion.id || !fusion.slug)
    return Promise.resolve([]);
  return playablePath(fusion, season, episode).then(function(watchPath) {
    if (!watchPath)
      return [];
    const epMatch = /\/([A-Za-z0-9]+)-watch\.html/.exec(watchPath);
    const epId = epMatch ? epMatch[1] : "0";
    const listUrl = config.base + "/user/serverlist/" + fusion.id + "?ep=" + epId;
    return request(listUrl, {}, HEADERS).then(function(html) {
      return collectSources(watchPath, serverLabels(typeof html === "string" ? html : ""), media);
    }).catch(function() {
      return collectSources(watchPath, {}, media);
    });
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
if (typeof module_ds_fusion_movies !== "undefined" && module_ds_fusion_movies.exports)
  module_ds_fusion_movies.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
