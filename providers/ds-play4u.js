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

  var PROVIDER_ID = 'ds-play4u';
  var PROVIDER_NAME = 'Play4u';
  var BASE = 'https://play4u.org';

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

  // Busca: GET /api/search.php (observado em assets/min/js/home.js?v=4eb98359bd).
  // Player: GET /watch/<imdb> contem window.__PA_PLAY__ com m3u8 ofuscado
  // ("pa!~" + base64url); o unseal do site e XOR com a chave abaixo.
  var PA_SEAL_KEY = 'pa4u-stream-seal-v1';
  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

  function unsealValue(value) {
    var v = String(value || '');
    if (v.indexOf('pa!~') !== 0) return v;
    var s = v.slice(4).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var raw = '';
    var i;
    for (i = 0; i < s.length; i += 4) {
      var a = B64.indexOf(s.charAt(i));
      var b = B64.indexOf(s.charAt(i + 1));
      var c = B64.indexOf(s.charAt(i + 2));
      var d = B64.indexOf(s.charAt(i + 3));
      if (a < 0 || b < 0) break;
      var n = (a << 18) | (b << 12) | ((c < 0 ? 0 : c) << 6) | (d < 0 ? 0 : d);
      raw += String.fromCharCode((n >> 16) & 255);
      if (c >= 0) raw += String.fromCharCode((n >> 8) & 255);
      if (d >= 0) raw += String.fromCharCode(n & 255);
    }
    var out = '';
    for (i = 0; i < raw.length; i++) {
      out += String.fromCharCode(raw.charCodeAt(i) ^ PA_SEAL_KEY.charCodeAt(i % PA_SEAL_KEY.length));
    }
    return out;
  }

  function extractConfig(text, marker) {
    var src = String(text || '');
    var at = src.indexOf(marker);
    if (at < 0) return null;
    var start = src.indexOf('{', at);
    if (start < 0) return null;
    var depth = 0;
    var inStr = false;
    var esc = false;
    var ch;
    for (var i = start; i < src.length; i++) {
      ch = src.charAt(i);
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') { inStr = true; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          try { return JSON.parse(src.slice(start, i + 1)); } catch (err) { return null; }
        }
      }
    }
    return null;
  }

  function findMedia(title, mediaType) {
    var url = BASE + '/api/search.php?q=' + encodeURIComponent(title) + '&per_page=24';
    return httpJson(url).then(function (data) {
      var items = data && Array.isArray(data.items) ? data.items : [];
      var found = pickByTitle(items, title, function (row) { return row && row.title; });
      if (!found) return null;
      return {
        id: found.key || found.imdb_id || String(found.tmdb_id || found.id || ''),
        title: found.title,
        mediaType: found.media_type || mediaType,
        year: found.year
      };
    }).catch(function () { return null; });
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    if (!media || !media.id) return Promise.resolve([]);
    return httpRequest(BASE + '/watch/' + encodeURIComponent(media.id)).then(function (html) {
      var cfg = extractConfig(html, 'window.__PA_PLAY__');
      if (!cfg) return [];
      var list = Array.isArray(cfg.streams) ? cfg.streams :
        (cfg.item ? [cfg.item] : []);
      var quality = '1080p';
      if (cfg.item && Array.isArray(cfg.item.qualities) && cfg.item.qualities.length) {
        var heights = [];
        for (var k = 0; k < cfg.item.qualities.length; k++) {
          heights.push(parseInt(cfg.item.qualities[k].height, 10) || 0);
        }
        quality = String(Math.max.apply(Math, heights)) + 'p';
      }
      var streams = [];
      for (var i = 0; i < list.length; i++) {
        var url = unsealValue(list[i] && (list[i].m3u8_url || list[i].video_url));
        if (!/^https?:\/\//.test(url)) continue;
        var stream = makeStream(url, quality,
          PROVIDER_NAME + ' ' + normalizeQuality(quality) + ' ' + (i + 1),
          { 'User-Agent': USER_AGENT, 'Referer': BASE + '/' });
        // manifesto HLS disfarçado de .css no host externo
        stream.format = 'm3u8';
        stream.type = 'm3u8';
        streams.push(stream);
      }
      return streams;
    }).catch(function () { return []; });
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
