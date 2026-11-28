/**
 * Zenox — provider dedicado (Nuvio TV / Hermes).
 * Endpoints observados: GET /api/search?q= e POST /api/v1/playback/session,
 * com stream HLS em /api/s/... Exige Referer/Origin do proprio site.
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'zenox';
  var PROVIDER_NAME = 'Zenox';
  var BASE = 'https://zenox.lol';
  var USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  var HEADERS = {
    'User-Agent': USER_AGENT,
    'Accept': 'application/json, text/html, */*',
    'Referer': BASE + '/',
    'Origin': BASE
  };
  var TMDB_KEYS = [
    '1865f43a0549ae50d7878097d6244770',
    '439c478a771f35c05022f9feabcca01c'
  ];

  function http(url, options) {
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
      return typeof res.text === 'function' ? res.text() : Promise.resolve('');
    });
  }

  function httpJson(url, options) {
    return http(url, options).then(function (text) { return JSON.parse(text); });
  }

  function normalizeTitle(value) {
    return String(value || '').toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\b(the|season|movie|part)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function pickByTitle(rows, wanted) {
    var target = normalizeTitle(wanted);
    var best = null;
    var bestScore = 0;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var name = normalizeTitle(row && (row.title || row.name));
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

  function getMediaTitle(tmdbId, mediaType) {
    var id = String(tmdbId || '');
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    if (id.indexOf('tt') === 0) {
      return httpJson('https://v3-cinemeta.strem.io/meta/' +
        (isMovie ? 'movie' : 'series') + '/' + id + '.json')
        .then(function (data) { return (data && data.meta && data.meta.name) || ''; })
        .catch(function () { return ''; });
    }
    if (!/^\d+$/.test(id)) return Promise.resolve(id);
    var index = 0;
    function next() {
      if (index >= TMDB_KEYS.length) return Promise.resolve('');
      var endpoint = isMovie ? 'movie' : 'tv';
      var url = 'https://api.tmdb.org/3/' + endpoint + '/' + id +
        '?api_key=' + TMDB_KEYS[index++] + '&language=en-US';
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

  function findMedia(title, mediaType) {
    var wantedType = String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
    return httpJson(BASE + '/api/search?q=' + encodeURIComponent(title)).then(function (data) {
      var rows = (data && (data.results || data.data)) || [];
      var sameType = rows.filter(function (row) {
        return String(row.mediaType || row.type || wantedType).toLowerCase() === wantedType;
      });
      return pickByTitle(sameType.length ? sameType : rows, title);
    });
  }

  function makeStream(url, label) {
    return {
      id: PROVIDER_ID + ':' + encodeURIComponent(url.slice(0, 180)),
      name: PROVIDER_NAME + ' 1080p',
      title: label + ' • 1080p • ' + PROVIDER_NAME,
      url: url,
      quality: '1080p',
      format: 'm3u8',
      type: 'm3u8',
      headers: HEADERS,
      provider: PROVIDER_ID
    };
  }

  function attempt(serverName, serverIndex, media, mediaType, season, episode, label) {
    var isMovie = String(mediaType).toLowerCase().indexOf('movie') !== -1;
    var body = JSON.stringify({
      mediaType: isMovie ? 'movie' : 'tv',
      mediaId: media.id,
      season: Number(season) || 1,
      episode: Number(episode) || 1,
      serverName: serverName,
      serverIndex: serverIndex,
      title: media.title || label,
      year: media.year || null,
      imdbId: media.imdbId || null
    });
    return httpJson(BASE + '/api/v1/playback/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body
    }).then(function (data) {
      var url = data && (data.streamUrl || data.url);
      if (!url) throw new Error('streamUrl ausente');
      if (String(url).indexOf('http') !== 0) url = BASE + url;
      return http(url).then(function (manifest) {
        if (String(manifest).indexOf('#EXTM3U') === -1) {
          throw new Error('manifest HLS invalido');
        }
        return [makeStream(url, label)];
      });
    });
  }

  function getPlayableStreams(media, mediaType, season, episode, label) {
    return attempt('Primary', 0, media, mediaType, season, episode, label)
      .catch(function () {
        return attempt('Community', 1, media, mediaType, season, episode, label);
      })
      .catch(function () { return []; });
  }

  function getStreams(tmdbId, mediaType, season, episode) {
    return getMediaTitle(tmdbId, mediaType).then(function (title) {
      if (!title) throw new Error('titulo indisponivel');
      return findMedia(title, mediaType).then(function (media) {
        if (!media) throw new Error('midia nao encontrada: ' + title);
        return getPlayableStreams(media, mediaType, season, episode, title);
      });
    }).then(function (streams) {
      var result = Array.isArray(streams) ? streams : [];
      console.log('[Zenox] ' + result.length + ' stream(s)');
      return result;
    }).catch(function (err) {
      console.log('[Zenox] ' + (err && err.message ? err.message : String(err)));
      return [];
    });
  }

  var api = { getStreams: getStreams, _internals: { findMedia: findMedia, makeStream: makeStream } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
  if (typeof global !== 'undefined') global.getStreams = getStreams;
})();
