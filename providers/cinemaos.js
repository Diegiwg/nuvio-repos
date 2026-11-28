/**
 * MODELO de provider dedicado para o Nuvio TV.
 *
 * Copie este arquivo para providers/<id>.js e implemente APENAS as duas
 * funcoes marcadas com "ESPECIFICO DO SITE":
 *
 *   findMedia(title, mediaType) -> Promise<{ id, title } | null>
 *       id pode ser URL, slug, session etc. — o que o site usar.
 *
 *   getPlayableStreams(media, mediaType, season, episode)
 *       -> Promise<Array<{ name, title, url, quality, headers?, format? }>>
 *
 * Regras: sem async/await, sem optional chaining, sem spread. O provider
 * sempre resolve com um array (nunca rejeita). Use as helpers abaixo.
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'cinemaos';
  var PROVIDER_NAME = 'CinemaOS';
  var BASE = 'https://cinemaos.in';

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

  // ------------------------------------------------------------------
  // ESPECIFICO DO SITE — implementar no provider copiado deste modelo.
  // ------------------------------------------------------------------
  var PRIMARY_KEY = 'a7f3b9c2e8d4f1a6b5c9e2d7f4a8b3c6e1d9f7a4b2c8e5d3f9a6b4c1e7d2f8a5';
  var SECONDARY_KEY = 'd3f8a5b2c9e6d1f7a4b8c5e2d9f3a6b1c7e4d8f2a9b5c3e7d4f1a8b6c2e9d5f3';
  var CHECK_KEY = '6775dc8e702c08643385273df088c14952c590ddda02d14f';

  function isMovieType(mediaType) {
    return String(mediaType || '').toLowerCase().indexOf('movie') !== -1;
  }

  function utf8Bytes(text) {
    var encoded = encodeURIComponent(String(text || ''));
    var out = [];
    for (var i = 0; i < encoded.length; i++) {
      if (encoded.charAt(i) === '%') {
        out.push(parseInt(encoded.substr(i + 1, 2), 16));
        i += 2;
      } else {
        out.push(encoded.charCodeAt(i));
      }
    }
    return out;
  }

  function hexBytes(hex) {
    var out = [];
    for (var i = 0; i < hex.length; i += 2) out.push(parseInt(hex.substr(i, 2), 16));
    return out;
  }

  function hex32(value) {
    var text = value.toString(16);
    while (text.length < 8) text = '0' + text;
    return text;
  }

  function rotr(value, bits) {
    return ((value >>> bits) | (value << (32 - bits))) >>> 0;
  }

  var SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function sha256Bytes(bytes) {
    var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    var h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    var bitLength = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    for (var s = 7; s >= 0; s--) bytes.push(Math.floor(bitLength / Math.pow(2, 32 * s)) & 255);
    var w = new Array(64);
    for (var offset = 0; offset < bytes.length; offset += 64) {
      for (var j = 0; j < 16; j++) {
        w[j] = ((bytes[offset + j * 4] << 24) | (bytes[offset + j * 4 + 1] << 16) |
          (bytes[offset + j * 4 + 2] << 8) | bytes[offset + j * 4 + 3]) >>> 0;
      }
      for (j = 16; j < 64; j++) {
        var s0 = rotr(w[j - 15], 7) ^ rotr(w[j - 15], 18) ^ (w[j - 15] >>> 3);
        var s1 = rotr(w[j - 2], 17) ^ rotr(w[j - 2], 19) ^ (w[j - 2] >>> 10);
        w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
      }
      var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (j = 0; j < 64; j++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + SHA_K[j] + w[j]) >>> 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0;
      h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0;
      h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    return hex32(h0) + hex32(h1) + hex32(h2) + hex32(h3) +
      hex32(h4) + hex32(h5) + hex32(h6) + hex32(h7);
  }

  function hmacHex(key, message) {
    var keyBytes = utf8Bytes(key);
    if (keyBytes.length > 64) keyBytes = hexBytes(sha256Bytes(keyBytes));
    while (keyBytes.length < 64) keyBytes.push(0);
    var inner = [];
    var outer = [];
    for (var i = 0; i < 64; i++) {
      inner.push(keyBytes[i] ^ 0x36);
      outer.push(keyBytes[i] ^ 0x5c);
    }
    var innerHash = hexBytes(sha256Bytes(inner.concat(utf8Bytes(message))));
    return sha256Bytes(outer.concat(innerHash));
  }

  function contentSecret(tmdbId, imdbId, seasonId, episodeId) {
    var parts = [];
    if (tmdbId) parts.push('tmdbId:' + tmdbId);
    if (imdbId) parts.push('imdbId:' + imdbId);
    if (seasonId) parts.push('seasonId:' + seasonId);
    if (episodeId) parts.push('episodeId:' + episodeId);
    return hmacHex(SECONDARY_KEY, hmacHex(PRIMARY_KEY, parts.join('|')));
  }

  // GET /api/tmdb?requestID=searchMovie|searchTv&query=...
  function findMedia(title, mediaType) {
    var wantedMovie = isMovieType(mediaType);
    var requestId = wantedMovie ? 'searchMovie' : 'searchTv';
    var url = BASE + '/api/tmdb?requestID=' + requestId + '&query=' + encodeURIComponent(title);
    return httpJson(url).then(function (data) {
      if (!data || !Array.isArray(data.results)) return null;
      var rows = [];
      for (var i = 0; i < data.results.length; i++) {
        var row = data.results[i];
        var kind = row && row.media_type ? row.media_type : (wantedMovie ? 'movie' : 'tv');
        if ((wantedMovie && kind !== 'movie') || (!wantedMovie && kind !== 'tv')) continue;
        rows.push({ id: row.id, kind: kind, name: row.title || row.name || '' });
      }
      var picked = pickByTitle(rows, title, function (row) { return row.name; });
      if (!picked) return null;
      return { id: picked.id, kind: picked.kind, title: picked.name };
    }).catch(function (err) {
      console.log('[' + PROVIDER_ID + '] busca falhou: ' + err.message);
      return null;
    });
  }

  // O player usa /api/relay/scrape?...&scraper=cx com secret HMAC e o token
  // scrapeToken presente na pagina /watch/<tipo>/<id>.
  function getPlayableStreams(media, mediaType, season, episode) {
    if (!media || !media.id) return Promise.resolve([]);
    var movie = media.kind === 'movie' || isMovieType(mediaType);
    var kind = movie ? 'movie' : 'tv';
    var watchPath = '/watch/' + kind + '/' + media.id;
    if (!movie) watchPath += '?season=' + (season || 1) + '&episode=' + (episode || 1);
    return httpRequest(BASE + watchPath).then(function (html) {
      if (typeof html !== 'string') return [];
      var imdbMatch = /\\"imdb_id\\":\\"(tt\d+)\\"/.exec(html);
      var imdbId = imdbMatch ? imdbMatch[1] : '';
      var tokenMatch = /\\"scrapeToken\\":\\"([^"]+)\\"/.exec(html);
      var token = tokenMatch ? tokenMatch[1] : '';
      var params = 'type=' + kind + '&tmdbId=' + encodeURIComponent(media.id);
      if (imdbId) params += '&imdbId=' + encodeURIComponent(imdbId);
      if (!movie) {
        params += '&seasonId=' + (season || 1) + '&episodeId=' + (episode || 1);
      }
      if (media.title) params += '&t=' + encodeURIComponent(media.title);
      params += '&secret=' + contentSecret(media.id, imdbId,
        movie ? '' : String(season || 1), movie ? '' : String(episode || 1));
      params += token ? '&_st=' + encodeURIComponent(token) : '&_ck=' + CHECK_KEY;
      params += '&scraper=cx';
      return httpJson(BASE + '/api/relay/scrape?' + params, {
        headers: { 'Referer': BASE + watchPath }
      });
    }).then(function (payload) {
      var list = Array.isArray(payload) ? payload :
        (payload && Array.isArray(payload.sources) ? payload.sources :
          (payload && Array.isArray(payload.streams) ? payload.streams : []));
      var streams = [];
      for (var i = 0; i < list.length; i++) {
        var source = list[i];
        if (!source) continue;
        var url = source.url || source.src || source.link;
        if (!url) continue;
        streams.push(makeStream(url, source.quality || source.height || '1080p',
          'CinemaOS • ' + (source.name || source.label || source.provider || 'Stream')));
      }
      return streams;
    }).catch(function (err) {
      console.log('[' + PROVIDER_ID + '] scrape indisponivel: ' + err.message);
      // Fallback publico listado no proprio bundle do CinemaOS (vidlink).
      // URL de filme observada respondendo HTTP 200 em /movie/<tmdbId>.
      var fallback = 'https://vidlink.pro/' + kind + '/' + encodeURIComponent(media.id);
      if (!movie) fallback += '/' + (season || 1) + '/' + (episode || 1);
      return [makeStream(fallback, '1080p', 'CinemaOS • VidLink', {
        'User-Agent': USER_AGENT,
        'Referer': BASE + '/'
      })];
    });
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
      getPlayableStreams: getPlayableStreams
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
  if (typeof global !== 'undefined') global.getStreams = getStreams;
})();
