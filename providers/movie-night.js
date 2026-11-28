/**
 * Dedicated Nuvio TV provider — Movie Night (https://movienig.ht).
 *
 * Endpoints reais encontrados no bundle /assets/index-BCpZx5nK.js:
 *   GET /api/discover/search?q=<title>&limit=30 -> { items: [...] }
 *   GET /api/discover/meta/<movie|series>/<id>   -> details/episodes
 *   GET /api/servers                              -> { servers: [...] } (public)
 *   GET /api/stream/ppv/playlist.m3u8?slug=<slug> -> playlist PPV
 *
 * WARNING: besides /api/servers, all the above endpoints responded with 403
 * {"error":"Playback verification required"} for anonymous requests.
 * The player requires the verification gate (Turnstile). The provider remains
 * safe: it tries the real endpoints and returns [] when the gate blocks it.
 * No async/await, optional chaining, or spread. Always resolves with an array.
 */
(function () {
  'use strict';

  var PROVIDER_ID = 'movie-night';
  var PROVIDER_NAME = 'Movie Night';
  var BASE = 'https://movienig.ht';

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
  // SITE-SPECIFIC
  // ------------------------------------------------------------------
  function findMedia(title, mediaType) {
    var url = BASE + '/api/discover/search?q=' + encodeURIComponent(String(title || '')) +
      '&limit=30';
    return httpJson(url).then(function (data) {
      var rows = (data && data.items) || [];
      var wantedType = String(mediaType).toLowerCase().indexOf('movie') !== -1 ?
        'movie' : 'series';
      var filtered = rows.filter(function (row) {
        return row && (!row.type || row.type === wantedType);
      });
      if (filtered.length) rows = filtered;
      var chosen = pickByTitle(rows, title, function (row) {
        return row && (row.title || row.name || row.label);
      });
      if (!chosen || !chosen.id) return null;
      return {
        id: String(chosen.id),
        title: chosen.title || chosen.name || chosen.label || String(title || '')
      };
    }).catch(function () { return null; });
  }

  function getPlayableStreams(media, mediaType, season, episode) {
    var kind = String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'series';
    var url = BASE + '/api/discover/meta/' + kind + '/' + encodeURIComponent(String(media.id));
    return httpJson(url).then(function (data) {
      var rows = (data && (data.sources || data.streams || data.links)) || [];
      var streams = [];
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        var streamUrl = row && (row.url || row.src || row.link);
        if (!streamUrl) continue;
        streams.push(makeStream(streamUrl, row.quality || row.label || '', row.label || row.name || ''));
      }
      // TODO: the meta endpoint is only reached after the site's verification gate
      // (POST /api/streams/gate/start + Turnstile /api/stream/access/challenge).
      // Without this grant the site responds with 403 "Playback verification required".
      return streams;
    }).catch(function () { return []; });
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
