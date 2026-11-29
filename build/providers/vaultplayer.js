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

// src/providers/vaultplayer.ts
var exports_vaultplayer = {};
__export(exports_vaultplayer, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_vaultplayer);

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

// src/providers/vaultplayer.ts
var config = {
  id: "vaultplayer",
  name: "VaultPlayer",
  base: "https://vaultplayer.co.uk",
  supportedTypes: ["movie", "tv"],
  contentLanguage: ["en"],
  formats: ["m3u8"],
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
function wantedType(mediaType) {
  return String(mediaType).toLowerCase().indexOf("movie") !== -1 ? "movie" : "tv";
}
function tmdbProxy(path) {
  return requestJson(config.base + "/tmdb_proxy.php?path=" + encodeURIComponent(path), {}, HEADERS);
}
function titleFromId(id, mediaType) {
  if (!/^\d+$/.test(id) && id.indexOf("tt") !== 0)
    return Promise.resolve(id);
  const type = wantedType(mediaType);
  const path = id.indexOf("tt") === 0 ? "/find/" + encodeURIComponent(id) + "?external_source=imdb_id&language=en-GB" : "/" + type + "/" + encodeURIComponent(id) + "?language=en-GB";
  return tmdbProxy(path).then(function(data) {
    if (!data)
      return "";
    if (Array.isArray(data.movie_results) && data.movie_results.length) {
      const movie = data.movie_results[0] || {};
      return String(movie.title || movie.original_title || "");
    }
    if (Array.isArray(data.tv_results) && data.tv_results.length) {
      const show = data.tv_results[0] || {};
      return String(show.name || show.original_name || "");
    }
    return String(data.title || data.name || data.original_title || data.original_name || "");
  }).catch(function() {
    return "";
  });
}
function findMedia(title, mediaType) {
  const type = wantedType(mediaType);
  const query = String(title || "");
  const path = "/search/" + type + "?query=" + encodeURIComponent(query) + "&include_adult=false&language=en-GB&page=1";
  return tmdbProxy(path).then(function(data) {
    const rows = data && Array.isArray(data.results) ? data.results : [];
    const match = pickByTitle(rows, query, function(row) {
      return row ? String(row.title || row.name || "") : "";
    });
    if (!match || !match.id)
      return null;
    const id = String(match.id);
    return tmdbProxy("/" + type + "/" + encodeURIComponent(id) + "/external_ids").then(function(ids) {
      const imdb = String(ids && ids.imdb_id || "").toLowerCase();
      if (!/^tt\d+$/.test(imdb))
        return null;
      const media = {
        id: imdb,
        title: String(match.title || match.name || query),
        year: String((match.release_date || match.first_air_date || "").slice(0, 4)) || null,
        overview: String(match.overview || ""),
        poster: match.poster_path ? "https://image.tmdb.org/t/p/w500" + match.poster_path : "",
        backdrop: match.backdrop_path ? "https://image.tmdb.org/t/p/w500" + match.backdrop_path : "",
        rating: match.vote_average ? Number(match.vote_average) : null,
        genres: [],
        runtime: null,
        cast: [],
        imdbId: imdb,
        mediaType: type
      };
      return media;
    }).catch(function() {
      return null;
    });
  }).catch(function() {
    return null;
  });
}
function enrichMetadata(config2, stream, source) {
  if (!source)
    return stream;
  const updated = Object.assign({}, stream);
  const server = String(source.serverLabel || source.server || source.provider || "").trim();
  if (server)
    updated.server = server;
  if (source.token)
    updated.tokenMasked = maskToken(String(source.token));
  if (source.imdbId)
    updated.imdbId = String(source.imdbId);
  if (source.format)
    updated.sourceFormat = String(source.format);
  if (source.grantTtl)
    updated.expiresIn = String(source.grantTtl);
  if (source.quality || source.resolution) {
    updated.quality = normalizeQuality(String(source.quality || source.resolution));
  }
  if (source.size || source.filesize)
    updated.size = String(source.size || source.filesize);
  if (source.codec)
    updated.codec = String(source.codec);
  if (source.bitrate)
    updated.bitrate = String(source.bitrate);
  if (source.hdr || source.dolby)
    updated.hdr = String(source.hdr || source.dolby);
  if (source.encrypted)
    updated.encrypted = true;
  if (source.latency)
    updated.latency = String(source.latency);
  const extra = [];
  if (updated.imdbId)
    extra.push("IMDb " + updated.imdbId);
  if (updated.sourceFormat)
    extra.push("format " + updated.sourceFormat);
  if (extra.length) {
    updated.description = (stream.description || "") + " — " + extra.join(" • ");
  }
  updated.name = formatName(config2, updated);
  return updated;
}
function maskToken(token) {
  const value = String(token || "");
  if (value.length < 12)
    return "";
  return value.slice(0, 6) + "…" + value.slice(-4);
}
function grantTtl(raw, cookie) {
  const parts = cookie.split("=");
  const value = parts.length > 1 ? parts[1] : "";
  const segments = value.split(".");
  let seconds = segments.length > 1 ? parseInt(segments[1], 10) - Math.floor(Date.now() / 1000) : 0;
  if (!isFinite(seconds) || seconds <= 0) {
    const maxAge = /Max-Age=(\d+)/i.exec(raw);
    seconds = maxAge ? parseInt(maxAge[1], 10) : 0;
  }
  if (!isFinite(seconds) || seconds <= 0)
    return "";
  if (seconds < 3600)
    return Math.ceil(seconds / 60) + "m grant";
  if (seconds < 86400)
    return Math.ceil(seconds / 3600) + "h grant";
  return Math.ceil(seconds / 86400) + "d grant";
}
function fetchGrant() {
  if (typeof fetch !== "function")
    return Promise.reject(new Error("fetch unavailable"));
  return fetch(config.base + "/playback_grant.php", {
    method: "POST",
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "application/json",
      Referer: config.base + "/"
    }
  }).then(function(res) {
    if (res.ok === false || res.status && res.status >= 400) {
      throw new Error("grant HTTP " + res.status);
    }
    const raw = res.headers && typeof res.headers.get === "function" ? res.headers.get("set-cookie") || "" : "";
    const match = /(vp_playback_grant=[^;]+)/.exec(raw);
    const cookie = match ? match[1] : "";
    return res.text().then(function(body) {
      let ok = false;
      try {
        const parsed = JSON.parse(body);
        ok = !!(parsed && parsed.ok);
      } catch (err) {
        ok = false;
      }
      if (!ok || !cookie)
        throw new Error("playback grant unavailable");
      return { cookie, ttl: grantTtl(raw, cookie) };
    });
  });
}
function fromResolve(data, media, grant, latency) {
  const rows = data && Array.isArray(data.streams) ? data.streams : [];
  const streams = [];
  for (let i = 0;i < rows.length; i++) {
    const row = rows[i] || {};
    const format = String(row.format || "hls").toLowerCase();
    if (format !== "hls" && format !== "m3u8")
      continue;
    const token = String(row.token || "");
    if (!/^[a-f0-9]{64}$/i.test(token))
      continue;
    const url = config.base + "/vod_hls_proxy.php?token=" + encodeURIComponent(token);
    let exists = false;
    for (let j = 0;j < streams.length; j++) {
      if (streams[j].url === url) {
        exists = true;
        break;
      }
    }
    if (exists)
      continue;
    const provider = String(row.provider || config.name);
    const source = {
      token,
      provider,
      format,
      imdbId: String(media.imdbId || media.id || ""),
      grantTtl: grant.ttl,
      latency: latency > 0 ? latency + "ms resolve" : ""
    };
    const stream = makeStream(config, url, "auto", provider, {
      "User-Agent": USER_AGENT,
      Referer: config.base + "/"
    }, media);
    stream.format = "m3u8";
    stream.type = "m3u8";
    stream.quality = "auto";
    stream.title = describe(media, provider, "auto");
    stream.description = stream.title + (media.overview ? " — " + String(media.overview).slice(0, 300) : "");
    stream.name = formatName(config, stream);
    streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
  }
  return streams;
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.id)
    return Promise.resolve([]);
  return fetchGrant().then(function(grant) {
    const type = wantedType(mediaType);
    let url = config.base + "/resolve_stream.php?imdb=" + encodeURIComponent(String(media.id)) + "&type=" + type;
    if (type === "tv") {
      url += "&season=" + (parseInt(String(season), 10) || 1) + "&episode=" + (parseInt(String(episode), 10) || 1);
    }
    const headers = {};
    const names = Object.keys(HEADERS);
    for (let i = 0;i < names.length; i++)
      headers[names[i]] = HEADERS[names[i]];
    headers["Accept"] = "application/json";
    headers["Cookie"] = grant.cookie;
    const start = Date.now();
    return requestJson(url, { headers }, HEADERS).then(function(data) {
      return fromResolve(data, media, grant, Date.now() - start);
    });
  }).catch(function() {
    return [];
  });
}
function getStreams(tmdbId, mediaType, season, episode, userConfig) {
  return titleFromId(String(tmdbId || ""), mediaType).then(function(title) {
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
if (typeof module_vaultplayer !== "undefined" && module_vaultplayer.exports)
  module_vaultplayer.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
