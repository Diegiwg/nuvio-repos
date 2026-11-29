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

// src/providers/ds-lookmovie.ts
var exports_ds_lookmovie = {};
__export(exports_ds_lookmovie, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_ds_lookmovie);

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

// src/providers/ds-lookmovie.ts
var config = {
  id: "ds-lookmovie",
  name: "LookMovie",
  base: "https://www.lookmovie2.to",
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
function imageUrl(row, kind, sizes) {
  if (!row || !row[kind])
    return "";
  for (let i = 0;i < sizes.length; i++) {
    const value = row[kind][sizes[i]];
    if (value)
      return config.base + String(value);
  }
  return "";
}
function findMedia(title, mediaType, userConfig) {
  const type = wantedType(mediaType);
  const kind = type === "movie" ? "movies" : "shows";
  const query = String(title || "");
  const url = config.base + "/api/v1/" + kind + "/do-search/?q=" + encodeURIComponent(query.trim());
  return requestJson(url, {}, HEADERS).then(function(data) {
    const rows = data && Array.isArray(data.result) ? data.result : [];
    const pick = pickByTitle(rows, query, function(row) {
      return row ? String(row.title || row.name || "") : "";
    });
    if (!pick)
      return null;
    const slug = String(pick.slug || "");
    if (!slug)
      return null;
    const id = String(pick.id_movie || pick.id_show || "");
    const rating = Number(pick.imdb_rating);
    const media = {
      id,
      title: String(pick.title || pick.name || query),
      year: pick.year ? String(pick.year).slice(0, 4) : "",
      overview: pick.description ? String(pick.description) : "",
      poster: imageUrl(pick, "poster", ["w500", "w300", "w200"]),
      backdrop: imageUrl(pick, "backdrop", ["w780", "w342"]),
      rating: isNaN(rating) ? null : rating,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      slug,
      kind,
      qualityBadge: pick.quality_badge && pick.quality_badge.label ? String(pick.quality_badge.label) : "",
      siteUrl: config.base + "/" + kind + "/view/" + slug
    };
    return media;
  }).catch(function() {
    return null;
  });
}
function enrichMetadata(pConfig, stream, source) {
  if (!source)
    return stream;
  const updated = Object.assign({}, stream);
  const quality = source.quality || source.qualityBadge;
  if (quality)
    updated.quality = normalizeQuality(String(quality));
  if (source.server)
    updated.server = String(source.server);
  let languages = [];
  if (Array.isArray(source.subtitleLanguages))
    languages = source.subtitleLanguages;
  else if (Array.isArray(source.subtitles)) {
    for (let i = 0;i < source.subtitles.length; i++) {
      const row = source.subtitles[i] || {};
      const lang = row.language || row.label || row.lang || "";
      if (lang && languages.indexOf(String(lang)) === -1)
        languages.push(String(lang));
    }
  }
  if (languages.length)
    updated.subtitleLanguages = languages;
  const notes = [];
  if (source.hash)
    notes.push("ticket " + String(source.hash));
  if (source.expires)
    notes.push("ticket exp " + new Date(Number(source.expires) * 1000).toISOString());
  if (source.streamExpires) {
    notes.push("signed URL exp " + new Date(Number(source.streamExpires) * 1000).toISOString());
  }
  if (Array.isArray(source.subtitleSources) && source.subtitleSources.length) {
    notes.push("subs via " + source.subtitleSources.join("/"));
  }
  if (source.qualityBadge)
    notes.push("listing " + String(source.qualityBadge));
  if (source.premium === true)
    notes.push("premium");
  else if (source.guest === true)
    notes.push("guest");
  if (notes.length) {
    updated.description = (updated.description || "") + " — " + notes.join(", ");
  }
  const expiry = source.streamExpires || source.expires;
  if (expiry)
    updated.expiresIn = ttlLabel(Number(expiry));
  updated.name = formatName(pConfig, updated);
  return updated;
}
function ttlLabel(expires) {
  if (!expires)
    return "";
  const remaining = expires - Math.floor(Date.now() / 1000);
  if (remaining <= 0)
    return "expired";
  if (remaining < 3600)
    return Math.max(1, Math.ceil(remaining / 60)) + "min";
  const hours = Math.round(remaining / 3600);
  return hours >= 48 ? Math.round(hours / 24) + "d" : hours + "h";
}
function streamToken(url) {
  const re = /\/(\d{10})\//g;
  const text = String(url || "");
  let match;
  let found = 0;
  while ((match = re.exec(text)) !== null)
    found = parseInt(match[1], 10);
  const now = Math.floor(Date.now() / 1000);
  return found > now - 86400 && found < now + 7 * 86400 ? found : 0;
}
function serverFromUrl(url) {
  const match = /^https?:\/\/([^\/]+)/i.exec(String(url || ""));
  return match ? match[1] : config.name;
}
function extractPlayPath(html, kind) {
  const text = String(html || "");
  const re = new RegExp("/" + kind + "/play/[A-Za-z0-9._%-]+", "i");
  const match = re.exec(text);
  return match ? match[0] : "";
}
function storageRegion(html, name) {
  const text = String(html || "");
  const markers = ["['" + name + "']", '["' + name + '"]', "." + name];
  for (let i = 0;i < markers.length; i++) {
    const at = text.indexOf(markers[i]);
    if (at === -1)
      continue;
    const end = text.indexOf("};", at);
    return end === -1 ? text.slice(at, at + 30000) : text.slice(at, end + 2);
  }
  return "";
}
function storageField(text, name) {
  const re = new RegExp(`['"]?` + name + `['"]?\\s*:\\s*(?:['"]([^'"]+)['"]|([0-9]+))`, "i");
  const match = re.exec(String(text || ""));
  if (!match)
    return "";
  return match[1] || match[2] || "";
}
function parseEpisodes(html) {
  const text = String(html || "");
  const blockRe = /\{[^{}]{0,700}id_episode\s*:\s*\d+[^{}]{0,700}\}/g;
  const out = [];
  let match;
  while ((match = blockRe.exec(text)) !== null) {
    const block = match[0];
    const id = storageField(block, "id_episode");
    if (!id)
      continue;
    const titleRe = /title\s*:\s*(?:'((?:\\.|[^'])*)'|"((?:\\.|[^"])*)")/i;
    const titleMatch = titleRe.exec(block);
    const rawTitle = titleMatch ? titleMatch[1] || titleMatch[2] || "" : "";
    out.push({
      id,
      season: parseInt(storageField(block, "season"), 10) || 0,
      episode: parseInt(storageField(block, "episode"), 10) || 0,
      index: parseInt(storageField(block, "index"), 10) || 0,
      title: rawTitle.replace(/\\'/g, "'").replace(/\\"/g, '"')
    });
  }
  return out;
}
function findEpisode(entries, season, episode) {
  for (let i = 0;i < entries.length; i++) {
    if (entries[i].season === season && entries[i].episode === episode)
      return entries[i];
  }
  for (let i = 0;i < entries.length; i++) {
    if (entries[i].episode === episode)
      return entries[i];
  }
  return entries.length ? entries[0] : null;
}
function buildStreams(data, media, hash, expires, episodeTitle) {
  const result = [];
  if (!data || data.success !== true || !data.streams)
    return result;
  const subs = Array.isArray(data.subtitles) ? data.subtitles : [];
  const languages = [];
  const subtitleSources = [];
  for (let i = 0;i < subs.length; i++) {
    const row = subs[i] || {};
    if (row.language && languages.indexOf(String(row.language)) === -1) {
      languages.push(String(row.language));
    }
    if (row.source && subtitleSources.indexOf(String(row.source)) === -1) {
      subtitleSources.push(String(row.source));
    }
  }
  const keysList = Object.keys(data.streams);
  for (let i = 0;i < keysList.length; i++) {
    const key = keysList[i];
    const url = data.streams[key];
    if (!url || !/^https?:\/\//i.test(String(url)))
      continue;
    const source = {
      url: String(url),
      server: serverFromUrl(String(url)),
      quality: key,
      qualityBadge: media.qualityBadge || "",
      hash,
      expires,
      streamExpires: streamToken(String(url)),
      subtitles: subs,
      subtitleLanguages: languages,
      subtitleSources,
      guest: !!(data.config && data.config.isGuest),
      premium: !!(data.config && data.config.isPremium),
      episodeTitle
    };
    const stream = makeStream(config, String(url), key, source.server, {
      "User-Agent": HEADERS["User-Agent"],
      Referer: config.base + "/"
    }, media, subs);
    if (episodeTitle)
      stream.title = stream.title + " • " + episodeTitle;
    result.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
  }
  return result;
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.slug)
    return Promise.resolve([]);
  const type = wantedType(mediaType);
  const kind = type === "movie" ? "movies" : "shows";
  const slug = String(media.slug);
  const viewUrl = config.base + "/" + kind + "/view/" + slug;
  return request(viewUrl, {}, HEADERS).then(function(html) {
    const playPath = extractPlayPath(typeof html === "string" ? html : "", kind);
    if (!playPath)
      throw new Error("play link unavailable");
    const playUrl = /^https?:\/\//.test(playPath) ? playPath : config.base + playPath;
    const playHeaders = {
      "User-Agent": HEADERS["User-Agent"],
      Accept: "text/html,application/xhtml+xml, */*",
      Referer: viewUrl
    };
    return request(playUrl, {}, playHeaders).then(function(playHtml) {
      return {
        html: typeof playHtml === "string" ? playHtml : "",
        playUrl
      };
    });
  }).then(function(page) {
    const storageName = type === "movie" ? "movie_storage" : "show_storage";
    const region = storageRegion(page.html, storageName);
    if (!region)
      throw new Error("storage unavailable");
    const hash = storageField(region, "hash");
    const expires = storageField(region, "expires");
    if (!hash || !expires)
      throw new Error("hash/expires unavailable");
    let accessUrl;
    let episodeTitle = "";
    if (type === "movie") {
      const id = storageField(region, "id_movie") || String(media.id);
      accessUrl = config.base + "/api/v1/security/movie-access?id_movie=" + encodeURIComponent(id) + "&hash=" + encodeURIComponent(hash) + "&expires=" + encodeURIComponent(expires);
    } else {
      const entries = parseEpisodes(region);
      const chosen = findEpisode(entries, parseInt(String(season), 10) || 1, parseInt(String(episode), 10) || 1);
      if (!chosen)
        throw new Error("episode unavailable");
      episodeTitle = chosen.title;
      accessUrl = config.base + "/api/v1/security/episode-access?id_episode=" + encodeURIComponent(chosen.id) + "&hash=" + encodeURIComponent(hash) + "&expires=" + encodeURIComponent(expires);
    }
    const securityHeaders = {};
    const names = Object.keys(HEADERS);
    for (let i = 0;i < names.length; i++)
      securityHeaders[names[i]] = HEADERS[names[i]];
    securityHeaders["Referer"] = page.playUrl;
    securityHeaders["X-Requested-With"] = "XMLHttpRequest";
    return requestJson(accessUrl, {}, securityHeaders).then(function(data) {
      return buildStreams(data, media, hash, expires, episodeTitle);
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
      if (streams[i] && streams[i].url && /^https?:\/\//i.test(streams[i].url)) {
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
if (typeof module_ds_lookmovie !== "undefined" && module_ds_lookmovie.exports)
  module_ds_lookmovie.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
