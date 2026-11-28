/**
 * MeowTV — provider dedicado.
 *
 * Site SPA: https://meowtv.ru/ (espelho: https://flickystream.mov/)
 * API observada no bundle /assets/index-fr7_11sT.js:
 *   https://api.meowtv.ru/streams/ticket  (POST, devolve {ticket})
 *   https://api.meowtv.ru/streams/movie/{tmdbId}?s={source}
 *   https://api.meowtv.ru/streams/tv/{tmdbId}/{season}/{episode}?s={source}
 *   header x-stream-ticket: <ticket> (ticket de uso unico, renovado por request)
 * Fontes vistas no codigo: peak, dcloud, acme, tik, hindi, english (e febbox,
 * que exige token do usuario).
 * Busca: https://api.themoviedb.org/3/search/multi (chave lida do proprio bundle).
 *
 * ATENCAO: a resposta do endpoint de streams costuma vir cifrada como {n,d},
 * decodificada no navegador por modulo WebAssembly com chave derivada da
 * impressao digital do browser. So URLs em texto claro sao convertidas em
 * stream; payloads cifrados sao ignorados com segurança.
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'meowtv';
  var PROVIDER_NAME = 'MeowTV';
  var BASE = 'https://meowtv.ru';

  var USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  var HEADERS = {
    'User-Agent': USER_AGENT,
    'Accept': 'application/json, text/html, */*',
    'Referer': BASE + '/'
  };

  var API = 'https://api.meowtv.ru';
  var TMDB = 'https://api.themoviedb.org/3';
  var SITE_TMDB_KEY = 'adc48d20c0956934fb224de5c40bb85d';
  var SOURCES = [
    { id: 'peak', label: 'Peak' },
    { id: 'dcloud', label: 'Dcloud' },
    { id: 'acme', label: 'Acme' },
    { id: 'tik', label: 'TCloud' },
    { id: 'hindi', label: 'Hindi' },
    { id: 'english', label: 'English' }
  ];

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
  // ESPECIFICO DO SITE
  // ------------------------------------------------------------------
  function findMedia(title, mediaType) {
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var kind = isMovie ? 'movie' : 'tv';
    var url = TMDB + '/search/' + kind + '?api_key=' + SITE_TMDB_KEY +
      '&language=en-US&query=' + encodeURIComponent(title) +
      '&page=1&include_adult=false';
    return httpJson(url).then(function (data) {
      var rows = (data && data.results) || [];
      var match = pickByTitle(rows, title, function (row) {
        return row && (row.title || row.name);
      });
      if (!match) return null;
      return {
        id: String(match.id),
        title: match.title || match.name || title
      };
    }).catch(function () { return null; });
  }

  function streamsFromPayload(data, label) {
    var result = [];
    if (!data || typeof data !== 'object') return result;
    if (typeof data.url === 'string' && /^https?:\/\//.test(data.url)) {
      result.push(makeStream(data.url, data.quality || data.label || '1080p',
        PROVIDER_NAME + ' • ' + label, data.headers));
      return result;
    }
    if (Array.isArray(data.streams)) {
      for (var i = 0; i < data.streams.length; i++) {
        var item = data.streams[i];
        if (item && typeof item.url === 'string' && /^https?:\/\//.test(item.url)) {
          result.push(makeStream(item.url, item.quality || item.language || '1080p',
            PROVIDER_NAME + ' • ' + label + (item.language ? ' • ' + item.language : ''),
            item.headers));
        }
      }
    }
    // TODO: resposta {n,d} e decodificada no browser via WebAssembly com
    // chave dependente do fingerprint; nao reproduzivel no ambiente Hermes.
    return result;
  }

  function fetchSource(id, source, isMovie, season, episode) {
    return httpJson(API + '/streams/ticket', {
      method: 'POST',
      body: '{}',
      headers: { 'Content-Type': 'application/json' }
    }).then(function (ticketData) {
      var ticket = ticketData && ticketData.ticket;
      if (typeof ticket !== 'string') return [];
      var path = isMovie ?
        ('/streams/movie/' + encodeURIComponent(id) + '?s=' + source.id) :
        ('/streams/tv/' + encodeURIComponent(id) + '/' + encodeURIComponent(season) +
          '/' + encodeURIComponent(episode) + '?s=' + source.id);
      return httpJson(API + path, {
        headers: { 'x-stream-ticket': ticket }
      }).then(function (data) {
        return streamsFromPayload(data, source.label);
      }).catch(function () { return []; });
    }).catch(function () { return []; });
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    var id = String((media && media.id) || '');
    if (!/^\d+$/.test(id)) return Promise.resolve([]);
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var result = [];
    function next(index) {
      if (index >= SOURCES.length) return Promise.resolve(result);
      return fetchSource(id, SOURCES[index], isMovie, season, episode).then(function (streams) {
        result = result.concat(streams);
        return next(index + 1);
      });
    }
    return next(0);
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
