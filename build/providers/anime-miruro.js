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

// src/providers/anime-miruro.ts
var exports_anime_miruro = {};
__export(exports_anime_miruro, {
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_anime_miruro);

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

// src/providers/anime-miruro.ts
var config = {
  id: "anime-miruro",
  name: "Miruro",
  base: "https://miruro.cx",
  supportedTypes: ["anime"],
  contentLanguage: ["ja", "en"],
  formats: ["m3u8"],
  allow_pre_fetch: false,
  nameStyle: "rich",
  hasCustomEnricher: true
};
var HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " + "(KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml, */*",
  Referer: config.base + "/"
};
function lastField(text, pattern, from) {
  const before = text.slice(0, from);
  const global2 = new RegExp(pattern.source, "g");
  let match;
  let value = "";
  while ((match = global2.exec(before)) !== null) {
    if (match[1])
      value = String(match[1]);
  }
  return value;
}
function headerObject(text, from) {
  const before = text.slice(Math.max(0, from - 1400), from);
  const start = before.lastIndexOf("headers:{");
  const out = {};
  if (start !== -1) {
    const end = before.indexOf("}", start);
    if (end !== -1) {
      const body = before.slice(start + 9, end);
      const re = /([A-Za-z-]+):"([^"]*)"/g;
      let match;
      while ((match = re.exec(body)) !== null)
        out[match[1]] = match[2];
    }
  }
  out["User-Agent"] = HEADERS["User-Agent"];
  if (!out["Referer"])
    out["Referer"] = config.base + "/";
  return out;
}
function qualityOf(url, text, from) {
  const resolution = lastField(text.slice(0, from + 200), /resolution:"([^"]+)"/, from + 200);
  const quality = lastField(text.slice(0, from + 200), /quality:"([^"]+)"/, from + 200);
  const explicit = resolution || quality;
  if (explicit)
    return normalizeQuality(explicit);
  return normalizeQuality(url);
}
function findMedia(title, mediaType, userConfig) {
  const query = String(title || "");
  const url = config.base + "/search?q=" + encodeURIComponent(query);
  return request(url, {}, HEADERS).then(function(html) {
    const text = typeof html === "string" ? html : "";
    const re = /href="\/info\/([A-Za-z0-9_-]+)\/([^"]+)"[\s\S]{0,600}?alt="([^"]+)"/g;
    const rows = [];
    let match;
    while ((match = re.exec(text)) !== null) {
      const block = text.slice(match.index, match.index + 700);
      const poster = /src="(https:\/\/[^"]+\.(?:jpg|jpeg|png|webp))"/i.exec(block);
      rows.push({
        id: match[1],
        slug: match[2],
        title: match[3],
        poster: poster ? poster[1] : ""
      });
    }
    const pick = pickByTitle(rows, query, function(row) {
      return row.title;
    });
    if (!pick || !pick.id)
      return null;
    const media = {
      id: pick.id,
      slug: pick.slug,
      title: pick.title,
      year: null,
      overview: "",
      poster: pick.poster,
      backdrop: "",
      rating: null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      source: pick.slug
    };
    return media;
  }).catch(function() {
    return null;
  });
}
function enrichMetadata(config2, stream, source) {
  if (!source)
    return stream;
  const updated = Object.assign({}, stream);
  const label = source.server || source.fansub || source.provider;
  if (label)
    updated.server = String(label);
  let audio = [];
  if (source.audioLanguages || source.audio) {
    const raw = source.audioLanguages || source.audio;
    audio = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (audio.length) {
    updated.audioLanguages = audio;
    updated.audio = audio[0];
  }
  let subtitles = [];
  if (Array.isArray(source.subtitleLanguages) && source.subtitleLanguages.length) {
    subtitles = source.subtitleLanguages;
  }
  if (subtitles.length)
    updated.subtitleLanguages = subtitles;
  if (source.quality || source.resolution) {
    updated.quality = normalizeQuality(String(source.quality || source.resolution));
  }
  if (source.codec)
    updated.codec = String(source.codec);
  if (source.size || source.filesize)
    updated.size = String(source.size || source.filesize);
  updated.name = formatName(config2, updated);
  return updated;
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.id)
    return Promise.resolve([]);
  const slug = media.slug || String(media.source || "");
  const ep = parseInt(String(episode), 10) || 1;
  const url = config.base + "/watch/" + encodeURIComponent(String(media.id)) + "/" + encodeURIComponent(slug) + "?ep=" + ep;
  return request(url, {}, HEADERS).then(function(html) {
    const text = typeof html === "string" ? html : "";
    const re = /url:"(https?:[^"\\ ]+\.m3u8[^"\\ ]*)"/g;
    const streams = [];
    const seen = [];
    let match;
    while ((match = re.exec(text)) !== null) {
      const streamUrl = match[1].replace(/\\\//g, "/").replace(/&amp;/g, "&");
      if (seen.indexOf(streamUrl) !== -1)
        continue;
      seen.push(streamUrl);
      const headers = headerObject(text, match.index);
      const provider = lastField(text, /provider:"([^"]+)"/, match.index);
      const server = lastField(text, /server:"([^"]+)"/, match.index);
      const track = lastField(text, /track:"([^"]+)"/, match.index);
      const source = {
        provider: provider || "Miruro",
        server: server || provider || "Miruro",
        quality: qualityOf(streamUrl, text, match.index),
        audio: track ? [track === "dub" ? "English dub" : track === "ssub" ? "English soft-sub" : track] : []
      };
      const stream = makeStream(config, streamUrl, source.quality, source.server, headers, media);
      streams.push(enrichMetadata(config, applySourceInfo(config, stream, source), source));
      if (streams.length >= 12)
        break;
    }
    return streams;
  }).catch(function() {
    return [];
  });
}
function getStreams(tmdbId, mediaType, season, episode, userConfig) {
  return findMedia(String(tmdbId || ""), mediaType, userConfig).then(function(media) {
    if (!media)
      return [];
    return getPlayableStreams(media, mediaType, season, episode);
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
if (typeof module_anime_miruro !== "undefined" && module_anime_miruro.exports)
  module_anime_miruro.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
