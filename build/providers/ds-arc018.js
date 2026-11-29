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

// src/providers/ds-arc018.ts
var exports_ds_arc018 = {};
__export(exports_ds_arc018, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_ds_arc018);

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

// src/providers/ds-arc018.ts
var config = {
  id: "ds-arc018",
  name: "arc018",
  base: "https://arc018.stream",
  supportedTypes: ["movie"],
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
function decodeEntities(value) {
  return String(value || "").replace(/&quot;/g, '"').replace(/&#0*39;|&apos;/g, "'").replace(/&amp;/g, "&").trim();
}
function first(text, pattern) {
  const match = pattern.exec(String(text || ""));
  return match && match[1] ? decodeEntities(match[1]) : "";
}
function parseCards(html, wantedKind) {
  const text = String(html || "");
  const re = /<a\b[^>]*href="(https?:\/\/[^"]*\/watch-(movie|series)\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const out = [];
  const seen = {};
  let match;
  while ((match = re.exec(text)) !== null) {
    const kind = match[2] === "movie" ? "movie" : "tv";
    if (kind !== wantedKind || seen[match[1]])
      continue;
    seen[match[1]] = true;
    const card = match[3];
    const name = first(card, /class="film-name[^"]*">\s*([^<]+)/i);
    if (!name)
      continue;
    const dots = [];
    const dotRe = /class="dot[^"]*">([^<]*)</gi;
    let dot;
    while ((dot = dotRe.exec(card)) !== null) {
      const value = decodeEntities(dot[1]);
      if (value)
        dots.push(value);
    }
    let year = "";
    let runtime = null;
    for (let i = 0;i < dots.length; i++) {
      if (!year && /^\d{4}$/.test(dots[i]))
        year = dots[i];
      const minutes = /^(\d+)\s*min$/i.exec(dots[i]);
      if (minutes)
        runtime = parseInt(minutes[1], 10);
    }
    const score = Number(first(card, /<\/svg>\s*([\d.]+)/i));
    const poster = first(card, /<img[^>]*\bsrc="([^"]+)"/i);
    out.push({
      id: match[1],
      title: name,
      year: year || null,
      overview: "",
      poster,
      rating: isNaN(score) ? null : score,
      genres: [],
      runtime,
      cast: [],
      kind,
      siteUrl: match[1]
    });
  }
  return out;
}
function applyPageMeta(media, html) {
  const text = String(html || "");
  const raw = first(text, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/i);
  if (raw) {
    try {
      const data = JSON.parse(raw);
      if (data && typeof data === "object") {
        if (data.name)
          media.title = String(data.name);
        if (data.description)
          media.overview = String(data.description);
        if (!media.year && data.datePublished)
          media.year = String(data.datePublished).slice(0, 4);
        if (!media.poster && data.image)
          media.poster = String(data.image);
        if (!media.runtime && data.duration) {
          const minutes = /PT(\d+)M/i.exec(String(data.duration));
          if (minutes)
            media.runtime = parseInt(minutes[1], 10);
        }
        if (data.aggregateRating && data.aggregateRating.ratingValue) {
          media.rating = Number(data.aggregateRating.ratingValue);
        }
        const genres = data.genre || data.genres;
        if (Array.isArray(genres)) {
          media.genres = genres.map(function(item) {
            return typeof item === "string" ? item : item && item.name || "";
          }).filter(function(item) {
            return !!item;
          });
        }
        if (data.inLanguage)
          media.siteLanguage = String(data.inLanguage);
        if (data.sameAs) {
          const imdb = /imdb\.com\/title\/(tt\d+)/i.exec(String(data.sameAs));
          if (imdb)
            media.imdbId = imdb[1];
        }
      }
    } catch (err) {}
  }
  const actors = [];
  const actorRe = /href="https?:\/\/[^"]*\/actor\/[^"]*"[^>]*>([^<]+)/gi;
  let actor;
  while ((actor = actorRe.exec(text)) !== null) {
    const name = decodeEntities(actor[1]);
    if (name && actors.indexOf(name) === -1 && actors.length < 6)
      actors.push(name);
  }
  if (actors.length)
    media.cast = actors;
  const badge = first(text, /Quality:\s*<\/?[^>]*>?\s*([A-Za-z0-9]+)/i) || first(text, /Status\/Quality:\s*<b>([^<]+)<\/b>/i);
  if (badge)
    media.siteQuality = badge;
}
function findMedia(title, mediaType, userConfig) {
  const type = wantedType(mediaType);
  const wantedKind = type === "movie" ? "movie" : "tv";
  const query = String(title || "");
  const url = config.base + "/livesearch?q=" + encodeURIComponent(query.trim());
  return request(url, {}, HEADERS).then(function(html) {
    const cards = parseCards(typeof html === "string" ? html : "", wantedKind);
    const pick = pickByTitle(cards, query, function(row) {
      return row.title;
    });
    if (!pick || !pick.siteUrl)
      return null;
    const media = pick;
    return request(String(pick.siteUrl), {}, HEADERS).then(function(page) {
      const pageHtml = typeof page === "string" ? page : "";
      applyPageMeta(media, pageHtml);
      media.pageHtml = pageHtml;
      return media;
    }).catch(function() {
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
  const label = source.serverLabel || source.server || source.fansub || source.provider;
  if (label)
    updated.server = String(label);
  const quality = source.height || source.resolution || source.quality;
  if (quality && /\d{3,4}/.test(String(quality))) {
    updated.quality = normalizeQuality(String(quality));
  }
  if (source.size || source.filesize)
    updated.size = String(source.size || source.filesize);
  if (source.codec)
    updated.codec = String(source.codec).split(",")[0];
  if (source.bitrate)
    updated.bitrate = String(source.bitrate);
  if (source.expiresIn)
    updated.expiresIn = String(source.expiresIn);
  if (source.latencyMs !== undefined && source.latencyMs !== null) {
    updated.latency = String(source.latencyMs) + "ms";
  }
  if (source.siteQuality) {
    updated.description = (updated.description || "") + " — site quality: " + String(source.siteQuality);
  }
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
  if (Array.isArray(source.subtitles) && source.subtitles.length) {
    for (let i = 0;i < source.subtitles.length; i++) {
      const sub = source.subtitles[i];
      const value = typeof sub === "string" ? sub : sub && (sub.label || sub.language || sub.name) || "Subtitle " + (i + 1);
      if (value && subtitles.indexOf(String(value)) === -1)
        subtitles.push(String(value));
    }
  }
  if (!subtitles.length && (source.subtitleLanguages || source.captions)) {
    const raw = source.subtitleLanguages || source.captions;
    subtitles = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (!subtitles.length && source.enSub === 1)
    subtitles = ["en"];
  if (subtitles.length)
    updated.subtitleLanguages = subtitles;
  updated.name = formatName(config2, updated);
  return updated;
}
function originOf(url) {
  const match = /^(https?:\/\/[^/]+)/i.exec(String(url || ""));
  return match ? match[1] + "/" : config.base + "/";
}
function normalizeUrl(value) {
  return String(value || "").replace(/\\\//g, "/").replace(/\\u002F/gi, "/").replace(/&amp;/g, "&").replace(/^\\+/, "");
}
function collectM3u8(html) {
  const text = normalizeUrl(String(html || ""));
  const patterns = [
    /['"]\s*(https?:\/\/[^'"\s\\]+\.m3u8[^'"\s\\]*)['"]/gi,
    /https?:\/\/[^'"<>\s\\]+\.m3u8[^'"<>\s\\]*/gi
  ];
  const out = [];
  for (let p = 0;p < patterns.length; p++) {
    const re = new RegExp(patterns[p].source, "gi");
    let match;
    while ((match = re.exec(text)) !== null) {
      const url = match[1] || match[0];
      if (!/^https?:\/\//.test(url) || out.indexOf(url) !== -1)
        continue;
      out.push(url);
    }
  }
  return out;
}
function manifestInfo(manifest) {
  const text = String(manifest || "");
  let height = 0;
  let bandwidth = 0;
  let codec = "";
  const re = /#EXT-X-STREAM-INF:([^\n]+)/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    const line = match[1];
    const res = /RESOLUTION=(\d+)x(\d+)/.exec(line);
    const currentHeight = res ? parseInt(res[2], 10) : 0;
    const bwMatch = /BANDWIDTH=(\d+)/.exec(line);
    const bw = bwMatch ? parseInt(bwMatch[1], 10) : 0;
    if (currentHeight > height || currentHeight === height && bw > bandwidth) {
      height = currentHeight;
      bandwidth = bw;
      const codecMatch = /CODECS="([^"]+)"/.exec(line);
      codec = codecMatch ? codecMatch[1] : "";
    }
  }
  return {
    quality: height ? normalizeQuality(height + "p") : "auto",
    bitrate: bandwidth ? (bandwidth / 1e6).toFixed(1) + "Mbps" : "",
    codec
  };
}
function expiresIn(url) {
  const e = /[?&]e=(\d+)/.exec(String(url));
  if (!e)
    return "";
  const seconds = parseInt(e[1], 10);
  const s = /[?&]s=(\d+)/.exec(String(url));
  if (!s || !seconds)
    return Math.round(seconds / 3600) + "h";
  const remaining = parseInt(s[1], 10) + seconds - Math.floor(Date.now() / 1000);
  const hours = Math.ceil(remaining / 3600);
  return hours > 0 ? hours + "h" : "";
}
function appendStream(server, embed, media, streams, started) {
  const link = server && server.link ? String(server.link) : "";
  if (!/^https?:\/\/(?:www\.)?kaembed\.net\//i.test(link))
    return Promise.resolve(streams);
  const embedOrigin = originOf(link);
  return request(link, {}, {
    "User-Agent": HEADERS["User-Agent"],
    Accept: "text/html,application/xhtml+xml, */*",
    Referer: config.base + "/"
  }).then(function(html) {
    const urls = collectM3u8(typeof html === "string" ? html : "");
    if (!urls.length)
      return streams;
    const url = urls[0];
    const direct = /^https?:\/\//.test(url) && /\.m3u8/i.test(url);
    if (!direct)
      return streams;
    return request(url, {}, {
      "User-Agent": HEADERS["User-Agent"],
      Accept: "application/vnd.apple.mpegurl, */*",
      Referer: embedOrigin
    }).then(function(manifest) {
      const info = manifestInfo(typeof manifest === "string" ? manifest : "");
      return add(url, info, server, embed, media, streams, started);
    }).catch(function() {
      return add(url, { quality: "auto", bitrate: "", codec: "" }, server, embed, media, streams, started);
    });
  }).catch(function() {
    return streams;
  });
}
function add(url, info, server, embed, media, streams, started) {
  for (let i = 0;i < streams.length; i++) {
    if (streams[i].url === url)
      return streams;
  }
  const label = String(server.name || "arc018");
  const source = {
    server: label,
    quality: info.quality,
    bitrate: info.bitrate,
    codec: info.codec,
    expiresIn: expiresIn(url),
    latencyMs: Date.now() - started,
    siteQuality: media.siteQuality || "",
    enSub: server.en_sub
  };
  const stream = makeStream(config, url, info.quality, label, {
    "User-Agent": HEADERS["User-Agent"],
    Referer: originOf(embed)
  }, media);
  const safeSource = {
    server: label,
    codec: info.codec,
    bitrate: info.bitrate,
    expiresIn: expiresIn(url)
  };
  streams.push(enrichMetadata(config, applySourceInfo(config, stream, safeSource), source));
  return streams;
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.id)
    return Promise.resolve([]);
  const pageUrl = String(media.id);
  if (!/^https?:\/\//.test(pageUrl) || pageUrl.indexOf("/watch-movie/") === -1) {
    return Promise.resolve([]);
  }
  const started = Date.now();
  const arcMedia = media;
  const page = arcMedia.pageHtml ? Promise.resolve(arcMedia.pageHtml) : request(pageUrl, {}, HEADERS);
  return page.then(function(html) {
    const text = typeof html === "string" ? html : "";
    const token = /data-token="([^"]+)"/i.exec(text);
    if (!token || !token[1])
      return [];
    return requestJson(config.base + "/ajax/ajax.php", {
      method: "POST",
      body: "players=" + encodeURIComponent(token[1]),
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Requested-With": "XMLHttpRequest",
        Accept: "application/json"
      }
    }, {
      "User-Agent": HEADERS["User-Agent"],
      Accept: "application/json",
      Referer: pageUrl
    }).then(function(data) {
      const servers = Array.isArray(data) ? data : [data];
      const streams = [];
      let chain = Promise.resolve(streams);
      for (let i = 0;i < servers.length; i++) {
        chain = chain.then(function(acc) {
          return appendStream(servers[i], String(servers[i] && servers[i].link || ""), arcMedia, acc, started);
        });
      }
      return chain;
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
if (typeof module_ds_arc018 !== "undefined" && module_ds_arc018.exports)
  module_ds_arc018.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
