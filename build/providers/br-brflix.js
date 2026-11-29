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

// src/providers/br-brflix.ts
var exports_br_brflix = {};
__export(exports_br_brflix, {
  _internals: () => _internals,
  config: () => config,
  enrichMetadata: () => enrichMetadata,
  findMedia: () => findMedia,
  getPlayableStreams: () => getPlayableStreams,
  getStreams: () => getStreams
});
module.exports = __toCommonJS(exports_br_brflix);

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

// src/providers/br-brflix.ts
var config = {
  id: "br-brflix",
  name: "BRFLIX",
  base: "https://brflix.lat",
  supportedTypes: ["movie", "tv"],
  contentLanguage: ["pt-BR"],
  formats: ["m3u8", "mp4"],
  allow_pre_fetch: false,
  nameStyle: "rich",
  hasCustomEnricher: true
};
var BASE = "https://brflix.lat";
var STREAM_ENC_KEY_HEX = "4f9c2d1e8a7b6c5d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d";
var IMG = "https://image.tmdb.org/t/p/w500";
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " + "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
var HEADERS = {
  "User-Agent": USER_AGENT,
  Accept: "application/json, text/html, */*",
  Referer: BASE + "/"
};
var RESOLVER_HEADERS = {
  "User-Agent": USER_AGENT,
  Accept: "application/json, text/html, */*"
};
var ENC_HEADERS = { "X-Brflix-Enc": "1" };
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
var SBOX = [
  99,
  124,
  119,
  123,
  242,
  107,
  111,
  197,
  48,
  1,
  103,
  43,
  254,
  215,
  171,
  118,
  202,
  130,
  201,
  125,
  250,
  89,
  71,
  240,
  173,
  212,
  162,
  175,
  156,
  164,
  114,
  192,
  183,
  253,
  147,
  38,
  54,
  63,
  247,
  204,
  52,
  165,
  229,
  241,
  113,
  216,
  49,
  21,
  4,
  199,
  35,
  195,
  24,
  150,
  5,
  154,
  7,
  18,
  128,
  226,
  235,
  39,
  178,
  117,
  9,
  131,
  44,
  26,
  27,
  110,
  90,
  160,
  82,
  59,
  214,
  179,
  41,
  227,
  47,
  132,
  83,
  209,
  0,
  237,
  32,
  252,
  177,
  91,
  106,
  203,
  190,
  57,
  74,
  76,
  88,
  207,
  208,
  239,
  170,
  251,
  67,
  77,
  51,
  133,
  69,
  249,
  2,
  127,
  80,
  60,
  159,
  168,
  81,
  163,
  64,
  143,
  146,
  157,
  56,
  245,
  188,
  182,
  218,
  33,
  16,
  255,
  243,
  210,
  205,
  12,
  19,
  236,
  95,
  151,
  68,
  23,
  196,
  167,
  126,
  61,
  100,
  93,
  25,
  115,
  96,
  129,
  79,
  220,
  34,
  42,
  144,
  136,
  70,
  238,
  184,
  20,
  222,
  94,
  11,
  219,
  224,
  50,
  58,
  10,
  73,
  6,
  36,
  92,
  194,
  211,
  172,
  98,
  145,
  149,
  228,
  121,
  231,
  200,
  55,
  109,
  141,
  213,
  78,
  169,
  108,
  86,
  244,
  234,
  101,
  122,
  174,
  8,
  186,
  120,
  37,
  46,
  28,
  166,
  180,
  198,
  232,
  221,
  116,
  31,
  75,
  189,
  139,
  138,
  112,
  62,
  181,
  102,
  72,
  3,
  246,
  14,
  97,
  53,
  87,
  185,
  134,
  193,
  29,
  158,
  225,
  248,
  152,
  17,
  105,
  217,
  142,
  148,
  155,
  30,
  135,
  233,
  206,
  85,
  40,
  223,
  140,
  161,
  137,
  13,
  191,
  230,
  66,
  104,
  65,
  153,
  45,
  15,
  176,
  84,
  187,
  22
];
var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function zeros16() {
  return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
}
function xtime(x) {
  return (x << 1 ^ (x & 128 ? 27 : 0)) & 255;
}
function hexToBytes(hex) {
  const out = [];
  const s = String(hex || "");
  for (let i = 0;i + 1 < s.length; i += 2)
    out.push(parseInt(s.substr(i, 2), 16));
  return out;
}
function base64Decode(value) {
  const str = String(value || "").replace(/[^A-Za-z0-9+/=]/g, "");
  const out = [];
  for (let i = 0;i < str.length; i += 4) {
    const c1 = B64.indexOf(str.charAt(i));
    const c2 = B64.indexOf(str.charAt(i + 1));
    if (c1 < 0 || c2 < 0)
      break;
    const c3 = B64.indexOf(str.charAt(i + 2));
    const c4 = B64.indexOf(str.charAt(i + 3));
    let n = c1 << 18 | c2 << 12;
    if (c3 >= 0)
      n |= c3 << 6;
    if (c4 >= 0)
      n |= c4;
    out.push(n >>> 16 & 255);
    if (c3 >= 0)
      out.push(n >>> 8 & 255);
    if (c4 >= 0)
      out.push(n & 255);
  }
  return out;
}
function utf8Decode(bytes) {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i++];
    if (b < 128) {
      out += String.fromCharCode(b);
    } else if ((b & 224) === 192) {
      const b2 = bytes[i++] & 63;
      out += String.fromCharCode((b & 31) << 6 | b2);
    } else if ((b & 240) === 224) {
      const b2 = bytes[i++] & 63;
      const b3 = bytes[i++] & 63;
      out += String.fromCharCode((b & 15) << 12 | b2 << 6 | b3);
    } else if ((b & 248) === 240) {
      const b2 = bytes[i++] & 63;
      const b3 = bytes[i++] & 63;
      const b4 = bytes[i++] & 63;
      let cp = (b & 7) << 18 | b2 << 12 | b3 << 6 | b4;
      cp -= 65536;
      out += String.fromCharCode(55296 + (cp >> 10), 56320 + (cp & 1023));
    } else {
      out += String.fromCharCode(65533);
    }
  }
  return out;
}
function expandKey(key) {
  const Nk = key.length / 4;
  const rounds = Nk + 6;
  const words = [];
  let i;
  let j;
  for (i = 0;i < Nk; i++)
    words.push([key[4 * i], key[4 * i + 1], key[4 * i + 2], key[4 * i + 3]]);
  let rcon = 1;
  for (i = Nk;i < 4 * (rounds + 1); i++) {
    const temp = words[i - 1].slice();
    if (i % Nk === 0) {
      const t = temp[0];
      temp[0] = temp[1];
      temp[1] = temp[2];
      temp[2] = temp[3];
      temp[3] = t;
      for (j = 0;j < 4; j++)
        temp[j] = SBOX[temp[j]];
      temp[0] ^= rcon;
      rcon = xtime(rcon);
    } else if (Nk > 6 && i % Nk === 4) {
      for (j = 0;j < 4; j++)
        temp[j] = SBOX[temp[j]];
    }
    const prev = words[i - Nk];
    words.push([prev[0] ^ temp[0], prev[1] ^ temp[1], prev[2] ^ temp[2], prev[3] ^ temp[3]]);
  }
  return { words, rounds };
}
function encryptBlock(schedule, input) {
  const state = input.slice(0, 16);
  const w = schedule.words;
  let t, k, c;
  let a0, a1, a2, a3, x;
  function addRoundKey(r) {
    for (let col = 0;col < 4; col++) {
      const idx = 4 * r + col;
      state[4 * col] ^= w[idx][0];
      state[4 * col + 1] ^= w[idx][1];
      state[4 * col + 2] ^= w[idx][2];
      state[4 * col + 3] ^= w[idx][3];
    }
  }
  function shiftRows() {
    t = state[1];
    state[1] = state[5];
    state[5] = state[9];
    state[9] = state[13];
    state[13] = t;
    t = state[2];
    state[2] = state[10];
    state[10] = t;
    t = state[6];
    state[6] = state[14];
    state[14] = t;
    t = state[3];
    state[3] = state[15];
    state[15] = state[11];
    state[11] = state[7];
    state[7] = t;
  }
  addRoundKey(0);
  for (let round = 1;round < schedule.rounds; round++) {
    for (k = 0;k < 16; k++)
      state[k] = SBOX[state[k]];
    shiftRows();
    for (c = 0;c < 4; c++) {
      const i0 = 4 * c;
      a0 = state[i0];
      a1 = state[i0 + 1];
      a2 = state[i0 + 2];
      a3 = state[i0 + 3];
      x = a0 ^ a1 ^ a2 ^ a3;
      state[i0] = a0 ^ x ^ xtime(a0 ^ a1);
      state[i0 + 1] = a1 ^ x ^ xtime(a1 ^ a2);
      state[i0 + 2] = a2 ^ x ^ xtime(a2 ^ a3);
      state[i0 + 3] = a3 ^ x ^ xtime(a3 ^ a0);
    }
    addRoundKey(round);
  }
  for (k = 0;k < 16; k++)
    state[k] = SBOX[state[k]];
  shiftRows();
  addRoundKey(schedule.rounds);
  return state;
}
function gfMul(x, y) {
  const z = zeros16();
  const v = y.slice();
  for (let i = 0;i < 128; i++) {
    const bit = x[i >> 3] >> 7 - (i & 7) & 1;
    if (bit)
      for (let j = 0;j < 16; j++)
        z[j] ^= v[j];
    const lsb = v[15] & 1;
    for (let j = 15;j > 0; j--)
      v[j] = v[j] >> 1 | (v[j - 1] & 1) << 7;
    v[0] >>= 1;
    if (lsb)
      v[0] ^= 225;
  }
  return z;
}
function write64(arr, offset, value) {
  let v = value;
  for (let i = 7;i >= 0; i--) {
    arr[offset + i] = v & 255;
    v = Math.floor(v / 256);
  }
}
function ghash(h, aad, ct) {
  let x = zeros16();
  function absorb(data) {
    for (let i = 0;i < data.length; i += 16) {
      const block = zeros16();
      for (let j = 0;j < 16 && i + j < data.length; j++)
        block[j] = data[i + j];
      for (let j = 0;j < 16; j++)
        x[j] ^= block[j];
      x = gfMul(x, h);
    }
  }
  absorb(aad);
  absorb(ct);
  const lenBlock = zeros16();
  write64(lenBlock, 0, aad.length * 8);
  write64(lenBlock, 8, ct.length * 8);
  for (let k = 0;k < 16; k++)
    x[k] ^= lenBlock[k];
  return gfMul(x, h);
}
function inc32(counter) {
  for (let i = 15;i >= 12; i--) {
    counter[i] = counter[i] + 1 & 255;
    if (counter[i] !== 0)
      break;
  }
}
function gcmDecrypt(key, iv, ct, tag) {
  if (key.length !== 32 || iv.length !== 12 || tag.length !== 16)
    return null;
  const schedule = expandKey(key);
  const h = encryptBlock(schedule, zeros16());
  const j0 = iv.concat([0, 0, 0, 1]);
  const s = ghash(h, [], ct);
  const tagMask = encryptBlock(schedule, j0);
  for (let i = 0;i < 16; i++) {
    if ((s[i] ^ tagMask[i]) !== tag[i])
      return null;
  }
  const counter = j0.slice();
  const out = [];
  for (let pos = 0;pos < ct.length; pos += 16) {
    inc32(counter);
    const ks = encryptBlock(schedule, counter);
    for (let j = 0;j < 16 && pos + j < ct.length; j++)
      out.push(ct[pos + j] ^ ks[j]);
  }
  return out;
}
function decryptPayload(packed, keyHex) {
  try {
    const parts = String(packed || "").split(":");
    if (parts.length !== 3)
      return null;
    const plain = gcmDecrypt(hexToBytes(keyHex), base64Decode(parts[0]), base64Decode(parts[2]), base64Decode(parts[1]));
    if (!plain)
      return null;
    return JSON.parse(utf8Decode(plain));
  } catch (err) {
    return null;
  }
}
function toMedia(row, type) {
  const date = String(row && (row.release_date || row.first_air_date) || "");
  const year = parseInt(date.slice(0, 4), 10);
  return {
    id: String(row && row.id || ""),
    title: row && (row.title || row.name || row.original_title || row.original_name) || "",
    year: isNaN(year) ? null : year,
    imdbId: row && row.imdb_id || null,
    overview: row && row.overview || "",
    poster: row && row.poster_path ? IMG + row.poster_path : "",
    backdrop: row && row.backdrop_path ? IMG + row.backdrop_path : "",
    rating: row && row.vote_average || null,
    source: "brflix"
  };
}
function cachedDetails(id, type) {
  if (!/^\d+$/.test(String(id || "")))
    return Promise.resolve(null);
  const url = BASE + "/tmdb-cached/" + (type === "movie" ? "movie" : "tv") + "/" + encodeURIComponent(String(id));
  return requestJson(url, {}, HEADERS).catch(function() {
    return null;
  });
}
function findMedia(title, mediaType, userConfig) {
  const type = wantedType(mediaType);
  const url = BASE + "/tmdb-cached/search/multi?query=" + encodeURIComponent(String(title || "")) + "&include_adult=false";
  return requestJson(url, {}, HEADERS).then(function(data) {
    const results = data && data.results || [];
    const rows = [];
    for (let i = 0;i < results.length; i++) {
      const row = results[i] || {};
      if (row._brflix_status && row._brflix_status !== "available")
        continue;
      if (row._brflix_coming_soon === true)
        continue;
      const rowType = String(row.media_type || (type === "movie" ? "movie" : "tv"));
      if (type === "movie" && rowType !== "movie")
        continue;
      if (type === "tv" && rowType !== "tv")
        continue;
      rows.push(row);
    }
    const match = pickByTitle(rows, String(title || ""), function(row) {
      return row.title || row.name || row.original_title || row.original_name || "";
    });
    if (!match || !match.id)
      return null;
    return toMedia(match, type);
  }).catch(function() {
    return null;
  });
}
function captionsToSubtitles(captions) {
  const out = [];
  if (!Array.isArray(captions))
    return out;
  for (let i = 0;i < captions.length; i++) {
    const caption = captions[i] || {};
    const file = caption.url || caption.file || caption.src || "";
    if (!file)
      continue;
    out.push({
      id: caption.id || "",
      file,
      label: caption.lang || caption.language || "Subtitle",
      kind: "captions"
    });
  }
  return out;
}
function enrichMetadata(configIn, stream, source) {
  if (!source)
    return stream;
  const updated = Object.assign({}, stream);
  const server = source.provider || source.source;
  if (server)
    updated.server = String(server);
  if (source.dubbed === true || source.dubbed === "true" || source.dubbed === 1) {
    updated.audio = "dubbed";
    updated.audioLanguages = ["DUB"];
  }
  if (Array.isArray(source.subtitles) && source.subtitles.length) {
    const langs = [];
    for (let i = 0;i < source.subtitles.length; i++) {
      const caption = source.subtitles[i] || {};
      const lang = caption.lang || caption.language || "";
      if (lang && langs.indexOf(String(lang)) === -1)
        langs.push(String(lang));
    }
    if (langs.length)
      updated.subtitleLanguages = langs;
  }
  if (source.height || source.quality) {
    updated.quality = normalizeQuality(String(source.height || source.quality));
  }
  if (source.type === "hls" || /\.m3u8/i.test(String(source.url || ""))) {
    updated.format = "m3u8";
    updated.type = "m3u8";
  } else if (source.type === "mp4" || /\.mp4/i.test(String(source.url || ""))) {
    updated.format = "mp4";
    updated.type = "mp4";
  }
  if (source.uncertainMatch === true) {
    updated.description = (updated.description || "") + " — uncertain match";
  }
  updated.name = formatName(configIn, updated);
  return updated;
}
function candidateHeaders(raw) {
  const headers = {};
  const names = Object.keys(raw || {});
  for (let i = 0;i < names.length; i++) {
    const value = raw[names[i]];
    if (value !== null && value !== undefined)
      headers[names[i]] = String(value);
  }
  if (!names.length) {
    headers["User-Agent"] = USER_AGENT;
    headers["Referer"] = BASE + "/";
  }
  return headers;
}
function getPlayableStreams(media, mediaType, season, episode) {
  if (!media || !media.id)
    return Promise.resolve([]);
  const isMovie = wantedType(mediaType) === "movie";
  let url = BASE + "/zeus-resolve?mediaType=" + (isMovie ? "movie" : "tv") + "&tmdbId=" + encodeURIComponent(String(media.id));
  if (!isMovie) {
    url += "&season=" + encodeURIComponent(String(season || 1)) + "&episode=" + encodeURIComponent(String(episode || 1));
  }
  return requestJson(url, { headers: ENC_HEADERS }, RESOLVER_HEADERS).then(function(data) {
    let payload = null;
    if (data && data.enc && data.payload) {
      payload = decryptPayload(data.payload, STREAM_ENC_KEY_HEX);
    } else if (data && typeof data === "object" && !data.enc) {
      payload = data;
    }
    if (!payload || typeof payload !== "object")
      return [];
    if (payload.ok === false && !Array.isArray(payload.candidates))
      return [];
    const candidates = Array.isArray(payload.candidates) && payload.candidates.length ? payload.candidates : [payload];
    const streams = [];
    const seen = {};
    for (let i = 0;i < candidates.length; i++) {
      const cand = candidates[i] || {};
      const raw = String(cand.rawUrl || cand.url || "");
      if (!/^https?:\/\//.test(raw) || seen[raw])
        continue;
      seen[raw] = true;
      const sourceName = String(cand.provider || cand.source || config.name);
      const stream = makeStream(config, raw, String(cand.quality || cand.height || "1080p"), sourceName, candidateHeaders(cand.headers), media, captionsToSubtitles(cand.subtitles));
      streams.push(enrichMetadata(config, applySourceInfo(config, stream, cand), cand));
    }
    return streams;
  }).catch(function() {
    return [];
  });
}
function getStreams(tmdbId, mediaType, season, episode, userConfig) {
  const id = String(tmdbId || "");
  const type = wantedType(mediaType);
  return cachedDetails(id, type).then(function(detail) {
    if (detail && (detail.title || detail.name)) {
      const media = toMedia(detail, type);
      return findMedia(media.title, mediaType, userConfig).then(function(matched) {
        if (!matched)
          return media;
        if (detail.genres && !matched.genres)
          matched.genres = detail.genres.map(function(g) {
            return g && g.name || String(g);
          });
        if (detail.runtime || detail.episode_run_time) {
          matched.runtime = detail.runtime || detail.episode_run_time;
        }
        if (detail.imdb_id)
          matched.imdbId = detail.imdb_id;
        return matched;
      });
    }
    return resolveTitle(id, mediaType, keys(userConfig), HEADERS).then(function(title) {
      if (!title)
        throw new Error("title unavailable");
      return findMedia(title, mediaType, userConfig);
    });
  }).then(function(media) {
    if (!media)
      return [];
    return getPlayableStreams(media, mediaType, season, episode);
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
var _internals = {
  findMedia,
  getPlayableStreams,
  decryptPayload,
  gcmDecrypt,
  expandKey,
  encryptBlock
};
var api = {
  getStreams,
  config,
  enrichMetadata
};
if (typeof module_br_brflix !== "undefined" && module_br_brflix.exports)
  module_br_brflix.exports = api;
if (typeof globalThis !== "undefined")
  globalThis.getStreams = getStreams;
if (typeof global !== "undefined")
  global.getStreams = getStreams;
