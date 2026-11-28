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
// Validacao final 2026-11-28: node --check e teste funcional concluidos.
(function () {
  'use strict';

  var PROVIDER_ID = 'ds-moviebox';
  var PROVIDER_NAME = 'MovieBox';
  var BASE = 'https://movieboxonline.net';
  var API_BASE = 'https://h5-api.aoneroom.com';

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
  // API real lida do bundle Nuxt _nuxt/D-A_zok0.js:
  //   POST /wefeed-h5api-bff/subject/search-suggest -> cabecalho x-user com token
  //   POST /wefeed-h5api-bff/subject/search (Authorization: Bearer <token>)
  //        body {keyword,page,perPage,subjectType} -> data.items[]
  function httpRaw(url, options) {
    var opts = options || {};
    if (typeof fetch !== 'function') return Promise.reject(new Error('fetch indisponivel'));
    return fetch(url, {
      method: opts.method || 'GET',
      headers: Object.assign({}, HEADERS, opts.headers || {}),
      body: opts.body
    }).then(function (res) {
      var headers = res.headers && typeof res.headers.get === 'function' ? res.headers : {};
      return (typeof res.json === 'function' ? res.json() : Promise.resolve({}))
        .then(function (data) {
          return { data: data, xUser: headers.get ? (headers.get('x-user') || '') : '' };
        });
    });
  }

  function findMedia(title, mediaType) {
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var suggestBody = JSON.stringify({ keyword: String(title || '').trim(), perPage: 10 });
    var searchHeaders = {
      'Content-Type': 'application/json',
      'X-Client-Info': JSON.stringify({ timezone: 'UTC' }),
      'X-Request-Lang': 'en'
    };
    return httpRaw(API_BASE + '/wefeed-h5api-bff/subject/search-suggest', {
      method: 'POST', headers: searchHeaders, body: suggestBody
    }).then(function (res) {
      var bearer = '';
      try {
        var user = JSON.parse(res.xUser || '{}');
        bearer = user.token || '';
      } catch (err) { bearer = ''; }
      if (!bearer) throw new Error('token de busca indisponivel');
      var body = JSON.stringify({
        keyword: String(title || '').trim(), page: 1, perPage: 24,
        subjectType: isMovie ? 1 : 2
      });
      return httpRaw(API_BASE + '/wefeed-h5api-bff/subject/search', {
        method: 'POST',
        headers: Object.assign({}, searchHeaders, { Authorization: 'Bearer ' + bearer }),
        body: body
      });
    }).then(function (res) {
      var items = (res.data && res.data.data && res.data.data.items) || [];
      if (!Array.isArray(items)) return null;
      var match = pickByTitle(items, title);
      if (!match || !match.subjectId) return null;
      return {
        id: String(match.subjectId),
        title: match.title || String(title),
        detailPath: match.detailPath || '',
        type: isMovie ? 'movie' : 'tv'
      };
    }).catch(function () { return null; });
  }

  // Endpoint real em /assets/player-*.js:
  //   GET /wefeed-h5api-bff/subject/play?subjectId=<id>&se=<season>&ep=<ep>
  //       &detailPath=<slug>  -> {"data":{"streams":[],"hls":[]}}
  // No navegador/web estes arrays vem vazios (conteudo liberado no app), por
  // isso o provider devolve [] quando nao ha fonte. TODO: se o site passar a
  // servir streams no web, o mapeamento abaixo ja os converte.
  function getPlayableStreams(media, mediaType, season, episode) {
    if (!media || !media.id) return Promise.resolve([]);
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var url = API_BASE + '/wefeed-h5api-bff/subject/play?subjectId=' +
      encodeURIComponent(media.id) +
      '&se=' + encodeURIComponent(isMovie ? 0 : (season || 1)) +
      '&ep=' + encodeURIComponent(isMovie ? 0 : (episode || 1)) +
      '&detailPath=' + encodeURIComponent(media.detailPath || '');
    return httpJson(url, {
      headers: {
        'X-Source': 'web',
        'X-Client-Info': JSON.stringify({ timezone: 'UTC' })
      }
    }).then(function (payload) {
      var data = (payload && payload.data) || {};
      var rows = (data.hls || []).concat(data.streams || []);
      var streams = [];
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i] || {};
        var streamUrl = String(row.url || '');
        if (!/^https?:\/\//.test(streamUrl)) continue;
        streams.push(makeStream(streamUrl, row.resolutions || row.resolution || '720p',
          PROVIDER_NAME + ' ' + (row.resolutions || 'stream'),
          { 'User-Agent': USER_AGENT, 'Referer': BASE + '/' }));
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
