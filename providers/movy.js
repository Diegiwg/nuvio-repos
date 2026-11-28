/**
 * Provider dedicado Movy (movy.sx / racz.to), derivado de template/provider.js.
 * Endpoints observados nos chunks Next.js:
 *   - https://db.wecollege.net/3/search/multi?api_key=...&query=... (busca)
 *   - https://api.wecollege.net/seed?mediaId=<tmdbId> (seed de descriptografia)
 *   - https://api.wecollege.net/miami/sources?...&enc=2&seed=<seed> (fontes cifradas)
 * O algoritmo de descriptografia abaixo e o do chunk 3be564tl31qqe.js do site.
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'movy';
  var PROVIDER_NAME = 'Movy';
  var BASE = 'https://www.movy.sx';
  var SEARCH_API = 'https://db.wecollege.net/3';
  var STREAM_API = 'https://api.wecollege.net';
  var SEARCH_KEY = '64e02e83fd7fa0197b265ec672aab18f';

  var USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  var HEADERS = {
    'User-Agent': USER_AGENT,
    'Accept': 'application/json, text/plain, */*',
    'Referer': BASE + '/',
    'Origin': BASE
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

  // --- descriptografia dos sources (algoritmo observado no bundle do Movy) ---
  var CRYPTO_D = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174
  ];
  var CRYPTO_MAGIC = [109, 118, 109, 49];

  function cryptoParity(e) { return (e * (e + 1) & 1) === 0; }

  function cryptoMix(e) {
    e = e >>> 0;
    e = e ^ (e >>> 16);
    e = Math.imul(e, 0x85ebca6b) >>> 0;
    e = e ^ (e >>> 13);
    e = Math.imul(e, 0xc2b2ae35) >>> 0;
    return (e ^ (e >>> 16)) >>> 0;
  }

  function cryptoRot(e, a) {
    e = e >>> 0;
    a = a & 31;
    if (a === 0) return e >>> 0;
    return (e << a | e >>> (32 - a)) >>> 0;
  }

  function cryptoKeygen(seed, mediaId) {
    var n = 0;
    var t = seed.length;
    if (((t * (t + 1)) & 1) === 1) {
      var box = [];
      for (var k = 0; k < 256; k++) box[k] = k;
      var j = 0;
      for (var q = 0; q < 256; q++) {
        j = (j + box[q] + seed.charCodeAt(q % seed.length)) & 255;
        var tmp = box[q];
        box[q] = box[j];
        box[j] = tmp;
      }
      var acc = 0x67452301;
      for (var w = 0; w < seed.length; w++) {
        acc = cryptoRot((acc ^ Math.imul(seed.charCodeAt(w), CRYPTO_D[15 & w])) >>> 0, 5);
      }
      return { S: box, acc: cryptoMix(acc) };
    }
    var hash = 0x811c9dc5;
    for (var h = 0; h < seed.length; h++) {
      hash = Math.imul(hash ^ seed.charCodeAt(h), 0x1000193) >>> 0;
    }
    n = cryptoMix((cryptoMix(hash) ^ cryptoMix((Number(mediaId) >>> 0) ^ 0x9e3779b9)) >>> 0) >>> 0;
    var table = new Array(61);
    for (var b = 0; b < 8; b++) {
      if (cryptoParity(b)) {
        var idx = n % 61;
        n = cryptoRot((n + 0x9e3779b9) >>> 0, 7 + (7 & b));
        table[idx] = (n ^ cryptoMix(n)) >>> 0;
        n = cryptoMix((n + idx) >>> 0);
      } else {
        table[b] = CRYPTO_D[15 & b];
      }
    }
    return { S: table, acc: cryptoMix((0xa5a5a5a5 ^ n) >>> 0) >>> 0 };
  }

  function cryptoNext(state, count) {
    var n = state.S;
    var l = state.acc;
    var idx = l % 61;
    var missing = 0 - Number(idx in n);
    var value = n[idx] >>> 0;
    var c = Math.imul(0x9e3779b9, count + 1) >>> 0;
    var xor = (value ^ c) >>> 0;
    var b = ((((l ^ xor) >>> 0) | (((l & xor) & missing) >>> 0))) >>> 0;
    var mixed = (cryptoRot((b + l) >>> 0, 31 & idx) ^
      cryptoRot(l, 31 & Math.imul(idx, 7))) >>> 0;
    l = cryptoMix((mixed + 0x9e3779b9) >>> 0);
    n[idx] = l >>> 0;
    state.acc = l;
    return l >>> 0;
  }

  function cryptoKeystream(state, length) {
    var bytes = new Uint8Array(length);
    var pos = 0;
    var counter = 0;
    while (pos < length) {
      var word = cryptoNext(state, counter++);
      bytes[pos++] = 255 & word;
      if (pos < length) bytes[pos++] = (word >>> 8) & 255;
      if (pos < length) bytes[pos++] = (word >>> 16) & 255;
      if (pos < length) bytes[pos++] = (word >>> 24) & 255;
    }
    return bytes;
  }

  function cryptoBase64(text) {
    var clean = String(text).replace(/-/g, '+').replace(/_/g, '/');
    clean = clean.trim();
    while (clean.length % 4 !== 0) clean += '=';
    var binary = atob(clean);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function decryptSources(payload, seed, mediaId) {
    var bytes = cryptoBase64(payload);
    var keystream = cryptoKeystream(cryptoKeygen(seed, mediaId), bytes.length);
    for (var i = 0; i < bytes.length; i++) bytes[i] = bytes[i] ^ keystream[i];
    for (var j = 0; j < CRYPTO_MAGIC.length; j++) {
      if (bytes[j] !== CRYPTO_MAGIC[j]) throw new Error('decrypt failed: bad seed');
    }
    var plain = '';
    for (var k = CRYPTO_MAGIC.length; k < bytes.length; k++) {
      plain += String.fromCharCode(bytes[k]);
    }
    return JSON.parse(plain);
  }

  function findMedia(title, mediaType) {
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var query = encodeURIComponent(String(title || '').trim());
    if (!query) return Promise.resolve(null);
    var url = SEARCH_API + '/search/multi?api_key=' + SEARCH_KEY + '&query=' + query;
    return httpJson(url).then(function (data) {
      var rows = (data && data.results) || [];
      if (!Array.isArray(rows)) return null;
      var wantedType = isMovie ? 'movie' : 'tv';
      var candidates = rows.filter(function (row) {
        return row && String(row.media_type || '') === wantedType;
      });
      if (candidates.length === 0) candidates = rows;
      var match = pickByTitle(candidates, title);
      if (!match || !match.id) return null;
      return {
        id: String(match.id),
        title: match.title || match.name || String(title),
        year: String((match.release_date || match.first_air_date || '').slice(0, 4))
      };
    }).catch(function () {
      return null;
    });
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    if (!media || !media.id) return Promise.resolve([]);
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    return httpJson(STREAM_API + '/seed?mediaId=' + encodeURIComponent(media.id))
      .then(function (info) {
        var seed = info && info.seed;
        if (!seed) throw new Error('seed indisponivel');
        var params = 'title=' + encodeURIComponent(media.title || '') +
          '&mediaType=' + (isMovie ? 'movie' : 'tv') +
          '&year=' + encodeURIComponent(media.year || '') +
          '&tmdbId=' + encodeURIComponent(media.id);
        if (!isMovie) {
          params += '&season=' + encodeURIComponent(season || 1) +
            '&episode=' + encodeURIComponent(episode || 1);
        }
        params += '&enc=2&seed=' + encodeURIComponent(seed);
        return httpRequest(STREAM_API + '/miami/sources?' + params).then(function (payload) {
          var data = decryptSources(String(payload), String(seed), String(media.id));
          var sources = (data && data.sources) || [];
          var streams = [];
          for (var i = 0; i < sources.length; i++) {
            var source = sources[i] || {};
            if (!source.url || !/^https?:\/\//.test(String(source.url))) continue;
            streams.push(makeStream(source.url, source.quality || '1080p',
              PROVIDER_NAME + ' Miami ' + (source.quality || '1080p'),
              { 'User-Agent': USER_AGENT, 'Referer': BASE + '/' }));
          }
          return streams;
        });
      }).catch(function () {
        return [];
      });
  }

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
      getPlayableStreams: getPlayableStreams
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
  if (typeof global !== 'undefined') global.getStreams = getStreams;
})();
