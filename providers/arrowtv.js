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

  var PROVIDER_ID = 'arrowtv';
  var PROVIDER_NAME = 'ArrowTV';
  var BASE = 'https://arrowtv.net';
  var PLAYER_REFERER = 'https://player.cinezo.live/';
  var PUNKFLIX = 'https://punkflix.net';
  var VIDGOLD = 'https://q.vidgold.vip';
  var YENIME = 'https://proxy.yenime.net';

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
  function findMedia(title, mediaType) {
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var query = encodeURIComponent(String(title || '').trim());
    if (!query) return Promise.resolve(null);
    var url = BASE + '/api/search?q=' + query + '&type=' + (isMovie ? 'movie' : 'tv');
    return httpJson(url).then(function (rows) {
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

  function sourceHeaders() {
    return { 'User-Agent': USER_AGENT, 'Referer': PLAYER_REFERER };
  }

  function punkflixUrl(media, isMovie, season, episode) {
    if (isMovie) return PUNKFLIX + '/movie/' + encodeURIComponent(media.id) + '.json';
    return PUNKFLIX + '/tv/' + encodeURIComponent(media.id) + '/' +
      encodeURIComponent(season || 1) + '/' + encodeURIComponent(episode || 1) + '.json';
  }

  function secondaryUrl(base, media, isMovie, season, episode, source) {
    var params = 'id=' + encodeURIComponent(media.id) + '&mode=json&sources=' + source;
    if (!isMovie) {
      params += '&season=' + encodeURIComponent(season || 1) +
        '&episode=' + encodeURIComponent(episode || 1);
    }
    return base + (isMovie ? '/movie?' : '/tv?') + params;
  }

  function addUrl(streams, url, quality, label) {
    if (!url || !/^https?:\/\//.test(String(url))) return;
    for (var i = 0; i < streams.length; i++) {
      if (streams[i].url === url) return;
    }
    streams.push(makeStream(url, quality, label, sourceHeaders()));
  }

  function parsePunkflix(data, streams) {
    if (!data || !data.stream) return;
    var quality = data.quality && data.quality.resolution ? data.quality.resolution : '1080p';
    addUrl(streams, data.stream.hls, quality, PROVIDER_NAME + ' • HLS ' + quality);
    addUrl(streams, data.stream.original, quality, PROVIDER_NAME + ' • Original ' + quality);
    addUrl(streams, data.stream.remux, quality, PROVIDER_NAME + ' • Remux ' + quality);
    if (!data.stream.hls && !data.stream.original && data.url) {
      addUrl(streams, data.url, quality, PROVIDER_NAME + ' • ' + quality);
    }
  }

  function parseSimple(data, streams, label) {
    if (!data || !data.source || !data.source.url) return;
    addUrl(streams, data.source.url, '1080p', PROVIDER_NAME + ' • ' + label);
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    if (!media || !media.id) return Promise.resolve([]);
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var streams = [];
    return httpJson(punkflixUrl(media, isMovie, season, episode), {
      headers: sourceHeaders()
    }).then(function (data) {
      parsePunkflix(data, streams);
      return httpJson(secondaryUrl(VIDGOLD, media, isMovie, season, episode, 's1'), {
        headers: sourceHeaders()
      });
    }).then(function (data) {
      parseSimple(data, streams, 'Vidgold');
      return httpJson(secondaryUrl(YENIME, media, isMovie, season, episode, 'scarlet'), {
        headers: sourceHeaders()
      });
    }).then(function (data) {
      parseSimple(data, streams, 'Scarlet');
      return streams;
    }).catch(function () {
      return streams;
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
