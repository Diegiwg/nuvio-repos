/**
 * Provider dedicated do Nuvio TV — Cinema (BZ) / cinema.army.
 *
 * Endpoints reais observados no bundle /assets/index-Kgag5SQH.js:
 *   GET  /api/search?query=<titulo>&language=en-US   -> resultados TMDB
 *   GET  /api/ngcloud/movie/<tmdbId>  (e tcloud/ipcloud/dcloud/cookiebakers)
 *   POST /api/cookiebakers/movie/<tmdbId>
 *   GET  /api/<server>/tv/<tmdbId>/<season>/<episode>
 * Cabecalho X-Stream-Token = HMAC-SHA256(secret, "<tmdbId>:<minuto>") em hex.
 * stream.url do JSON vem em base64 XOR com uma chave de 64 bytes.
 *
 * Sem async/await, optional chaining ou spread. Sempre resolve com array.
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'cinema-bz';
  var PROVIDER_NAME = 'Cinema (BZ)';
  var BASE = 'https://cinema.army';
  var API = BASE + '/api';
  var STREAM_SECRET = 'a2cfc9eaa2a3690b5d4f6b5f958dbdeae52a097283d375bd253ee7c7062524f5';
  var XOR_KEY = 'f16a6b92fcd6eed3e9476297f893f2505c32f79bc6efef9b6c95496aa5914548';

  var USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  var HEADERS = {
    'User-Agent': USER_AGENT,
    'Accept': 'application/json, text/html, */*',
    'Referer': BASE + '/'
  };

  var TMDB_KEYS = [
    '1865f43a0549ae50d7878097d6244770',
    '439c478a771f35c05022f9feabcca01c'
  ];

  function httpRequest(url, options) {
    var opts = options || {};
    if (typeof fetch !== 'function') return Promise.reject(new Error('fetch indisponivel'));
    return fetch(url, {
      method: opts.method || 'GET',
      headers: Object.assign({}, HEADERS, opts.headers || {}),
      body: opts.body
    }).then(function (res) {
      if (res.ok === false || (res.status && res.status >= 400)) {
        throw new Error('HTTP ' + res.status);
      }
      var contentType = res.headers && typeof res.headers.get === 'function' ?
        (res.headers.get('content-type') || '') : '';
      if (contentType.indexOf('json') !== -1 && typeof res.json === 'function') return res.json();
      return typeof res.text === 'function' ? res.text() : Promise.resolve('');
    });
  }

  function httpJson(url, options) {
    return httpRequest(url, options).then(function (data) {
      if (typeof data === 'string') return JSON.parse(data);
      return data;
    });
  }

  function normalizeTitle(value) {
    return String(value || '').toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\b(the|season|movie|part)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeQuality(value) {
    var match = String(value || '').match(/(\d{3,4})/);
    var pixels = match ? parseInt(match[1], 10) : 0;
    if (pixels >= 2160) return '4k';
    if (pixels >= 1080) return '1080p';
    if (pixels >= 720) return '720p';
    if (pixels >= 480) return '480p';
    if (pixels >= 360) return '360p';
    return '1080p';
  }

  function pickByTitle(rows, wanted, getName) {
    var target = normalizeTitle(wanted);
    var best = null;
    var bestScore = 0;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var name = normalizeTitle(getName ? getName(row) : (row && (row.title || row.name)));
      if (!name) continue;
      var score = name === target ? 100 :
        (name.indexOf(target) === 0 || target.indexOf(name) === 0) ? 75 :
          (name.indexOf(target) !== -1 || target.indexOf(name) !== -1) ? 55 : 0;
      if (score > bestScore) {
        bestScore = score;
        best = row;
      }
    }
    return bestScore >= 50 ? best : null;
  }

  function makeStream(url, quality, label, headers) {
    return {
      id: PROVIDER_ID + ':' + encodeURIComponent(String(url).slice(0, 180)),
      name: PROVIDER_NAME + ' ' + normalizeQuality(quality),
      title: label || (PROVIDER_NAME + ' • ' + normalizeQuality(quality)),
      url: url,
      quality: normalizeQuality(quality),
      format: /\.m3u8/i.test(String(url)) ? 'm3u8' : 'mp4',
      type: /\.m3u8/i.test(String(url)) ? 'm3u8' : 'mp4',
      headers: headers || { 'User-Agent': USER_AGENT, 'Referer': BASE + '/' },
      provider: PROVIDER_ID
    };
  }

  function getMediaTitle(tmdbId, mediaType, userConfig) {
    var id = String(tmdbId || '');
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    if (id.indexOf('tt') === 0) {
      return httpJson('https://v3-cinemeta.strem.io/meta/' +
        (isMovie ? 'movie' : 'series') + '/' + id + '.json')
        .then(function (data) { return (data && data.meta && data.meta.name) || ''; })
        .catch(function () { return ''; });
    }
    if (!/^\d+$/.test(id)) return Promise.resolve(id);
    var keys = userConfig && userConfig.tmdbApiKey ? [userConfig.tmdbApiKey] : TMDB_KEYS;
    var index = 0;
    function next() {
      if (index >= keys.length) return Promise.resolve('');
      var endpoint = isMovie ? 'movie' : 'tv';
      var url = 'https://api.tmdb.org/3/' + endpoint + '/' + id +
        '?api_key=' + keys[index++] + '&language=en-US';
      return httpJson(url)
        .then(function (data) {
          if (!data || data.success === false) return next();
          return (isMovie ? (data.title || data.original_title) :
            (data.name || data.original_name)) || '';
        })
        .catch(function () { return next(); });
    }
    return next();
  }

  // ---- SHA-256 / HMAC puro JS (sem modulos externos) -----------------
  var K_SHA = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function asciiBytes(value) {
    var str = String(value || '');
    var out = [];
    for (var i = 0; i < str.length; i++) out.push(str.charCodeAt(i) & 255);
    return out;
  }

  function sha256Bytes(bytes) {
    var h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var msg = bytes.slice();
    var bits = msg.length * 8;
    msg.push(0x80);
    while (msg.length % 64 !== 56) msg.push(0);
    var hi = Math.floor(bits / 4294967296) >>> 0;
    var lo = bits >>> 0;
    msg.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
    msg.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
    var w = new Array(64);
    for (var off = 0; off < msg.length; off += 64) {
      for (var i = 0; i < 16; i++) {
        w[i] = ((msg[off + i * 4] << 24) | (msg[off + i * 4 + 1] << 16) |
          (msg[off + i * 4 + 2] << 8) | msg[off + i * 4 + 3]) >>> 0;
      }
      for (var j = 16; j < 64; j++) {
        var x = w[j - 15];
        var y = w[j - 2];
        var s0 = (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) >>> 0;
        var s1 = (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)) >>> 0;
        w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
      }
      var a = h[0], b = h[1], c = h[2], d = h[3];
      var e = h[4], f = h[5], g = h[6], hh = h[7];
      for (var t = 0; t < 64; t++) {
        var S1 = (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^
          ((e >>> 25) | (e << 7))) >>> 0;
        var ch = ((e & f) ^ ((~e) & g)) >>> 0;
        var t1 = (hh + S1 + ch + K_SHA[t] + w[t]) >>> 0;
        var S0 = (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^
          ((a >>> 22) | (a << 10))) >>> 0;
        var maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
        var t2 = (S0 + maj) >>> 0;
        hh = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0;
      h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
      h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0;
      h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
    }
    var out = [];
    for (var k = 0; k < 8; k++) {
      out.push((h[k] >>> 24) & 255, (h[k] >>> 16) & 255, (h[k] >>> 8) & 255, h[k] & 255);
    }
    return out;
  }

  function hmacHex(message) {
    var key = asciiBytes(STREAM_SECRET);
    if (key.length > 64) key = sha256Bytes(key);
    while (key.length < 64) key.push(0);
    var inner = [];
    var outer = [];
    for (var i = 0; i < 64; i++) {
      inner.push(key[i] ^ 0x36);
      outer.push(key[i] ^ 0x5c);
    }
    var msg = asciiBytes(message);
    var digest = sha256Bytes(outer.concat(sha256Bytes(inner.concat(msg))));
    var hex = '';
    for (var j = 0; j < digest.length; j++) {
      hex += ('0' + digest[j].toString(16)).slice(-2);
    }
    return hex;
  }

  function base64Bytes(value) {
    var alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    var str = String(value || '').replace(/[^A-Za-z0-9+/=]/g, '');
    var out = [];
    var acc = 0;
    var bits = 0;
    for (var i = 0; i < str.length; i++) {
      if (str.charAt(i) === '=') break;
      var idx = alphabet.indexOf(str.charAt(i));
      if (idx < 0) continue;
      acc = (acc << 6) | idx;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out.push((acc >>> bits) & 255);
      }
    }
    return out;
  }

  function decodeStreamUrl(value) {
    if (/^https?:\/\//i.test(String(value))) return String(value);
    var bytes = base64Bytes(value);
    var key = asciiBytes(XOR_KEY);
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      out += String.fromCharCode(bytes[i] ^ key.charCodeAt(i % 64));
    }
    return out;
  }

  // ------------------------------------------------------------------
  // ESPECIFICO DO SITE
  // ------------------------------------------------------------------
  function findMedia(title, mediaType) {
    var url = API + '/search?query=' + encodeURIComponent(String(title || '')) +
      '&language=en-US';
    return httpJson(url).then(function (data) {
      var rows = (data && (data.results || data.items)) || [];
      if (Array.isArray(rows) && String(mediaType).toLowerCase().indexOf('movie') === -1) {
        var tv = rows.filter(function (row) {
          return row && (row.media_type === 'tv' || row.name);
        });
        if (tv.length) rows = tv;
      }
      var chosen = pickByTitle(rows, title, function (row) {
        return row && (row.title || row.name || row.original_title || row.original_name);
      });
      if (!chosen || !chosen.id) return null;
      return {
        id: String(chosen.id),
        title: chosen.title || chosen.name || String(title || '')
      };
    }).catch(function () { return null; });
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var id = encodeURIComponent(String(media.id));
    var paths = isMovie ? [
      '/cookiebakers/movie/' + id, '/ngcloud/movie/' + id, '/tcloud/movie/' + id,
      '/ipcloud/movie/' + id, '/dcloud/movie/' + id
    ] : [
      '/cookiebakers/tv/' + id + '/' + encodeURIComponent(String(season || 1)) + '/' +
        encodeURIComponent(String(episode || 1)),
      '/tcloud/tv/' + id + '/' + encodeURIComponent(String(season || 1)) + '/' +
        encodeURIComponent(String(episode || 1)),
      '/ipcloud/tv/' + id + '/' + encodeURIComponent(String(season || 1)) + '/' +
        encodeURIComponent(String(episode || 1)),
      '/dcloud/tv/' + id + '/' + encodeURIComponent(String(season || 1)) + '/' +
        encodeURIComponent(String(episode || 1))
    ];
    var token = hmacHex(String(media.id) + ':' + Math.floor(Date.now() / 60000));
    var streams = [];
    var index = 0;
    function next() {
      if (index >= paths.length) return Promise.resolve(streams);
      var path = paths[index++];
      var method = path.indexOf('/cookiebakers/') === 0 ? 'POST' : 'GET';
      return httpJson(API + path, {
        method: method,
        headers: { 'X-Stream-Token': token, 'Accept': 'application/json' }
      }).then(function (data) {
        var stream = data && data.stream;
        if (stream && stream.url) {
          var resolved = decodeStreamUrl(stream.url);
          if (/^https?:\/\//i.test(resolved)) {
            streams.push(makeStream(resolved, '', stream.name || path.split('/')[2]));
          }
        }
        return next();
      }).catch(function () { return next(); });
    }
    return next();
  }

  // ------------------------------------------------------------------
  // Entrada chamada pelo Nuvio — nao alterar.
  // ------------------------------------------------------------------
  function getStreams(tmdbId, mediaType, season, episode, userConfig) {
    return getMediaTitle(tmdbId, mediaType, userConfig).then(function (title) {
      if (!title) throw new Error('titulo indisponivel');
      return findMedia(title, mediaType).then(function (media) {
        if (!media) throw new Error('midia nao encontrada: ' + title);
        return getPlayableStreams(media, mediaType, season, episode);
      });
    }).then(function (streams) {
      var result = Array.isArray(streams) ? streams.filter(function (stream) {
        return stream && stream.url && /^https?:\/\//.test(stream.url);
      }) : [];
      result.forEach(function (stream) {
        stream.provider = PROVIDER_ID;
      });
      console.log('[' + PROVIDER_ID + '] ' + result.length + ' stream(s)');
      return result;
    }).catch(function (err) {
      console.log('[' + PROVIDER_ID + '] ' + (err && err.message ? err.message : String(err)));
      return [];
    });
  }

  var api = {
    getStreams: getStreams,
    _internals: {
      normalizeTitle: normalizeTitle,
      normalizeQuality: normalizeQuality,
      pickByTitle: pickByTitle,
      makeStream: makeStream,
      findMedia: findMedia,
      getPlayableStreams: getPlayableStreams,
      hmacHex: hmacHex,
      decodeStreamUrl: decodeStreamUrl
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
  if (typeof global !== 'undefined') global.getStreams = getStreams;
})();
