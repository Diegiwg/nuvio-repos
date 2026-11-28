/**
 * TEMPLATE for a dedicated provider for Nuvio TV.
 *
 * Copy this file to providers/<id>.js and implement ONLY the two
 * functions marked with "SITE-SPECIFIC":
 *
 *   findMedia(title, mediaType) -> Promise<{ id, title } | null>
 *       id can be a URL, slug, session, etc. — whatever the site uses.
 *
 *   getPlayableStreams(media, mediaType, season, episode)
 *       -> Promise<Array<{ name, title, url, quality, headers?, format? }>>
 *
 * Rules: no async/await, no optional chaining, no spread. The provider
 * always resolves with an array (never rejects). Use the helpers below.
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'bowd';
  var PROVIDER_NAME = 'Bowd';
  var BASE = 'https://bowdtv.com';
  var API_BASE = 'https://api.bowdtv.com';
  var AUTH_BASE = 'https://auth.bowdtv.com';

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
    if (typeof fetch !== 'function') return Promise.reject(new Error('fetch unavailable'));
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
  // SITE-SPECIFIC — implement in the provider copied from this template.
  // ------------------------------------------------------------------
  function isMovieType(mediaType) {
    return String(mediaType || '').toLowerCase().indexOf('movie') !== -1;
  }

  // Bowd's public catalog exposes /api/v1/vod/playable and requires an account
  // for /api/v1/vod/<kind>/<tmdbId>/streams. The anonymous token covers only
  // the catalog; with an account, the token can be provided in media.token.
  function anonymousToken() {
    return httpJson(AUTH_BASE + '/api/auth/anonymous/token', {
      method: 'POST',
      body: '{}',
      headers: { 'Content-Type': 'application/json' }
    }).then(function (data) {
      return data && data.token ? data.token : '';
    }).catch(function () { return ''; });
  }

  function searchTmdb(title, wantedMovie, keyIndex) {
    if (keyIndex >= TMDB_KEYS.length) return Promise.resolve(null);
    var endpoint = wantedMovie ? 'movie' : 'tv';
    var url = 'https://api.themoviedb.org/3/search/' + endpoint +
      '?api_key=' + TMDB_KEYS[keyIndex] + '&query=' + encodeURIComponent(title) +
      '&language=en-US';
    return httpJson(url).then(function (data) {
      if (!data || !Array.isArray(data.results)) return searchTmdb(title, wantedMovie, keyIndex + 1);
      var rows = [];
      for (var i = 0; i < data.results.length; i++) {
        var row = data.results[i];
        rows.push({ id: row.id, kind: endpoint, name: row.title || row.name || '' });
      }
      var picked = pickByTitle(rows, title, function (row) { return row.name; });
      return picked ? { id: picked.id, kind: picked.kind, title: picked.name } : null;
    }).catch(function () {
      return searchTmdb(title, wantedMovie, keyIndex + 1);
    });
  }

  function findMedia(title, mediaType) {
    return searchTmdb(title, isMovieType(mediaType), 0);
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    if (!media || !media.id) return Promise.resolve([]);
    var movie = media.kind === 'movie' || isMovieType(mediaType);
    var kind = movie ? 'movie' : 'tv';
    var path = '/api/v1/vod/' + kind + '/' + encodeURIComponent(media.id) + '/streams';
    if (!movie) path += '?sa=' + (season || 1) + '&epi=' + (episode || 1);
    function withToken(token) {
      if (!token) return [];
      return httpJson(API_BASE + path, {
        headers: {
          Authorization: 'Bearer ' + token,
          Origin: BASE,
          Referer: BASE + '/'
        }
      }).then(function (payload) {
        var list = Array.isArray(payload) ? payload :
          (payload && Array.isArray(payload.streams) ? payload.streams : []);
        var streams = [];
        for (var i = 0; i < list.length; i++) {
          var source = list[i];
          if (!source || !source.url) continue;
          streams.push(makeStream(source.url,
            source.quality || (source.qualities && source.qualities[0]) || '1080p',
            'Bowd • ' + (source.label || source.provider || 'Stream')));
        }
        return streams;
      }).catch(function (err) {
        console.log('[' + PROVIDER_ID + '] streams unavailable: ' + err.message);
        return [];
      });
    }
    if (media.token) return withToken(media.token);
    return anonymousToken().then(withToken);
  }

  // ------------------------------------------------------------------
  // Entry point called by Nuvio — do not change.
  // ------------------------------------------------------------------
  function getStreams(tmdbId, mediaType, season, episode, userConfig) {
    return getMediaTitle(tmdbId, mediaType, userConfig).then(function (title) {
      if (!title) throw new Error('title unavailable');
      return findMedia(title, mediaType).then(function (media) {
        if (!media) throw new Error('media not found: ' + title);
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
